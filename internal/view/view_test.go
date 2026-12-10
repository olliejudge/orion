package view

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"

	"github.com/olliejudge/orion/internal/model"
)

// Synthetic paths only (see CLAUDE.md, Privacy).

func snap(files map[string]int64, overlays map[model.WorktreeID][]model.ChangeEntry) model.Snapshot {
	s := model.Snapshot{
		Type:      "snapshot",
		Seq:       7,
		Repo:      model.RepoInfo{Name: "demo", Base: "main", BaseSha: "b1"},
		Worktrees: []model.Worktree{{ID: "main", Path: "/r", Label: "main", IsMain: true}, {ID: "w1", Path: "/r.wt/a", Label: "a", ColorIndex: 1}},
		Overlays:  overlays,
		Activity:  []model.Activity{},
	}
	if s.Overlays == nil {
		s.Overlays = map[model.WorktreeID][]model.ChangeEntry{}
	}
	for _, p := range sortedKeys(files) {
		s.Tree = append(s.Tree, model.File{Path: p, Size: files[p], Touched: 1000 + files[p]})
	}
	return s
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

func treeOf(s model.Snapshot) map[string]model.File {
	out := map[string]model.File{}
	for _, f := range s.Tree {
		out[f.Path] = f
	}
	return out
}

func TestSnapshotCollapsesWhatTheBudgetCannotHold(t *testing.T) {
	files := map[string]int64{"README.md": 10, "src/a/x.go": 100, "src/a/y.go": 200, "src/b/z.go": 300, "docs/d.md": 50}
	s := snap(files, nil)

	got := treeOf(New(3).Snapshot(s))
	// The root shows README.md, docs and src: three entries, so nothing else fits.
	if len(got) != 3 {
		t.Fatalf("tree = %v, want README.md + 2 folders", got)
	}
	src := got["src"]
	if src.Files != 3 || src.Size != 600 || src.Touched != 1300 {
		t.Errorf("src = %+v, want 3 files, 600 bytes, touched 1300", src)
	}
	if want := int64(PackValue(100) + PackValue(200) + PackValue(300) + 0.5); src.Weight != want {
		t.Errorf("src weight = %d, want %d", src.Weight, want)
	}
	if got["README.md"] != (model.File{Path: "README.md", Size: 10, Touched: 1010}) {
		t.Errorf("README.md = %+v, want it as is", got["README.md"])
	}

	// A bigger budget opens the largest folder first: src (3 files) costs
	// one more entry (a and b for src). Then src/a would cost one more, but
	// src/b and docs, holding one entry each, cost nothing.
	got = treeOf(New(4).Snapshot(s))
	if keys := sortedKeys(got); !slices.Equal(keys, []string{"README.md", "docs/d.md", "src/a", "src/b/z.go"}) {
		t.Errorf("budget 4: tree %v", keys)
	}
}

func TestSnapshotFoldsChangesIntoTheirCollapsedFolder(t *testing.T) {
	files := map[string]int64{"top.txt": 1, "src/a/x.go": 100, "src/a/y.go": 200}
	ov := map[model.WorktreeID][]model.ChangeEntry{"w1": {
		{Path: "src/a/new.go", Kind: model.Added, Stage: model.Committed, Size: 5, Touched: 50},
		{Path: "src/a/x.go", Kind: model.Modified, Stage: model.Uncommitted, Size: 120, Touched: 70},
		{Path: "top.txt", Kind: model.Modified, Stage: model.Committed, Size: 2, Touched: 60},
	}}
	out := New(2).Snapshot(snap(files, ov))
	es := out.Overlays["w1"]
	want := []model.ChangeEntry{
		{Path: "src", Kind: model.Modified, Stage: model.Uncommitted, Touched: 70, Files: 2},
		{Path: "top.txt", Kind: model.Modified, Stage: model.Committed, Size: 2, Touched: 60},
	}
	if !slices.Equal(es, want) {
		t.Errorf("overlay = %+v, want %+v", es, want)
	}

	// One change with an unknown time makes the folded time unknown.
	ov["w1"] = append(ov["w1"], model.ChangeEntry{Path: "src/a/y.go", Kind: model.Deleted, Stage: model.Committed})
	es = New(2).Snapshot(snap(files, ov)).Overlays["w1"]
	if es[0].Touched != 0 || es[0].Files != 3 {
		t.Errorf("folded = %+v, want touched 0 and 3 files", es[0])
	}
}

func TestSnapshotRenameAcrossACollapsedFolder(t *testing.T) {
	files := map[string]int64{"a.txt": 1, "b.txt": 1, "old/x/f.go": 10, "old/x/g.go": 10}
	ov := map[model.WorktreeID][]model.ChangeEntry{"w1": {
		{Path: "a.txt", Kind: model.Renamed, From: "old/x/f.go", Stage: model.Uncommitted, Size: 10, Touched: 5},
	}}
	out := New(3).Snapshot(snap(files, ov))
	want := []model.ChangeEntry{
		{Path: "a.txt", Kind: model.Renamed, Stage: model.Uncommitted, Size: 10, Touched: 5},
		{Path: "old/x", Kind: model.Modified, Stage: model.Uncommitted, Touched: 5, Files: 1},
	}
	if got := out.Overlays["w1"]; !slices.Equal(got, want) {
		t.Errorf("overlay = %+v, want %+v", got, want)
	}
}

func TestOpenSwapsASummaryForItsContents(t *testing.T) {
	files := map[string]int64{"top.txt": 1, "src/a/x.go": 100, "src/b.go": 200}
	ov := map[model.WorktreeID][]model.ChangeEntry{"w1": {{Path: "src/b.go", Kind: model.Modified, Stage: model.Uncommitted, Size: 9, Touched: 3}}}
	v := New(2)
	s := v.Snapshot(snap(files, ov))
	if _, ok := treeOf(s)["src"]; !ok {
		t.Fatal("src is not collapsed")
	}

	p, ok := v.Open([]string{"src/"})
	if !ok {
		t.Fatal("Open sent nothing")
	}
	if p.Type != "patch" || p.Seq != s.Seq+1 {
		t.Errorf("patch %s seq %d, want patch seq %d", p.Type, p.Seq, s.Seq+1)
	}
	if p.Base == nil || !slices.Equal(p.Base.Remove, []string{"src"}) || p.Base.Sha != "b1" {
		t.Fatalf("base = %+v, want src removed at b1", p.Base)
	}
	var up []string
	for _, f := range p.Base.Upsert {
		up = append(up, f.Path)
	}
	if !slices.Equal(up, []string{"src/a", "src/b.go"}) {
		t.Errorf("upserted %v, want src/a and src/b.go", up)
	}
	op := p.Overlays["w1"]
	if !slices.Equal(op.Remove, []string{"src"}) || len(op.Upsert) != 1 || op.Upsert[0].Path != "src/b.go" {
		t.Errorf("overlay patch = %+v", op)
	}

	if _, ok := v.Open([]string{"src"}); ok {
		t.Error("opening an open folder sent a patch")
	}
	// Opening a deep path opens every folder above it.
	p, _ = v.Open([]string{"src/a"})
	if p.Base == nil || !slices.Equal(p.Base.Remove, []string{"src/a"}) {
		t.Errorf("base = %+v, want src/a removed", p.Base)
	}
}

func TestPatchUpdatesOnlyWhatTheClientSees(t *testing.T) {
	files := map[string]int64{"top.txt": 1, "src/a/x.go": 100, "src/a/y.go": 200}
	v := New(2)
	s := v.Snapshot(snap(files, nil))

	// An already-covered patch is dropped.
	if _, ok := v.Patch(model.Patch{Type: "patch", Seq: 7}); ok {
		t.Error("sent a patch the snapshot covered")
	}

	// A change inside a collapsed folder updates its folded entry only.
	p, ok := v.Patch(model.Patch{Type: "patch", Seq: 8, Overlays: map[model.WorktreeID]model.OverlayPatch{
		"w1": {Upsert: []model.ChangeEntry{{Path: "src/a/x.go", Kind: model.Modified, Stage: model.Uncommitted, Size: 1, Touched: 9}}},
	}})
	if !ok || p.Seq != s.Seq+1 || p.Base != nil {
		t.Fatalf("patch = %+v, want the client's next seq and no base change", p)
	}
	if up := p.Overlays["w1"].Upsert; len(up) != 1 || up[0] != (model.ChangeEntry{Path: "src/a", Kind: model.Modified, Stage: model.Uncommitted, Touched: 9, Files: 1}) {
		t.Errorf("overlay upsert = %+v", up)
	}

	// The same folded entry again (another edit, same time): nothing to send.
	if _, ok := v.Patch(model.Patch{Type: "patch", Seq: 9, Overlays: map[model.WorktreeID]model.OverlayPatch{
		"w1": {Upsert: []model.ChangeEntry{{Path: "src/a/x.go", Kind: model.Modified, Stage: model.Uncommitted, Size: 2, Touched: 9}}},
	}}); ok {
		t.Error("sent a patch that changed nothing visible")
	}

	// A base change under a collapsed folder updates its summary; activity passes through.
	act := []model.Activity{{TS: 1, Worktree: "w1", Kind: "merge"}}
	p, ok = v.Patch(model.Patch{Type: "patch", Seq: 10, Base: &model.BasePatch{Sha: "b2", Upsert: []model.File{{Path: "src/a/z.go", Size: 1}}}, Activity: act})
	if !ok || p.Base == nil || p.Base.Sha != "b2" || len(p.Base.Upsert) != 1 || p.Base.Upsert[0].Files != 3 {
		t.Fatalf("patch = %+v, want src's summary at 3 files and sha b2", p.Base)
	}
	if !slices.Equal(p.Activity, act) {
		t.Errorf("activity = %+v", p.Activity)
	}
}

func TestPatchDropsTheOverlayOfAVanishedWorktree(t *testing.T) {
	ov := map[model.WorktreeID][]model.ChangeEntry{"w1": {{Path: "src/x.go", Kind: model.Added, Stage: model.Uncommitted, Size: 1}}}
	v := New(1)
	v.Snapshot(snap(map[string]int64{"src/y.go": 1, "z": 1}, ov))
	wts := []model.Worktree{{ID: "main", Path: "/r", Label: "main", IsMain: true}}
	p, ok := v.Patch(model.Patch{Type: "patch", Seq: 8, Worktrees: wts, Overlays: map[model.WorktreeID]model.OverlayPatch{"w1": {Remove: []string{"src/x.go"}}}})
	if !ok || !slices.Equal(p.Overlays["w1"].Remove, []string{"src"}) || len(p.Worktrees) != 1 {
		t.Errorf("patch = %+v, want w1's folded entry removed with the new worktree list", p)
	}
}

// bigSnapshot is a project at the scale the summarized view exists for:
// `repos` repos holding `files` files in all, three folder levels deep,
// with `wts` worktrees changing `changes` files between them and a full
// activity ring.
func bigSnapshot(repos, files, wts, changes int) model.Snapshot {
	s := model.Snapshot{Type: "snapshot", Seq: 1, Repo: model.RepoInfo{Name: "project"}, Overlays: map[model.WorktreeID][]model.ChangeEntry{}}
	for r := range repos {
		s.Repos = append(s.Repos, model.RepoInfo{Key: fmt.Sprintf("repo%02d", r), Name: fmt.Sprintf("repo%02d", r), Base: "origin/main", BaseSha: "0123456789abcdef0123456789abcdef01234567"})
	}
	for i := range files {
		path := fmt.Sprintf("repo%02d/pkg%d/mod%d/sub%d/file_%05d.go", i%repos, i%7, i%11, i%5, i)
		s.Tree = append(s.Tree, model.File{Path: path, Size: int64(64 + (i*7919)%60000), Touched: 1_700_000_000_000 + int64(i)})
	}
	slices.SortFunc(s.Tree, func(a, b model.File) int {
		if a.Path < b.Path {
			return -1
		}
		return 1
	})
	for w := range wts {
		id := model.WorktreeID(fmt.Sprintf("%016x", w*104729))
		s.Worktrees = append(s.Worktrees, model.Worktree{
			ID: id, Path: fmt.Sprintf("/home/dev/work/repo%02d.wt/agent-%03d", w%repos, w), Label: fmt.Sprintf("agent/task-%03d", w),
			Branch: fmt.Sprintf("agent/task-%03d", w), Head: "89abcdef", IsMain: w < repos, ColorIndex: w % 10, Repo: fmt.Sprintf("repo%02d", w%repos),
		})
	}
	byRepo := map[string][]model.File{}
	for _, f := range s.Tree {
		byRepo[f.Path[:6]] = append(byRepo[f.Path[:6]], f)
	}
	for c := range changes {
		// A worktree changes files of its own repo.
		w := s.Worktrees[c%wts]
		own := byRepo[w.Repo]
		f := own[(c*31)%len(own)]
		s.Overlays[w.ID] = append(s.Overlays[w.ID], model.ChangeEntry{Path: f.Path, Kind: model.Modified, Stage: model.Uncommitted, Size: f.Size + 10, Touched: 1_700_000_100_000 + int64(c)})
	}
	for a := range activityLimit {
		f := s.Tree[(a*97)%files]
		s.Activity = append(s.Activity, model.Activity{TS: 1_700_000_200_000 + int64(a), Worktree: s.Worktrees[a%wts].ID, Kind: "modified", Path: f.Path})
	}
	return s
}

// The first view of a 10k-file, 100-worktree project must stay small
// whatever its size: the budget bounds the tree, and changes fold.
func TestBigProjectFirstViewIsSmall(t *testing.T) {
	s := bigSnapshot(17, 10_000, 100, 1_000)
	full, _ := json.Marshal(s)
	out := New(0).Snapshot(s)
	b, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Activity) != SnapshotActivity || out.Activity[len(out.Activity)-1] != s.Activity[len(s.Activity)-1] {
		t.Errorf("first view carries %d activity rows, want the newest %d", len(out.Activity), SnapshotActivity)
	}
	if len(out.Tree) > Budget {
		t.Errorf("first view holds %d tree entries, want ≤ %d", len(out.Tree), Budget)
	}
	if len(b) > 100_000 {
		t.Errorf("first view is %d bytes of JSON, want < 100 KB (the full snapshot is %d)", len(b), len(full))
	}
	// Nothing is lost: summaries add up to every file.
	n := 0
	for _, f := range out.Tree {
		n += max(f.Files, 1)
	}
	if n != 10_000 {
		t.Errorf("the first view accounts for %d files, want 10000", n)
	}
	t.Logf("full snapshot %d KB, first view %d KB (%d tree entries)", len(full)/1000, len(b)/1000, len(out.Tree))
}

func BenchmarkBigProjectSnapshot(b *testing.B) {
	s := bigSnapshot(17, 10_000, 100, 1_000)
	for b.Loop() {
		New(0).Snapshot(s)
	}
}

func BenchmarkBigProjectPatch(b *testing.B) {
	s := bigSnapshot(17, 10_000, 100, 1_000)
	v := New(0)
	v.Snapshot(s)
	seq := s.Seq
	b.ResetTimer()
	for i := 0; b.Loop(); i++ {
		seq++
		e := s.Overlays[s.Worktrees[i%100].ID][0]
		e.Touched += int64(i + 1)
		v.Patch(model.Patch{Type: "patch", Seq: seq, Overlays: map[model.WorktreeID]model.OverlayPatch{s.Worktrees[i%100].ID: {Upsert: []model.ChangeEntry{e}}}})
	}
}
