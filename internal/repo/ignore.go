package repo

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/olliejudge/orion/internal/gitx"
)

// ignoreGap is the least time between two background listings of one
// worktree's ignored directories, so a burst of new directories (a
// checkout, an npm install) costs a few git runs, not one per directory.
const ignoreGap = 250 * time.Millisecond

// mtimeSlack widens "newer than the list": file times come from the
// kernel's coarse clock, so a directory made just after a list was taken
// can carry an earlier time than the list's.
const mtimeSlack = time.Second

// ignoredDirs tells the file watcher which directories git ignores in each
// worktree (node_modules, build output and the like), so it never walks or
// watches them: their churn cannot change git status, and on linux each
// directory watched costs an inotify watch and a walk.
//
// skip is called on the watcher's event loop, so it only reads a cache and
// never runs git. Lists are taken up front by prime, before a root is
// walked, and in the background when skip meets a directory newer than its
// worktree's list; a background list then has prune release the watches on
// any ignored directory that was walked meanwhile.
type ignoredDirs struct {
	ctx    context.Context
	r      gitx.Runner
	router func() *Router
	prune  func(dir string) // set before the first walk; may be nil

	mu      sync.Mutex // guards the fields below; never held across git
	byRoot  map[string]*ignoreSet
	running map[string]bool // root → a background list is running
	again   map[string]bool // root → asked for again while running
	wg      sync.WaitGroup  // background lists
}

// ignoreSet is one worktree's ignored directories as of at.
type ignoreSet struct {
	dirs  map[string]bool // absolute paths
	at    time.Time
	stale bool // a .gitignore changed: list again
}

func newIgnoredDirs(ctx context.Context, r gitx.Runner, router func() *Router) *ignoredDirs {
	return &ignoredDirs{
		ctx: ctx, r: r, router: router,
		byRoot: map[string]*ignoreSet{}, running: map[string]bool{}, again: map[string]bool{},
	}
}

// skip reports whether the watcher should leave dir out. Only a directory
// git lists as ignored itself is skipped (the watcher leaves out everything
// under it), and never one that is or holds a worktree root, as linked
// worktrees often live in an ignored folder of the main one. A directory
// the list may not know yet (it is newer than the list, or there is no
// list) is not skipped now, but has the list taken again in the background.
func (ig *ignoredDirs) skip(dir string) bool {
	root, ok := ig.rootFor(dir)
	if !ok {
		return false
	}
	ig.mu.Lock()
	set := ig.byRoot[root]
	if set != nil && set.dirs[dir] {
		ig.mu.Unlock()
		return true
	}
	refresh := set == nil || set.stale
	ig.mu.Unlock()
	if !refresh {
		fi, err := os.Lstat(dir)
		refresh = err == nil && fi.ModTime().After(set.at.Add(-mtimeSlack))
	}
	if refresh {
		ig.refresh(root)
	}
	return false
}

// rootFor returns the root of the worktree whose ignore rules apply to dir,
// or false when dir must never be skipped.
func (ig *ignoredDirs) rootFor(dir string) (string, bool) {
	rt := ig.router()
	if rt == nil {
		return "", false
	}
	if _, ok := under(dir, rt.commonDir); ok || rt.holdsRoot(dir) {
		return "", false
	}
	t, ok := rt.target(dir)
	return t.Root, ok
}

// prime takes root's list now, on the caller's goroutine; call it before
// walking root, so the walk already leaves its ignored directories out.
func (ig *ignoredDirs) prime(root string) {
	set := ig.list(root)
	ig.mu.Lock()
	ig.byRoot[root] = set
	ig.mu.Unlock()
}

// refresh takes root's list again in the background, then prunes. Calls
// while one runs are folded into one more run, at least ignoreGap later.
func (ig *ignoredDirs) refresh(root string) {
	ig.mu.Lock()
	defer ig.mu.Unlock()
	if ig.ctx.Err() != nil {
		return
	}
	if ig.running[root] {
		ig.again[root] = true
		return
	}
	ig.running[root] = true
	ig.wg.Go(func() {
		for {
			set := ig.list(root)
			ig.mu.Lock()
			ig.byRoot[root] = set
			rerun := ig.again[root] && ig.ctx.Err() == nil
			delete(ig.again, root)
			if !rerun {
				delete(ig.running, root)
			}
			ig.mu.Unlock()
			ig.pruneSet(set)
			if !rerun {
				return
			}
			select {
			case <-time.After(time.Until(set.at.Add(ignoreGap))):
			case <-ig.ctx.Done():
				ig.mu.Lock()
				delete(ig.running, root)
				ig.mu.Unlock()
				return
			}
		}
	})
}

// pruneSet has the watcher release every directory in set that a walk
// reached before the list knew it (releasing one never watched is a no-op).
func (ig *ignoredDirs) pruneSet(set *ignoreSet) {
	if ig.prune == nil {
		return
	}
	for dir := range set.dirs {
		if _, ok := ig.rootFor(dir); ok {
			ig.prune(dir)
		}
	}
}

// wait returns once no background list is running. Cancel ctx first.
func (ig *ignoredDirs) wait() { ig.wg.Wait() }

// list takes root's list of ignored directories. When git fails the list
// is empty, so nothing is skipped.
func (ig *ignoredDirs) list(root string) *ignoreSet {
	set := &ignoreSet{dirs: map[string]bool{}, at: time.Now()}
	out, err := ig.r.Run(ig.ctx, root, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z")
	if err != nil {
		return set
	}
	// ls-files also lists an untracked directory whose files all happen to be
	// ignored; a file created there later would count. Keep only directories
	// an ignore rule matches.
	var cands []byte
	for _, p := range strings.Split(string(out), "\x00") {
		if strings.HasSuffix(p, "/") {
			cands = append(append(cands, p...), 0)
		}
	}
	if len(cands) == 0 {
		return set
	}
	out, err = ig.r.RunInput(ig.ctx, root, cands, "check-ignore", "--stdin", "-z")
	var exit *exec.ExitError
	if err != nil && (!errors.As(err, &exit) || exit.ExitCode() != 1) { // 1: none matched
		return set
	}
	for _, p := range strings.Split(string(out), "\x00") {
		if d := strings.TrimSuffix(p, "/"); d != "" {
			set.dirs[filepath.Join(root, filepath.FromSlash(d))] = true
		}
	}
	return set
}

// invalidate marks root's list stale, or every list when root is "": the
// next skip there takes it again in the background.
func (ig *ignoredDirs) invalidate(root string) {
	ig.mu.Lock()
	defer ig.mu.Unlock()
	for r, set := range ig.byRoot {
		if root == "" || r == root {
			set.stale = true
		}
	}
}

// isIgnoreFile reports whether a change to p can change which files git
// ignores in its worktree, or in every worktree when all is set.
func isIgnoreFile(p, commonDir string) (one, all bool) {
	if p == filepath.Join(commonDir, "info", "exclude") {
		return false, true
	}
	return filepath.Base(p) == ".gitignore", false
}
