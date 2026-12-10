//go:build linux

package watch

import (
	"errors"
	"io/fs"
	"path/filepath"
	"sync"
	"syscall"

	"github.com/fsnotify/fsnotify"
)

type inotifyWatcher struct {
	mu     sync.Mutex
	roots  map[string]bool // resolved roots
	dirs   map[string]bool // directories added to fw, so renames can release them
	fw     *fsnotify.Watcher
	events chan Event
	errors chan error
	done   chan struct{} // closed when loop exits
	skip   func(dir string) bool

	// sendMu guards closed: senders hold it for reading while sending, so
	// Close (which takes it for writing after closing quit) never closes a
	// channel mid-send; quit unblocks senders whose consumer has gone.
	sendMu    sync.RWMutex
	closed    bool
	quit      chan struct{}
	closeOnce sync.Once
}

// New returns an inotify-backed Watcher that adds every directory under each
// root, and new directories as they appear, except those SkipDirs leaves out.
func New(opts ...Option) (Watcher, error) {
	o := newOptions(opts)
	fw, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	w := &inotifyWatcher{
		fw:     fw,
		roots:  map[string]bool{},
		dirs:   map[string]bool{},
		events: make(chan Event, 4096),
		errors: make(chan error, 16),
		done:   make(chan struct{}),
		quit:   make(chan struct{}),
		skip:   o.skip,
	}
	go w.loop()
	return w, nil
}

func (w *inotifyWatcher) Events() <-chan Event { return w.events }
func (w *inotifyWatcher) Errors() <-chan error { return w.errors }

func resolve(root string) (string, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(abs)
}

// pathErr is the error form used for Add's result and for everything sent on
// Errors, so consumers can tell which directory is affected.
func pathErr(p string, err error) error {
	return &fs.PathError{Op: "watch", Path: p, Err: err}
}

// Add watches every directory under root. Unreadable subdirectories are
// reported on Errors and skipped; hitting the inotify watch limit (ENOSPC)
// aborts and returns the error so the caller can fall back to polling. A
// failed Add leaves nothing of root watched.
func (w *inotifyWatcher) Add(root string) error {
	real, err := resolve(root)
	if err != nil {
		return pathErr(root, err)
	}
	w.sendMu.RLock()
	closed := w.closed
	w.sendMu.RUnlock()
	if closed {
		return errors.New("watch: watcher is closed")
	}
	w.mu.Lock()
	w.roots[real] = true
	w.mu.Unlock()
	if err := w.addTree(real, false); err != nil {
		_ = w.Remove(real) // release partial watches so other roots are not starved
		return err
	}
	return nil
}

// addTree adds dir and its subdirectories, but not those w.skip leaves out
// (roots are never skipped). When announce is true (a directory
// created after start), every entry found is also emitted as an event,
// because files may have been written before the watch existed.
func (w *inotifyWatcher) addTree(dir string, announce bool) error {
	return filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == dir {
				return pathErr(p, err)
			}
			w.sendError(pathErr(p, err))
			return fs.SkipDir
		}
		if d.IsDir() && w.skip != nil && !w.isRoot(p) && w.skip(p) {
			return fs.SkipDir
		}
		if announce && p != dir {
			w.send(Event{Path: p})
		}
		if !d.IsDir() {
			return nil
		}
		if err := w.fw.Add(p); err != nil {
			werr := pathErr(p, err)
			if p == dir || errors.Is(err, fsnotify.ErrClosed) || isLimit(err) {
				return werr
			}
			w.sendError(werr)
			return fs.SkipDir
		}
		w.mu.Lock()
		w.dirs[p] = true
		w.mu.Unlock()
		return nil
	})
}

// isLimit reports whether err means the inotify watch limit was reached
// (fs.inotify.max_user_watches), which inotify signals as ENOSPC.
func isLimit(err error) bool { return errors.Is(err, syscall.ENOSPC) }

func (w *inotifyWatcher) loop() {
	defer close(w.done)
	for {
		select {
		case e, ok := <-w.fw.Events:
			if !ok {
				return
			}
			w.handle(e)
		case err, ok := <-w.fw.Errors:
			if !ok {
				return
			}
			w.handleError(err)
		}
	}
}

func (w *inotifyWatcher) handle(e fsnotify.Event) {
	p := filepath.Clean(e.Name)
	if !w.underRoot(p) {
		return
	}
	w.send(Event{Path: p})
	if e.Has(fsnotify.Rename) || e.Has(fsnotify.Remove) {
		w.forget(p, e.Has(fsnotify.Rename))
	}
	if e.Has(fsnotify.Create) {
		err := w.addTree(p, true)
		if err != nil && !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, fsnotify.ErrClosed) {
			w.sendError(err)
		}
	}
}

// forget releases the watch on directory p, and on everything below it when
// p was renamed. inotify watches follow the inode, so after a rename the
// old watches would keep reporting old paths, and re-adding the new path
// would hand back the same watch under its old name. Releasing them lets the
// Create event for the new name add correct watches. (The Create is sent
// after the Rename, so it is handled after this.)
func (w *inotifyWatcher) forget(p string, subtree bool) {
	w.mu.Lock()
	if !w.dirs[p] {
		w.mu.Unlock()
		return
	}
	drop := []string{p}
	delete(w.dirs, p)
	if subtree {
		for d := range w.dirs {
			if within(p, d) {
				drop = append(drop, d)
				delete(w.dirs, d)
			}
		}
	}
	w.mu.Unlock()
	for _, d := range drop {
		_ = w.fw.Remove(d) // best effort: the kernel may already have dropped it
	}
}

func (w *inotifyWatcher) handleError(err error) {
	if errors.Is(err, fsnotify.ErrEventOverflow) {
		w.rescan(w.allRoots())
		return
	}
	w.sendError(err)
}

func (w *inotifyWatcher) rescan(roots []string) {
	for _, r := range roots {
		w.send(Event{Path: r, Rescan: true})
	}
}

func (w *inotifyWatcher) allRoots() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	roots := make([]string, 0, len(w.roots))
	for r := range w.roots {
		roots = append(roots, r)
	}
	return roots
}

// rootsFor returns the root err's path lies under, or every root when the
// error names no watched path.
func (w *inotifyWatcher) rootsFor(err error) []string {
	var pe *fs.PathError
	if errors.As(err, &pe) {
		w.mu.Lock()
		r := rootOf(w.roots, pe.Path)
		w.mu.Unlock()
		if r != "" {
			return []string{r}
		}
	}
	return w.allRoots()
}

// Prune implements Pruner.
func (w *inotifyWatcher) Prune(dir string) {
	dir = filepath.Clean(dir)
	if w.isRoot(dir) {
		return
	}
	w.forget(dir, true)
}

func (w *inotifyWatcher) isRoot(p string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.roots[p]
}

func (w *inotifyWatcher) underRoot(p string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return rootOf(w.roots, p) != ""
}

// within reports whether p is root or inside it.
func within(root, p string) bool {
	if p == root {
		return true
	}
	rel, err := filepath.Rel(root, p)
	return err == nil && filepath.IsLocal(rel)
}

// rootOf returns the registered root containing p, or "".
func rootOf(roots map[string]bool, p string) string {
	for r := range roots {
		if within(r, p) {
			return r
		}
	}
	return ""
}

func (w *inotifyWatcher) send(ev Event) {
	w.sendMu.RLock()
	defer w.sendMu.RUnlock()
	if w.closed {
		return
	}
	select {
	case w.events <- ev:
	case <-w.quit:
	}
}

// sendError never blocks the event loop on an unread error, and never drops
// one silently: when the buffer is full, the affected root gets a Rescan.
func (w *inotifyWatcher) sendError(err error) {
	w.sendMu.RLock()
	if w.closed {
		w.sendMu.RUnlock()
		return
	}
	select {
	case w.errors <- err:
		w.sendMu.RUnlock()
		return
	default:
	}
	w.sendMu.RUnlock()
	w.rescan(w.rootsFor(err))
}

func (w *inotifyWatcher) Remove(root string) error {
	real, err := resolve(root)
	if err != nil {
		real = filepath.Clean(root)
	}
	w.mu.Lock()
	delete(w.roots, real)
	var drop []string
	for p := range w.dirs {
		if within(real, p) && rootOf(w.roots, p) == "" { // ours, and not inside another root
			drop = append(drop, p)
			delete(w.dirs, p)
		}
	}
	w.mu.Unlock()
	var errs []error
	for _, p := range drop {
		// ErrNonExistentWatch or EINVAL: the kernel already dropped the watch
		// because the directory was deleted.
		err := w.fw.Remove(p)
		if err != nil && !errors.Is(err, fsnotify.ErrNonExistentWatch) && !errors.Is(err, syscall.EINVAL) {
			errs = append(errs, &fs.PathError{Op: "unwatch", Path: p, Err: err})
		}
	}
	return errors.Join(errs...)
}

func (w *inotifyWatcher) Close() error {
	var err error
	w.closeOnce.Do(func() {
		close(w.quit) // unblock any sender stuck on a full channel
		w.sendMu.Lock()
		w.closed = true
		w.sendMu.Unlock()
		err = w.fw.Close()
		<-w.done
		close(w.events)
		close(w.errors)
	})
	return err
}
