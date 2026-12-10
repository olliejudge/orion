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

// ignoreRefresh is the least time between two listings of one worktree's
// ignored directories, so a burst of new directories costs one git run.
const ignoreRefresh = time.Second

// ignoredDirs tells the file watcher which directories git ignores in each
// worktree (node_modules, build output and the like), so it never walks or
// watches them: their churn cannot change git status, and on linux each
// directory watched costs an inotify watch and a walk.
type ignoredDirs struct {
	ctx    context.Context
	r      gitx.Runner
	router func() *Router

	mu     sync.Mutex // held across listings, so one root is listed once
	byRoot map[string]*ignoreSet
}

// ignoreSet is one worktree's ignored directories as of at.
type ignoreSet struct {
	dirs  map[string]bool // absolute paths
	at    time.Time
	stale bool // a .gitignore changed: list again before use
}

func newIgnoredDirs(ctx context.Context, r gitx.Runner, router func() *Router) *ignoredDirs {
	return &ignoredDirs{ctx: ctx, r: r, router: router, byRoot: map[string]*ignoreSet{}}
}

// skip reports whether the watcher should leave dir out. Only a directory
// git lists as ignored itself is skipped (the watcher prunes everything
// under it), and never one that is or holds a worktree root, as linked
// worktrees often live in an ignored folder of the main one. A directory
// changed since its worktree's list was taken (e.g. a node_modules just
// created) has the list taken again, at most once per ignoreRefresh.
func (ig *ignoredDirs) skip(dir string) bool {
	rt := ig.router()
	if rt == nil {
		return false
	}
	if _, ok := under(dir, rt.commonDir); ok || rt.holdsRoot(dir) {
		return false
	}
	t, ok := rt.target(dir)
	if !ok {
		return false
	}
	ig.mu.Lock()
	defer ig.mu.Unlock()
	set := ig.byRoot[t.Root]
	if set == nil || set.stale {
		set = ig.list(t.Root)
	}
	if set.dirs[dir] {
		return true
	}
	if time.Since(set.at) < ignoreRefresh {
		return false
	}
	if fi, err := os.Lstat(dir); err != nil || !fi.ModTime().After(set.at) {
		return false
	}
	return ig.list(t.Root).dirs[dir]
}

// list takes root's list of ignored directories. ig.mu must be held. When
// git fails the list is empty, so nothing is skipped.
func (ig *ignoredDirs) list(root string) *ignoreSet {
	set := &ignoreSet{dirs: map[string]bool{}, at: time.Now()}
	ig.byRoot[root] = set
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

// invalidate makes the next skip under root list its ignored directories
// again, or under every root when root is "".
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
