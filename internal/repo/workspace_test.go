package repo

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/olliejudge/orion/internal/gitx"
	"github.com/olliejudge/orion/internal/model"
	"github.com/olliejudge/orion/internal/testrepo"
)

func TestRepoKeys(t *testing.T) {
	for _, tc := range []struct{ roots, want []string }{
		{[]string{"/a/api", "/a/web"}, []string{"api", "web"}},
		{[]string{"/a/x/api", "/b/y/api", "/c/web"}, []string{"x/api", "y/api", "web"}},
		{[]string{"/a/s/api", "/b/s/api"}, []string{"a/s/api", "b/s/api"}},
	} {
		if got := RepoKeys(tc.roots); !slices.Equal(got, tc.want) {
			t.Errorf("RepoKeys(%q) = %q, want %q", tc.roots, got, tc.want)
		}
	}
}

func TestDefaultName(t *testing.T) {
	for _, tc := range []struct {
		keys []string
		want string
	}{
		{[]string{"acme-api", "acme-web"}, "acme"},
		{[]string{"acme_api", "acme.web", "acme-game"}, "acme"},
		{[]string{"api", "web"}, "api + web"},
		{[]string{"app", "apple"}, "app"},
		{[]string{"café-x", "cafè-y"}, "caf"},
	} {
		if got := DefaultName(tc.keys); got != tc.want {
			t.Errorf("DefaultName(%q) = %q, want %q", tc.keys, got, tc.want)
		}
	}
}

// twoRepos returns two repos, each with a linked worktree holding an
// uncommitted file, so each engine gives its linked worktree colour 1.
func twoRepos(t *testing.T) (api, web string) {
	t.Helper()
	for i, name := range []string{"api", "web"} {
		r := initRepo(t, map[string]string{"README.md": "# " + name + "\n"})
		wt := r.WorktreeAdd(filepath.Join(t.TempDir(), name+"-agent"), "agent")
		wt.Write("todo.md", "x\n")
		if i == 0 {
			api = r.Path()
		} else {
			web = r.Path()
		}
	}
	return api, web
}

func openWorkspace(t *testing.T, paths ...string) *Workspace {
	t.Helper()
	engines, dups, _, err := OpenAll(context.Background(), paths, len(paths), "", gitx.Runner{})
	if err != nil {
		t.Fatal(err)
	}
	if len(dups) > 0 {
		t.Fatalf("dups = %q", dups)
	}
	return NewWorkspace("acme", engines)
}

func TestWorkspaceSnapshot(t *testing.T) {
	api, web := twoRepos(t)
	w := openWorkspace(t, api, web)
	s := w.Snapshot()
	apiKey, webKey := filepath.Base(api), filepath.Base(web)
	if s.Repo.Name != "acme" || s.Repo.Base != "" {
		t.Errorf("Repo = %+v, want the project name and no base", s.Repo)
	}
	if len(s.Repos) != 2 || s.Repos[0].Key != apiKey || s.Repos[1].Key != webKey || s.Repos[0].Base != "main" {
		t.Errorf("Repos = %+v", s.Repos)
	}
	var paths []string
	for _, f := range s.Tree {
		paths = append(paths, f.Path)
	}
	if want := []string{apiKey + "/README.md", webKey + "/README.md"}; !slices.Equal(paths, want) {
		t.Errorf("tree = %q, want %q", paths, want)
	}
	if len(s.Worktrees) != 4 {
		t.Fatalf("worktrees = %+v, want 4", s.Worktrees)
	}
	colors := map[int]int{}
	for i, wt := range s.Worktrees {
		wantRepo := apiKey
		if i >= 2 {
			wantRepo = webKey
		}
		if wt.Repo != wantRepo {
			t.Errorf("worktree %d repo = %q, want %q", i, wt.Repo, wantRepo)
		}
		if wt.IsMain && wt.ColorIndex != 0 {
			t.Errorf("main %s colour %d, want 0", wt.Path, wt.ColorIndex)
		}
		if !wt.IsMain {
			colors[wt.ColorIndex]++
			for _, e := range s.Overlays[wt.ID] {
				if e.Path != wt.Repo+"/todo.md" {
					t.Errorf("overlay path %q, want %s/todo.md", e.Path, wt.Repo)
				}
			}
		}
	}
	if len(colors) != 2 || colors[0] != 0 || colors[-1] != 0 {
		t.Errorf("linked worktree colours %v, want two distinct non-main colours", colors)
	}
}

func TestOpenAllSkipsSameRepo(t *testing.T) {
	r := initRepo(t, map[string]string{"a": "1"})
	wt := r.WorktreeAdd(filepath.Join(t.TempDir(), "wt"), "b")
	engines, dups, _, err := OpenAll(context.Background(), []string{r.Path(), wt.Path()}, 2, "", gitx.Runner{})
	if err != nil {
		t.Fatal(err)
	}
	if len(engines) != 1 || !slices.Equal(dups, []string{wt.Path()}) {
		t.Fatalf("engines %d, dups %q; want 1 and the linked worktree", len(engines), dups)
	}
}

// TestOpenAllSkipsFailedOptionalPaths: a path past optionalFrom that is not
// a repo is skipped and reported; one before it is an error.
func TestOpenAllSkipsFailedOptionalPaths(t *testing.T) {
	r := initRepo(t, map[string]string{"a": "1"})
	bad := t.TempDir()
	engines, _, failed, err := OpenAll(context.Background(), []string{r.Path(), bad}, 1, "", gitx.Runner{})
	if err != nil || len(engines) != 1 || len(failed) != 1 || !strings.Contains(failed[0].Error(), bad) {
		t.Fatalf("OpenAll = %d engines, failed %v, %v; want 1 engine and %s failed", len(engines), failed, err, bad)
	}
	if _, _, _, err := OpenAll(context.Background(), []string{bad, r.Path()}, 1, "", gitx.Runner{}); err == nil {
		t.Fatal("a required path that is not a repo did not fail")
	}
}

// runWorkspace runs w until the test ends and waits for every engine's
// watchers.
func runWorkspace(t *testing.T, w *Workspace) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- w.Run(ctx) }()
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("Run: %v", err)
			}
		case <-time.After(10 * time.Second):
			t.Error("Run did not return after cancel")
		}
	})
	for _, m := range w.members {
		select {
		case <-m.eng.ready:
		case <-time.After(5 * time.Second):
			t.Fatal("engine not ready")
		}
	}
}

func TestWorkspaceForwardsPatches(t *testing.T) {
	api, web := twoRepos(t)
	w := openWorkspace(t, api, web)
	seq := w.Snapshot().Seq
	ch, unsub := w.Subscribe()
	defer unsub()
	runWorkspace(t, w)

	webKey := filepath.Base(web)
	if err := os.WriteFile(filepath.Join(web, "app.js"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	deadline := time.After(15 * time.Second)
	for {
		select {
		case p, ok := <-ch:
			if !ok {
				t.Fatal("subscription dropped")
			}
			if p.Seq != seq+1 {
				t.Fatalf("seq %d after %d", p.Seq, seq)
			}
			seq = p.Seq
			for _, e := range p.Overlays[wtID(web)].Upsert {
				if e.Path == webKey+"/app.js" {
					if s := w.Snapshot(); s.Seq != seq {
						t.Errorf("snapshot seq %d, want %d", s.Seq, seq)
					}
					return
				}
			}
		case <-deadline:
			t.Fatal("no patch for app.js")
		}
	}
}

func TestWorkspaceResyncsClientsWhenEngineDropsIt(t *testing.T) {
	api, web := twoRepos(t)
	w := openWorkspace(t, api, web)
	ch, unsub := w.Subscribe()
	defer unsub()
	runWorkspace(t, w)

	w.mu.Lock()
	w.members[0].unsub() // what the engine does to a slow subscriber
	w.mu.Unlock()
	select {
	case _, ok := <-ch:
		if ok {
			t.Fatal("got a patch, want the subscription closed")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("subscription not closed")
	}
	if s := w.Snapshot(); len(s.Tree) != 2 {
		t.Errorf("tree after reload = %+v", s.Tree)
	}
	ch2, unsub2 := w.Subscribe()
	defer unsub2()
	if err := os.WriteFile(filepath.Join(api, "new.txt"), []byte("y\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case p := <-ch2:
		if p.Seq <= 1 {
			t.Errorf("seq %d", p.Seq)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("no patch after the reload")
	}
}

// treeKeys returns the top-level folders of s's tree.
func treeKeys(s model.Snapshot) []string {
	var keys []string
	for _, f := range s.Tree {
		k, _, _ := strings.Cut(f.Path, "/")
		if !slices.Contains(keys, k) {
			keys = append(keys, k)
		}
	}
	return keys
}

// expectClosed waits for ch to be closed, as a resync makes it.
func expectClosed(t *testing.T, ch <-chan model.Patch) {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		select {
		case _, ok := <-ch:
			if !ok {
				return
			}
		case <-deadline:
			t.Fatal("subscription not closed")
		}
	}
}

func TestWorkspaceReloadAddsAndDropsRepos(t *testing.T) {
	api, web := twoRepos(t)
	ctx := context.Background()
	w := openWorkspace(t, api)
	runWorkspace(t, w)
	apiKey, webKey := filepath.Base(api), filepath.Base(web)
	if got := treeKeys(w.Snapshot()); !slices.Equal(got, []string{apiKey}) {
		t.Fatalf("tree keys = %q, want [%s]", got, apiKey)
	}

	// Add web: clients resync, and web's changes flow.
	ch, unsub := w.Subscribe()
	defer unsub()
	added, removed, dups, failed, err := w.Reload(ctx, []string{api, web, web}, "", gitx.Runner{})
	if err != nil || len(added) != 1 || len(removed) != 0 || !slices.Equal(dups, []string{web}) || len(failed) != 0 {
		t.Fatalf("Reload = %q, %q, %q, %v, %v", added, removed, dups, failed, err)
	}
	expectClosed(t, ch)
	if got := treeKeys(w.Snapshot()); !slices.Equal(got, []string{apiKey, webKey}) {
		t.Fatalf("tree keys = %q, want [%s %s]", got, apiKey, webKey)
	}
	if got := w.Keys(); !slices.Equal(got, []string{apiKey, webKey}) {
		t.Fatalf("Keys = %q", got)
	}
	waitFor(t, 5*time.Second, func() bool {
		w.mu.Lock()
		defer w.mu.Unlock()
		select {
		case <-w.members[1].eng.ready:
			return true
		default:
			return false
		}
	})
	ch, unsub2 := w.Subscribe()
	defer unsub2()
	if err := os.WriteFile(filepath.Join(web, "app.js"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	awaitPatch(t, ch, func(p model.Patch) bool {
		for _, e := range p.Overlays[wtID(web)].Upsert {
			if e.Path == webKey+"/app.js" {
				return true
			}
		}
		return false
	})

	// Drop api: its engine stops and it leaves the map.
	w.mu.Lock()
	apiMember := w.members[0]
	w.mu.Unlock()
	added, removed, _, _, err = w.Reload(ctx, []string{web}, "", gitx.Runner{})
	if err != nil || len(added) != 0 || !slices.Equal(removed, []string{canon(api)}) {
		t.Fatalf("Reload = %q, %q, %v; want api removed", added, removed, err)
	}
	expectClosed(t, ch)
	select {
	case <-apiMember.done:
	default:
		t.Fatal("api's engine still running after it was dropped")
	}
	s := w.Snapshot()
	if got := treeKeys(s); !slices.Equal(got, []string{webKey}) {
		t.Fatalf("tree keys = %q, want [%s]", got, webKey)
	}
	for _, wt := range s.Worktrees {
		if wt.Repo != webKey {
			t.Fatalf("worktree %s of repo %q left after dropping api", wt.Path, wt.Repo)
		}
	}
}

func awaitPatch(t *testing.T, ch <-chan model.Patch, pred func(model.Patch) bool) {
	t.Helper()
	deadline := time.After(15 * time.Second)
	for {
		select {
		case p, ok := <-ch:
			if !ok {
				t.Fatal("subscription dropped")
			}
			if pred(p) {
				return
			}
		case <-deadline:
			t.Fatal("no matching patch")
		}
	}
}

// A repo whose name collides with a served one renames both keys, and the
// served repo's paths follow.
func TestWorkspaceReloadRekeys(t *testing.T) {
	a := testrepo.NewAt(t, filepath.Join(t.TempDir(), "one", "app"))
	b := testrepo.NewAt(t, filepath.Join(t.TempDir(), "two", "app"))
	for _, r := range []*testrepo.Repo{a, b} {
		r.Write("README.md", "x\n")
		r.Add("README.md")
		r.Commit("init")
	}
	w := openWorkspace(t, a.Path())
	runWorkspace(t, w)
	if got := treeKeys(w.Snapshot()); !slices.Equal(got, []string{"app"}) {
		t.Fatalf("tree keys = %q, want [app]", got)
	}
	if _, _, _, _, err := w.Reload(context.Background(), []string{a.Path(), b.Path()}, "", gitx.Runner{}); err != nil {
		t.Fatal(err)
	}
	if got := w.Keys(); !slices.Equal(got, []string{"one/app", "two/app"}) {
		t.Fatalf("Keys = %q, want [one/app two/app]", got)
	}
	var paths []string
	for _, f := range w.Snapshot().Tree {
		paths = append(paths, f.Path)
	}
	if want := []string{"one/app/README.md", "two/app/README.md"}; !slices.Equal(paths, want) {
		t.Fatalf("tree = %q, want %q", paths, want)
	}
}

func TestWorkspaceReloadKeepsReposOnFailure(t *testing.T) {
	api, web := twoRepos(t)
	w := openWorkspace(t, api, web)
	runWorkspace(t, w)
	ctx := context.Background()
	notRepo := t.TempDir()

	// One bad path is skipped; the rest apply.
	_, removed, _, failed, err := w.Reload(ctx, []string{api, notRepo}, "", gitx.Runner{})
	if err != nil || len(failed) != 1 || !slices.Equal(removed, []string{canon(web)}) {
		t.Fatalf("Reload = removed %q, failed %v, %v", removed, failed, err)
	}
	// Nothing left to serve: no change.
	before := w.Snapshot()
	if _, _, _, _, err := w.Reload(ctx, []string{notRepo}, "", gitx.Runner{}); err == nil {
		t.Fatal("Reload to no repos succeeded")
	}
	if after := w.Snapshot(); after.Seq != before.Seq || !slices.Equal(treeKeys(after), treeKeys(before)) {
		t.Fatalf("a failed Reload changed the map: %q → %q", treeKeys(before), treeKeys(after))
	}
}
