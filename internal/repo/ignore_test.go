package repo

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"sync"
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
	ig.prime(main)
	ig.prime(wt)
	for rel, want := range map[string]bool{
		"node_modules":                         true,
		"node_modules/pkg":                     false, // never asked in a walk; only listed dirs are skipped
		"src":                                  false,
		"logs":                                 false,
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

// pruned records what ig asks the watcher to release.
type pruned struct {
	mu   sync.Mutex
	dirs []string
}

func (p *pruned) prune(dir string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dirs = append(p.dirs, dir)
}

func (p *pruned) has(dir string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Contains(p.dirs, dir)
}

func newTestIgnores(t *testing.T, path string, r gitx.Runner) (*ignoredDirs, *pruned) {
	t.Helper()
	e, err := Open(context.Background(), path, "", gitx.Runner{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	ig := newIgnoredDirs(ctx, r, e.router.Load)
	p := &pruned{}
	ig.prune = p.prune
	t.Cleanup(func() { cancel(); ig.wait() })
	return ig, p
}

// A directory created after the list was taken is not skipped at once, but
// is listed in the background and then pruned, however soon after the last
// list it appears (rm -rf node_modules && npm ci); after a .gitignore
// change, the list is taken again.
func TestIgnoredDirsSeesNewDirsAndRules(t *testing.T) {
	r := initRepo(t, map[string]string{".gitignore": "node_modules/\ndist/\n", "a.txt": "a\n"})
	ig, p := newTestIgnores(t, r.Path(), gitx.Runner{})
	main := canon(r.Path())
	ig.prime(main)
	// Two new ignored dirs back to back, well within any refresh gap.
	for _, name := range []string{"node_modules", "dist"} {
		dir := filepath.Join(main, name)
		r.Write(name+"/pkg/index.js", "x\n")
		if ig.skip(dir) {
			t.Fatalf("skip(%s) = true before any list knew it", name)
		}
		waitFor(t, 5*time.Second, func() bool { return ig.skip(dir) && p.has(dir) })
	}
	// Removed and made again: still known, so skipped at once.
	nm := filepath.Join(main, "node_modules")
	if err := os.RemoveAll(nm); err != nil {
		t.Fatal(err)
	}
	r.Write("node_modules/pkg/index.js", "x\n")
	if !ig.skip(nm) {
		t.Fatal("skip(node_modules) = false after it was made again")
	}

	r.Write("out/x.js", "x\n")
	ig.prime(main)
	if ig.skip(filepath.Join(main, "out")) {
		t.Fatal("skip(out) = true before out is ignored")
	}
	r.Write(".gitignore", "node_modules/\nout/\n")
	ig.invalidate(main)
	ig.skip(filepath.Join(main, "src")) // any miss starts a list
	waitFor(t, 5*time.Second, func() bool { return ig.skip(filepath.Join(main, "out")) })
}

// skip runs on the watcher's event loop: it must never wait for git, even
// when every --git-jobs slot is taken.
func TestIgnoredDirsSkipNeverWaitsForGit(t *testing.T) {
	r := initRepo(t, map[string]string{".gitignore": "node_modules/\n", "a.txt": "a\n"})
	jobs := gitx.NewJobs(1)
	ig, _ := newTestIgnores(t, r.Path(), gitx.Runner{Jobs: jobs})
	main := canon(r.Path())
	r.Write("node_modules/pkg/index.js", "x\n")
	// Take the only slot for 2 s, with a stand-in for git.
	hold := gitx.Runner{Git: "sh", Jobs: jobs}
	held := make(chan struct{})
	go func() {
		close(held)
		_, _ = hold.Run(context.Background(), main, "-c", "sleep 2")
	}()
	<-held
	time.Sleep(100 * time.Millisecond)
	start := time.Now()
	for range 20 {
		ig.skip(filepath.Join(main, "node_modules")) // no list yet: starts one, in the background
	}
	if d := time.Since(start); d > time.Second {
		t.Fatalf("skip took %v with git's slot taken", d)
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

// prunerWatcher is a fakeWatcher that records Prune calls.
type prunerWatcher struct {
	*fakeWatcher
	pruned
}

func (p *prunerWatcher) Prune(dir string) { p.prune(dir) }

// Run primes the lists before walking and wires the watcher's Prune, so an
// ignored dir made while it runs is released.
func TestRunPrunesNewIgnoredDirs(t *testing.T) {
	var skip func(string) bool
	got := make(chan struct{})
	pw := &prunerWatcher{fakeWatcher: &fakeWatcher{events: make(chan watch.Event, 16), errs: make(chan error, 16)}}
	orig := newWatcher
	newWatcher = func(s func(string) bool) (watch.Watcher, error) {
		skip = s
		close(got)
		return pw, nil
	}
	t.Cleanup(func() { newWatcher = orig })
	r := initRepo(t, map[string]string{".gitignore": "out/\nnode_modules/\n", "a.txt": "a\n"})
	r.Write("out/x", "x\n")
	startEngine(t, r.Path())
	<-got
	main := canon(r.Path())
	if !skip(filepath.Join(main, "out")) {
		t.Fatal("out not skipped: the list was not taken before the walk")
	}
	r.Write("node_modules/pkg/index.js", "x\n")
	nm := filepath.Join(main, "node_modules")
	skip(nm)
	waitFor(t, 5*time.Second, func() bool { return pw.has(nm) })
}
