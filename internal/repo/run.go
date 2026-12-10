package repo

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"maps"
	"sync"
	"time"

	"github.com/olliejudge/orion/internal/model"
	"github.com/olliejudge/orion/internal/watch"
)

const (
	debounce     = 150 * time.Millisecond // Global Constraints
	minInterval  = 250 * time.Millisecond // ≤ 4 recomputes/s per key
	pollInterval = 2 * time.Second        // spec §8 watcher-failure fallback
)

// newWatcher is swapped by tests that need a fake watcher. skip names the
// directories to leave out (see watch.SkipDirs).
var newWatcher = func(skip func(dir string) bool) (watch.Watcher, error) {
	return watch.New(watch.SkipDirs(skip))
}

// pollSet records which worktrees the watcher failed for (spec §8: log once,
// then poll their status every 2 s). all means the failure could not be
// pinned to one worktree, so everything is polled.
type pollSet struct {
	mu     sync.Mutex
	warned bool
	all    bool
	ids    map[model.WorktreeID]bool
}

func (p *pollSet) add(id model.WorktreeID, err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.warned {
		log.Printf("orion: file watcher: %v; polling git status every %v instead", err, pollInterval)
		p.warned = true
	}
	if id == "" {
		p.all = true
		return
	}
	if p.ids == nil {
		p.ids = map[model.WorktreeID]bool{}
	}
	p.ids[id] = true
}

func (p *pollSet) targets() (bool, map[model.WorktreeID]bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	ids := make(map[model.WorktreeID]bool, len(p.ids))
	for id := range p.ids {
		ids[id] = true
	}
	return p.all, ids
}

// noWatcher stands in when no watcher could be created: it never reports
// anything, and every worktree is polled instead.
type noWatcher struct{}

func (noWatcher) Events() <-chan watch.Event { return nil }
func (noWatcher) Errors() <-chan error       { return nil }
func (noWatcher) Add(string) error           { return nil }
func (noWatcher) Remove(string) error        { return nil }
func (noWatcher) Close() error               { return nil }

// Run watches the repo and keeps the model live until ctx is done. Watcher
// failures never stop it: the affected worktrees are polled instead.
func (e *Engine) Run(ctx context.Context) error {
	polls := &pollSet{}
	ignores := newIgnoredDirs(ctx, e.r, e.router.Load)
	w, err := newWatcher(ignores.skip)
	if err != nil {
		// e.g. linux's inotify instance limit (EMFILE)
		polls.add("", fmt.Errorf("start watcher: %w", err))
		w = noWatcher{}
	}
	if p, ok := w.(watch.Pruner); ok {
		ignores.prune = p.Prune
	}
	rw := &rootWatch{w: w, polls: polls, roots: map[string]rootState{}, prime: ignores.prime}
	var sched *Scheduler
	sched = NewScheduler(debounce, minInterval, func(key string, r Reason) {
		// Restore lost root watches first, so this recompute misses nothing
		// written while a root was unwatched; other worktrees whose root
		// reappeared get a status recompute of their own.
		rw.reconcile()
		if r&ReasonIgnores != 0 {
			e.rewalk(rw, ignores, model.WorktreeID(key))
		}
		e.fire(ctx, key, r)
		for _, id := range rw.takeFresh() {
			if string(id) != key {
				sched.Trigger(string(id), ReasonFiles)
			}
		}
	})
	ticker := time.NewTicker(pollInterval)
	defer func() {
		ticker.Stop()
		sched.Close() // waits for in-flight recomputes, which may still call e.watchRoots
		e.work.Lock()
		e.watchRoots = nil
		e.work.Unlock()
		ignores.wait() // ctx is done, so background lists stop promptly
		_ = w.Close()
	}()

	e.work.Lock()
	e.primeIgnores(ignores, e.mainRoot)
	if err := w.Add(e.mainRoot); err != nil {
		polls.add("", fmt.Errorf("watch %s: %w", e.mainRoot, err))
	}
	if _, inside := under(e.commonDir, e.mainRoot); !inside {
		if err := w.Add(e.commonDir); err != nil {
			polls.add("", fmt.Errorf("watch %s: %w", e.commonDir, err))
		}
	}
	e.watchRoots = rw.set
	e.rebuildRouting() // watches linked worktrees outside the main root
	e.work.Unlock()
	close(e.ready)
	e.triggerAll(sched, ReasonRescan) // catch changes made between Open and now

	events, errs := w.Events(), w.Errors()
	for {
		select {
		case <-ctx.Done():
			return nil
		case ev, ok := <-events:
			if !ok {
				events = nil
				polls.add("", errors.New("watcher event stream closed"))
				continue
			}
			e.dispatch(sched, rw, ignores, ev)
		case err, ok := <-errs:
			if !ok {
				errs = nil
				continue
			}
			var id model.WorktreeID
			var pe *fs.PathError
			if errors.As(err, &pe) {
				id = e.router.Load().Route(pe.Path).Worktree
			}
			polls.add(id, err)
		case <-ticker.C:
			all, ids := polls.targets()
			for _, id := range e.router.Load().ids() {
				switch {
				case all:
					sched.Trigger(string(id), ReasonFiles|ReasonRef)
				case ids[id]:
					sched.Trigger(string(id), ReasonFiles)
				}
			}
			if all {
				sched.Trigger(keyRefs, ReasonRefs)
			}
		}
	}
}

func (e *Engine) dispatch(s *Scheduler, rw *rootWatch, ig *ignoredDirs, ev watch.Event) {
	if ev.Rescan {
		// The path may be a root or (FSEvents drops) an ancestor of one, and
		// the dropped events may include a root's deletion.
		rw.markStale("")
		e.triggerAll(s, ReasonRescan)
		return
	}
	rw.markStale(ev.Path)
	router := e.router.Load()
	switch one, all := isIgnoreFile(ev.Path, e.commonDir); {
	case all:
		ig.invalidate("")
		for _, t := range router.byRoot {
			// Walking the main root again covers the worktrees inside it.
			if _, nested := under(t.Root, e.mainRoot); !nested || t.Root == e.mainRoot {
				s.Trigger(string(t.ID), ReasonFiles|ReasonIgnores)
			}
		}
	case one:
		if t, ok := router.target(ev.Path); ok {
			ig.invalidate(t.Root)
			s.Trigger(string(t.ID), ReasonFiles|ReasonIgnores)
		}
	}
	rt := router.Route(ev.Path)
	switch rt.Class {
	case FileEvent:
		s.Trigger(string(rt.Worktree), ReasonFiles)
	case WorktreeRefEvent:
		s.Trigger(string(rt.Worktree), ReasonRef)
	case RefsEvent:
		s.Trigger(keyRefs, ReasonRefs)
	case WorktreesChanged:
		s.Trigger(keyWorktrees, ReasonWorktrees)
	}
}

// rootWatch keeps the watcher's roots for linked worktrees outside the main
// root in line with the worktree set. It only ever tracks those roots.
//
// A root whose directory is deleted, renamed or replaced loses its inotify
// watch without notice (watches follow the inode, and the root's parent is
// not watched); the only sign is an event naming the root itself. Such a
// root is marked stale and added again before the next recompute. Add is
// idempotent, so a false alarm costs little (on darwin, whose path-based
// streams survive this, nothing), and inode numbers are not compared
// because a recreated directory can reuse its predecessor's.
type rootWatch struct {
	w     watch.Watcher
	polls *pollSet
	prime func(root string) // lists a root's ignored dirs before its walk; may be nil

	// ops serialises watcher calls, which can walk whole trees, and guards
	// want. The Run loop never takes it.
	ops  sync.Mutex
	want map[string]model.WorktreeID // roots the current worktrees need

	// mu guards roots and fresh. It is never held across a watcher call, so
	// the Run loop's markStale never waits for one.
	mu    sync.Mutex
	roots map[string]rootState
	fresh []model.WorktreeID // worktrees whose root reappeared since takeFresh
}

type rootState int

const (
	live    rootState = iota + 1 // non-zero: a missing key is never a state
	adding                       // Add in progress
	stale                        // the watch may be gone: Add again
	missing                      // the directory did not exist: Add again, then rescan its status
	polled                       // Add failed: the worktree is polled instead
)

// set is e.watchRoots: it records the roots the worktrees need and brings
// the watcher in line. It is called on every routing rebuild, often with an
// unchanged set, so it only acts on differences.
func (rw *rootWatch) set(want map[string]model.WorktreeID) {
	rw.ops.Lock()
	defer rw.ops.Unlock()
	rw.want = maps.Clone(want)
	rw.sync()
}

// reconcile re-adds stale and missing roots.
func (rw *rootWatch) reconcile() {
	rw.ops.Lock()
	defer rw.ops.Unlock()
	rw.sync()
}

// sync unwatches unwanted roots and watches wanted ones that have no live
// watch. rw.ops must be held; rw.mu is released around the watcher calls.
func (rw *rootWatch) sync() {
	type job struct {
		root string
		id   model.WorktreeID
		prev rootState // 0: never added
	}
	var drop []string
	var add []job
	rw.mu.Lock()
	for root := range rw.roots {
		if _, ok := rw.want[root]; !ok {
			drop = append(drop, root)
			delete(rw.roots, root)
		}
	}
	for root, id := range rw.want {
		if st := rw.roots[root]; st == 0 || st == stale || st == missing {
			add = append(add, job{root, id, st})
			rw.roots[root] = adding
		}
	}
	rw.mu.Unlock()

	for _, root := range drop {
		_ = rw.w.Remove(root)
	}
	errs := make([]error, len(add))
	for i, j := range add {
		if rw.prime != nil {
			rw.prime(j.root)
		}
		errs[i] = rw.w.Add(j.root)
	}

	rw.mu.Lock()
	defer rw.mu.Unlock()
	for i, j := range add {
		switch err := errs[i]; {
		case err == nil:
			if rw.roots[j.root] == adding {
				rw.roots[j.root] = live
			} // else marked stale meanwhile: added again next time
			if j.prev == missing {
				// A new worktree's status is computed by the recompute
				// that found it; a reappearing root's status may be old.
				rw.fresh = append(rw.fresh, j.id)
			}
		case errors.Is(err, fs.ErrNotExist):
			// Gone: the worktree sync drops it, or it comes back and is retried.
			rw.roots[j.root] = missing
		default:
			rw.roots[j.root] = polled
			rw.polls.add(j.id, fmt.Errorf("watch %s: %w", j.root, err))
		}
	}
}

// markStale marks the outside root p stale if it is watched (or being
// added), or every such root when p is "". Other paths are ignored.
func (rw *rootWatch) markStale(p string) {
	rw.mu.Lock()
	defer rw.mu.Unlock()
	if p != "" {
		if st, ok := rw.roots[p]; ok && (st == live || st == adding) {
			rw.roots[p] = stale
		}
		return
	}
	for root, st := range rw.roots {
		if st == live || st == adding {
			rw.roots[root] = stale
		}
	}
}

// takeFresh returns and clears the worktrees whose root reappeared.
func (rw *rootWatch) takeFresh() []model.WorktreeID {
	rw.mu.Lock()
	defer rw.mu.Unlock()
	fresh := rw.fresh
	rw.fresh = nil
	return fresh
}

// rewalk walks worktree id's root again after its ignore rules changed, so
// directories they no longer ignore get watched. A worktree inside the main
// root is walked as part of it, as its root is not a watcher root of its own.
func (e *Engine) rewalk(rw *rootWatch, ig *ignoredDirs, id model.WorktreeID) {
	var root string
	for _, t := range e.router.Load().byRoot {
		if t.ID == id {
			root = t.Root
		}
	}
	if root == "" {
		return
	}
	if _, nested := under(root, e.mainRoot); nested {
		root = e.mainRoot
	}
	e.primeIgnores(ig, root)
	rw.ops.Lock()
	defer rw.ops.Unlock()
	if err := rw.w.Add(root); err != nil {
		rw.polls.add(id, fmt.Errorf("watch %s: %w", root, err))
	}
}

// primeIgnores lists the ignored directories of every worktree whose root
// is root or inside it, in parallel (git's own cap still applies), so a walk
// of root leaves them out from the start.
func (e *Engine) primeIgnores(ig *ignoredDirs, root string) {
	var wg sync.WaitGroup
	for _, t := range e.router.Load().byRoot {
		if _, ok := under(t.Root, root); ok {
			wg.Go(func() { ig.prime(t.Root) })
		}
	}
	wg.Wait()
}

func (e *Engine) triggerAll(s *Scheduler, r Reason) {
	for _, id := range e.router.Load().ids() {
		s.Trigger(string(id), r)
	}
	s.Trigger(keyRefs, r)
}
