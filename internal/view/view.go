// Package view summarizes orion's state for one client. A big project (many
// repos, tens of thousands of files) is too much to send, parse and lay out
// up front, so each connection gets a projection of the full state: folders
// the client has not opened are collapsed into one tree entry each (with
// their file count, total size, latest commit time and layout weight), and
// every worktree's changes inside such a folder fold into one overlay entry
// at the folder's path. The client opens folders as they grow large enough
// on screen to need their contents; a View then sends just what changed.
//
// Projections are diffed like the engine's own states (see model.Store), so
// a patch touching only collapsed folders becomes a small update of their
// summaries, and one touching nothing on screen sends nothing at all.
package view

import (
	"cmp"
	"container/heap"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/olliejudge/orion/internal/model"
)

// Budget is roughly how many entries (tree entries plus overlay entries) a
// client's first view holds: enough to draw every repo's main folders, small
// enough to send and lay out in a moment on any machine. With a hundred
// worktrees and a full activity ring beside it, that is well under 100 KB.
const Budget = 300

// MaxOpen caps how many folders one client can open, so a misbehaving client
// cannot grow the server's per-connection state without bound.
const MaxOpen = 100_000

// activityLimit matches the Store's and the client's: the rows kept.
const activityLimit = 200

// SnapshotActivity is how many of the newest activity rows a summarized
// snapshot carries: the Activity panel shows at most 80, and with commit
// subjects a full ring would be the snapshot's biggest part. Later rows
// arrive with patches as usual.
const SnapshotActivity = 100

// View is one client's summarized view of a Source's state. It is not safe
// for concurrent use: each connection owns one.
type View struct {
	budget int
	open   map[string]bool // opened folders; the root is always open

	// The full state, kept in step with the source.
	repo     model.RepoInfo
	repos    []model.RepoInfo
	wts      []model.Worktree
	tree     map[string]model.File
	overlays map[model.WorktreeID]map[string]model.ChangeEntry
	activity []model.Activity
	srcSeq   uint64

	seq  uint64      // the client's own sequence: every message sent bumps it
	sent model.State // the projection the client holds
}

// New returns a View whose first snapshot holds about budget tree entries
// (Budget when budget ≤ 0).
func New(budget int) *View {
	if budget <= 0 {
		budget = Budget
	}
	return &View{budget: budget, open: map[string]bool{"": true}}
}

// Snapshot (re)loads the full state from s and returns the client's
// summarized snapshot. Folders opened earlier stay open; on top of those,
// the largest folders are opened until the view holds about the budget.
func (v *View) Snapshot(s model.Snapshot) model.Snapshot {
	v.repo, v.repos, v.wts, v.srcSeq = s.Repo, slices.Clone(s.Repos), slices.Clone(s.Worktrees), s.Seq
	v.tree = make(map[string]model.File, len(s.Tree))
	for _, f := range s.Tree {
		v.tree[f.Path] = f
	}
	v.overlays = map[model.WorktreeID]map[string]model.ChangeEntry{}
	for id, es := range s.Overlays {
		if len(es) == 0 {
			continue
		}
		o := make(map[string]model.ChangeEntry, len(es))
		for _, e := range es {
			o[e.Path] = e
		}
		v.overlays[id] = o
	}
	v.activity = slices.Clone(s.Activity)
	v.fill()
	v.sent = v.project()
	v.seq++

	out := model.Snapshot{
		Type:      "snapshot",
		Seq:       v.seq,
		Repo:      v.repo,
		Repos:     v.repos,
		Worktrees: v.wts,
		Tree:      sortedFiles(v.sent.Tree),
		Overlays:  map[model.WorktreeID][]model.ChangeEntry{},
		Activity:  slices.Clone(v.activity[max(0, len(v.activity)-SnapshotActivity):]),
		Version:   s.Version,
	}
	if out.Worktrees == nil {
		out.Worktrees = []model.Worktree{}
	}
	if out.Activity == nil {
		out.Activity = []model.Activity{}
	}
	for id, o := range v.sent.Overlays {
		out.Overlays[id] = sortedEntries(o)
	}
	return out
}

// Patch brings the full state up to p and returns what the client needs to
// follow it, or false when p was already covered (an older seq) or changed
// nothing the client sees.
func (v *View) Patch(p model.Patch) (model.Patch, bool) {
	if v.tree == nil || p.Seq <= v.srcSeq {
		return model.Patch{}, false
	}
	v.apply(p)
	out := v.diff()
	out.Worktrees, out.Repos, out.Activity = p.Worktrees, p.Repos, p.Activity
	return v.stamp(out)
}

// Open opens the given folders (and every folder above them) and returns
// the patch that swaps their summaries for their contents, or false when
// nothing changed.
func (v *View) Open(paths []string) (model.Patch, bool) {
	changed := false
	for _, p := range paths {
		p = strings.Trim(p, "/")
		for p != "" && !v.open[p] && len(v.open) < MaxOpen {
			v.open[p] = true
			changed = true
			p = parent(p)
		}
	}
	if !changed || v.tree == nil {
		return model.Patch{}, false
	}
	return v.stamp(v.diff())
}

// stamp numbers p as the client's next message, unless it is empty.
func (v *View) stamp(p model.Patch) (model.Patch, bool) {
	if p.Worktrees == nil && p.Base == nil && p.Overlays == nil && p.Activity == nil && p.Repos == nil {
		return model.Patch{}, false
	}
	v.seq++
	p.Type, p.Seq = "patch", v.seq
	return p, true
}

// diff projects the current state and returns the change from the last
// projection the client was sent (as Base and Overlays only).
func (v *View) diff() model.Patch {
	next := v.project()
	var p model.Patch
	if b := diffBase(v.sent.Tree, next.Tree); b != nil || v.sent.Repo.BaseSha != next.Repo.BaseSha {
		if b == nil {
			b = &model.BasePatch{Upsert: []model.File{}, Remove: []string{}}
		}
		b.Sha = next.Repo.BaseSha
		p.Base = b
	}
	p.Overlays = diffOverlays(v.sent.Overlays, next.Overlays)
	v.sent = next
	return p
}

// apply brings the full state up to p (as the client's store does).
func (v *View) apply(p model.Patch) {
	v.srcSeq = p.Seq
	if p.Worktrees != nil {
		v.wts = p.Worktrees
	}
	if p.Repos != nil {
		v.repos = p.Repos
	}
	if p.Base != nil {
		if p.Repos == nil {
			v.repo.BaseSha = p.Base.Sha
		}
		for _, f := range p.Base.Upsert {
			v.tree[f.Path] = f
		}
		for _, path := range p.Base.Remove {
			delete(v.tree, path)
		}
	}
	for id, op := range p.Overlays {
		o := v.overlays[id]
		if o == nil {
			o = map[string]model.ChangeEntry{}
		}
		for _, path := range op.Remove {
			delete(o, path)
		}
		for _, e := range op.Upsert {
			o[e.Path] = e
		}
		if len(o) == 0 {
			delete(v.overlays, id)
		} else {
			v.overlays[id] = o
		}
	}
	present := map[model.WorktreeID]bool{}
	for _, wt := range v.wts {
		present[wt.ID] = true
	}
	for id := range v.overlays {
		if !present[id] {
			delete(v.overlays, id)
		}
	}
	v.activity = append(v.activity, p.Activity...)
	if over := len(v.activity) - activityLimit; over > 0 {
		v.activity = slices.Clone(v.activity[over:])
	}
}

// collapsedAt returns the collapsed folder that stands for path: its
// shallowest folder that is not open, or "" when every folder above path is
// open (path itself is then shown).
func (v *View) collapsedAt(path string) string {
	for i := 0; ; {
		j := strings.IndexByte(path[i:], '/')
		if j < 0 {
			return ""
		}
		if dir := path[:i+j]; !v.open[dir] {
			return dir
		}
		i += j + 1
	}
}

// project returns the summarized state for the current open set.
//
//   - A base file under a collapsed folder adds to that folder's entry (its
//     count, size, layout weight and latest commit time).
//   - A worktree's changes under a collapsed folder fold into one entry at
//     the folder's path, for that worktree: kind modified, uncommitted if any
//     change is, touched at the latest change (0 if any time is unknown), and
//     Files the number of changes.
//   - A shown rename whose old path is collapsed loses its From, and the old
//     path's folder gets the change instead, as the client would show it.
//
// Folder entries count base files only, so a worktree's edit never changes
// base: the client reads a base change as a possible merge.
func (v *View) project() model.State {
	st := model.State{Repo: v.repo, Tree: map[string]model.File{}, Overlays: map[model.WorktreeID]map[string]model.ChangeEntry{}}
	weights := map[string]float64{}
	for path, f := range v.tree {
		dir := v.collapsedAt(path)
		if dir == "" {
			st.Tree[path] = f
			continue
		}
		agg := st.Tree[dir]
		agg.Path = dir
		agg.Files++
		agg.Size += f.Size
		agg.Touched = max(agg.Touched, f.Touched)
		st.Tree[dir] = agg
		weights[dir] += PackValue(f.Size)
	}
	for dir, w := range weights {
		agg := st.Tree[dir]
		agg.Weight = int64(math.Round(w))
		st.Tree[dir] = agg
	}

	type fold struct {
		e       model.ChangeEntry
		unknown bool // some folded change has no time
	}
	for id, o := range v.overlays {
		out := map[string]model.ChangeEntry{}
		folds := map[string]*fold{}
		add := func(dir string, e model.ChangeEntry) {
			f := folds[dir]
			if f == nil {
				f = &fold{e: model.ChangeEntry{Path: dir, Kind: model.Modified, Stage: e.Stage}}
				folds[dir] = f
			}
			f.e.Files++
			if e.Stage == model.Uncommitted {
				f.e.Stage = model.Uncommitted
			}
			if e.Touched == 0 {
				f.unknown = true
			}
			f.e.Touched = max(f.e.Touched, e.Touched)
		}
		for path, e := range o {
			dir := v.collapsedAt(path)
			if e.Kind == model.Renamed && e.From != "" {
				if from := v.collapsedAt(e.From); from != "" {
					if _, inBase := v.tree[e.From]; inBase && from != dir {
						add(from, e)
					}
					e.From = ""
				}
			}
			if dir == "" {
				out[path] = e
			} else {
				add(dir, e)
			}
		}
		for dir, f := range folds {
			if f.unknown {
				f.e.Touched = 0
			}
			out[dir] = f.e
		}
		if len(out) > 0 {
			st.Overlays[id] = out
		}
	}
	return st
}

// fill opens folders, largest first, while the view stays within budget
// entries. Opening a folder costs its children (less the one entry it
// was), plus, per worktree with changes in it, the entries those changes
// spread over among its children (less the one folded entry it had).
// Folders already open stay open, whatever the budget.
func (v *View) fill() {
	files := map[string]int{}         // folder → files below it
	kids := map[string][]string{}     // folder → its subfolders
	entries := map[string]int{}       // folder → its direct children (files and folders)
	seen := map[string]bool{"": true} // folders already listed as a child
	for path := range v.tree {
		child := path
		for dir := parent(path); ; dir = parent(dir) {
			files[dir]++
			if child == path || !seen[child] {
				entries[dir]++
				if child != path {
					seen[child] = true
					kids[dir] = append(kids[dir], child)
				}
			}
			if dir == "" {
				break
			}
			child = dir
		}
	}
	// Folder → worktree → the children of the folder holding its changes.
	touched := map[string]map[model.WorktreeID]map[string]bool{}
	for id, o := range v.overlays {
		for path := range o {
			child := path
			for dir := parent(path); ; dir = parent(dir) {
				byWt := touched[dir]
				if byWt == nil {
					byWt = map[model.WorktreeID]map[string]bool{}
					touched[dir] = byWt
				}
				if byWt[id] == nil {
					byWt[id] = map[string]bool{}
				}
				byWt[id][child] = true
				if dir == "" {
					break
				}
				child = dir
			}
		}
	}
	cost := func(dir string) int {
		c := entries[dir] - 1
		for _, children := range touched[dir] {
			c += len(children) - 1
		}
		return c
	}

	// The current entry count (the root's cost counts the entries it is
	// replaced by, plus one), and the closed folders it shows.
	size := 1
	var h candidates
	var walk func(dir string)
	walk = func(dir string) {
		size += cost(dir)
		for _, k := range kids[dir] {
			if v.open[k] {
				walk(k)
			} else {
				h = append(h, candidate{k, files[k]})
			}
		}
	}
	walk("")
	heap.Init(&h)
	for h.Len() > 0 && len(v.open) < MaxOpen {
		c := heap.Pop(&h).(candidate)
		n := cost(c.dir)
		if size+n > v.budget {
			continue
		}
		v.open[c.dir] = true
		size += n
		for _, k := range kids[c.dir] {
			heap.Push(&h, candidate{k, files[k]})
		}
	}
}

type candidate struct {
	dir   string
	files int
}

// candidates is a max-heap by file count (then path, for determinism).
type candidates []candidate

func (h candidates) Len() int { return len(h) }
func (h candidates) Less(i, j int) bool {
	if h[i].files != h[j].files {
		return h[i].files > h[j].files
	}
	return h[i].dir < h[j].dir
}
func (h candidates) Swap(i, j int) { h[i], h[j] = h[j], h[i] }
func (h *candidates) Push(x any)   { *h = append(*h, x.(candidate)) }
func (h *candidates) Pop() any {
	old := *h
	x := old[len(old)-1]
	*h = old[:len(old)-1]
	return x
}

// PackValue is a file's layout weight, as the client's packValue computes
// it: its size snapped to quarter-octave buckets (at least 1).
func PackValue(size int64) float64 {
	s := math.Max(1, float64(size))
	return math.Pow(2, math.Round(math.Log2(s)*4)/4)
}

func parent(path string) string {
	if i := strings.LastIndexByte(path, '/'); i >= 0 {
		return path[:i]
	}
	return ""
}

func sortedFiles(m map[string]model.File) []model.File {
	out := make([]model.File, 0, len(m))
	for _, path := range slices.Sorted(maps.Keys(m)) {
		out = append(out, m[path])
	}
	return out
}

func sortedEntries(m map[string]model.ChangeEntry) []model.ChangeEntry {
	out := make([]model.ChangeEntry, 0, len(m))
	for _, path := range slices.Sorted(maps.Keys(m)) {
		out = append(out, m[path])
	}
	return out
}

func diffBase(prev, next map[string]model.File) *model.BasePatch {
	bp := &model.BasePatch{Upsert: []model.File{}, Remove: []string{}}
	for path, f := range next {
		if old, ok := prev[path]; !ok || old != f {
			bp.Upsert = append(bp.Upsert, f)
		}
	}
	for path := range prev {
		if _, ok := next[path]; !ok {
			bp.Remove = append(bp.Remove, path)
		}
	}
	if len(bp.Upsert) == 0 && len(bp.Remove) == 0 {
		return nil
	}
	slices.SortFunc(bp.Upsert, func(a, b model.File) int { return cmp.Compare(a.Path, b.Path) })
	slices.Sort(bp.Remove)
	return bp
}

func diffOverlays(prev, next map[model.WorktreeID]map[string]model.ChangeEntry) map[model.WorktreeID]model.OverlayPatch {
	out := map[model.WorktreeID]model.OverlayPatch{}
	ids := map[model.WorktreeID]bool{}
	for id := range prev {
		ids[id] = true
	}
	for id := range next {
		ids[id] = true
	}
	for id := range ids {
		before, after := prev[id], next[id]
		op := model.OverlayPatch{Upsert: []model.ChangeEntry{}, Remove: []string{}}
		for path, e := range after {
			if old, ok := before[path]; !ok || old != e {
				op.Upsert = append(op.Upsert, e)
			}
		}
		for path := range before {
			if _, ok := after[path]; !ok {
				op.Remove = append(op.Remove, path)
			}
		}
		if len(op.Upsert) == 0 && len(op.Remove) == 0 {
			continue
		}
		slices.SortFunc(op.Upsert, func(a, b model.ChangeEntry) int { return cmp.Compare(a.Path, b.Path) })
		slices.Sort(op.Remove)
		out[id] = op
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
