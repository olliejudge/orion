package repo

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/olliejudge/orion/internal/gitx"
	"github.com/olliejudge/orion/internal/watch"
)

func TestIgnoredDirsSkip(t *testing.T) {
	r := initRepo(t, map[string]string{
		".gitignore": "node_modules/\nbuild\n.claude/worktrees/\n*.log\n",
		"src/app.js": "x\n",
	})
	agent := r.WorktreeAdd(".claude/worktrees/agent", "agent")
	r.Write("node_modules/pkg/index.js", "x\n")
	r.Write("src/build/out.js", "x\n")
	r.Write("untracked/build/out.js", "x\n")
	r.Write("logs/debug.log", "x\n") // all ignored, but no rule ignores the folder
	r.Write("debug.log", "x\n")
	agent.Write("node_modules/pkg/index.js", "x\n")
	e, err := Open(context.Background(), r.Path(), "", gitx.Runner{})
	if err != nil {
		t.Fatal(err)
	}
	ig := newIgnoredDirs(context.Background(), e.r, e.router.Load)
	main, wt := canon(r.Path()), canon(agent.Path())
	for rel, want := range map[string]bool{
		"node_modules":                         true,
		"node_modules/pkg":                     false, // never asked in a walk; only listed dirs are skipped
		"src":                                  false,
		"src/build":                            true,
		"untracked":                            false,
		"untracked/build":                      true,
		".git":                                 false,
		".git/refs":                            false,
		".claude":                              false,
		".claude/worktrees":                    false, // ignored, but holds a worktree
		".claude/worktrees/agent":              false, // a worktree root
		".claude/worktrees/agent/node_modules": true,
	} {
		if got := ig.skip(filepath.Join(main, rel)); got != want {
			t.Errorf("skip(%s) = %v, want %v", rel, got, want)
		}
	}
	if !ig.skip(filepath.Join(wt, "node_modules")) {
		t.Errorf("skip(%s/node_modules) = false, want true", wt)
	}
}

// A directory created after the list was taken is listed again, so a fresh
// node_modules is skipped; after a .gitignore change, the list is redone.
func TestIgnoredDirsSeesNewDirsAndRules(t *testing.T) {
	r := initRepo(t, map[string]string{".gitignore": "node_modules/\n", "a.txt": "a\n"})
	e, err := Open(context.Background(), r.Path(), "", gitx.Runner{})
	if err != nil {
		t.Fatal(err)
	}
	ig := newIgnoredDirs(context.Background(), e.r, e.router.Load)
	main := canon(r.Path())
	if ig.skip(filepath.Join(main, "src")) { // takes the first list
		t.Fatal("skip(src) = true before it exists")
	}
	time.Sleep(ignoreRefresh + 50*time.Millisecond)
	r.Write("node_modules/pkg/index.js", "x\n")
	if !ig.skip(filepath.Join(main, "node_modules")) {
		t.Fatal("skip(node_modules) = false for a node_modules created after the list")
	}

	r.Write("dist/out.js", "x\n")
	if ig.skip(filepath.Join(main, "dist")) {
		t.Fatal("skip(dist) = true before dist is ignored")
	}
	r.Write(".gitignore", "node_modules/\ndist/\n")
	ig.invalidate(main)
	if !ig.skip(filepath.Join(main, "dist")) {
		t.Fatal("skip(dist) = false after .gitignore started ignoring it")
	}
}

// Run hands the watcher a skip func that leaves ignored directories out.
func TestRunWatcherSkipsIgnoredDirs(t *testing.T) {
	var skip func(string) bool
	got := make(chan struct{})
	orig := newWatcher
	newWatcher = func(s func(string) bool) (watch.Watcher, error) {
		skip = s
		close(got)
		return &fakeWatcher{events: make(chan watch.Event, 16), errs: make(chan error, 16)}, nil
	}
	t.Cleanup(func() { newWatcher = orig })
	r := initRepo(t, map[string]string{".gitignore": "out/\n", "a.txt": "a\n"})
	r.Write("out/x", "x\n")
	if err := os.MkdirAll(filepath.Join(r.Path(), "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	startEngine(t, r.Path())
	<-got
	if !skip(filepath.Join(canon(r.Path()), "out")) || skip(filepath.Join(canon(r.Path()), "src")) {
		t.Fatal("Run's skip func does not follow the repo's .gitignore")
	}
}

func TestIsIgnoreFile(t *testing.T) {
	common := "/r/.git"
	for p, want := range map[string][2]bool{
		"/r/.gitignore":        {true, false},
		"/r/src/.gitignore":    {true, false},
		"/r/.git/info/exclude": {false, true},
		"/r/src/app.js":        {false, false},
		"/r/.gitignore.d/x":    {false, false},
	} {
		one, all := isIgnoreFile(p, common)
		if one != want[0] || all != want[1] {
			t.Errorf("isIgnoreFile(%s) = %v, %v; want %v", p, one, all, want)
		}
	}
}

// When .gitignore stops ignoring a folder, the root is walked again, so
// later changes in that folder are seen.
func TestEngineWatchesFolderOnceUnignored(t *testing.T) {
	r := initRepo(t, map[string]string{".gitignore": "dist/\n", "a.txt": "a\n"})
	r.Write("dist/a.js", "a\n")
	e, _ := startEngine(t, r.Path())
	id := wtID(r.Path())
	r.Write(".gitignore", "# nothing\n")
	waitFor(t, 10*time.Second, func() bool { _, ok := snapEntry(e, id, "dist/a.js"); return ok })
	time.Sleep(2 * (debounce + minInterval)) // the rewalk runs with that recompute
	r.Write("dist/b.js", "b\n")
	waitFor(t, 10*time.Second, func() bool { _, ok := snapEntry(e, id, "dist/b.js"); return ok })
}
