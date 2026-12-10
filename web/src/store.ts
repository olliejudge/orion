import type { Activity, ChangeEntry, FileEntry, Patch, RepoInfo, ServerMessage, Snapshot, Worktree, WorktreeId } from "./protocol";

export const ACTIVITY_LIMIT = 200;

export interface RepoState {
  repo: RepoInfo;
  seq: number;
  worktrees: Map<WorktreeId, Worktree>;
  tree: Map<string, number>;
  /**
   * Summary mode: the tree entries that stand for collapsed folders (a
   * subset of `tree`'s keys, whose size is then the folder's total), with
   * how many files each holds and their total layout weight.
   */
  stubs: Map<string, Stub>;
  /** Base files' last commit times (unix ms), for the paths whose time is known. */
  touched: Map<string, number>;
  overlays: Map<WorktreeId, Map<string, ChangeEntry>>;
  activity: Activity[]; // newest LAST, ≤200
  /** The serving orion's version, from the last snapshot. */
  version?: string;
  /** Every repo, when several are served (see `Snapshot.repos`). */
  repos?: RepoInfo[];
}

/** A collapsed folder the server summarized (see RepoState.stubs). */
export interface Stub {
  files: number;
  weight: number;
}

const NO_STUBS: Map<string, Stub> = new Map();

function stubOf(f: FileEntry): Stub | null {
  return f.files ? { files: f.files, weight: Math.max(1, f.weight ?? f.files) } : null;
}

export interface Change {
  kind: "snapshot" | "patch";
  patch?: Patch;
  merged: string[]; // paths that left all overlays and are now in base
}

type Listener = (s: RepoState, c: Change) => void;

/**
 * Holds the client's copy of the repo state. Every successful apply builds a
 * NEW RepoState object (copy-on-write for the maps a patch touches), so
 * consumers can compare by identity and a rejected patch leaves state intact.
 */
export class RepoStore {
  #state: RepoState | null = null;
  #listeners = new Set<Listener>();

  get state(): RepoState | null {
    return this.#state;
  }

  apply(msg: ServerMessage): { ok: true } | { ok: false; needsResync: true } {
    if (msg.type === "snapshot") {
      this.#state = fromSnapshot(msg);
      this.#emit({ kind: "snapshot", merged: [] });
      return { ok: true };
    }
    const prev = this.#state;
    if (prev === null || msg.seq !== prev.seq + 1) {
      return { ok: false, needsResync: true };
    }
    const { state, merged } = applyPatch(prev, msg);
    this.#state = state;
    this.#emit({ kind: "patch", patch: msg, merged });
    return { ok: true };
  }

  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => {
      this.#listeners.delete(fn);
    };
  }

  #emit(c: Change): void {
    const s = this.#state;
    if (s === null) return;
    for (const fn of this.#listeners) fn(s, c);
  }
}

function fromSnapshot(s: Snapshot): RepoState {
  const overlays = new Map<WorktreeId, Map<string, ChangeEntry>>();
  for (const [id, entries] of Object.entries(s.overlays ?? {})) {
    if (!entries || entries.length === 0) continue;
    overlays.set(id, new Map(entries.map((e) => [e.path, e])));
  }
  return {
    repo: { ...s.repo },
    seq: s.seq,
    worktrees: new Map((s.worktrees ?? []).map((w) => [w.id, w])),
    tree: new Map((s.tree ?? []).map((f) => [f.path, f.size])),
    stubs: stubsOf(s.tree ?? []),
    touched: new Map((s.tree ?? []).flatMap((f): [string, number][] => (f.touched ? [[f.path, f.touched]] : []))),
    overlays,
    activity: (s.activity ?? []).slice(-ACTIVITY_LIMIT),
    ...(s.version ? { version: s.version } : {}),
    ...(s.repos ? { repos: s.repos.map((r) => ({ ...r })) } : {}),
  };
}

function stubsOf(tree: FileEntry[]): Map<string, Stub> {
  let out: Map<string, Stub> | null = null;
  for (const f of tree) {
    const stub = stubOf(f);
    if (stub) (out ??= new Map()).set(f.path, stub);
  }
  return out ?? NO_STUBS;
}

function applyPatch(prev: RepoState, p: Patch): { state: RepoState; merged: string[] } {
  const next: RepoState = { ...prev, seq: p.seq };

  if (p.worktrees) {
    next.worktrees = new Map(p.worktrees.map((w) => [w.id, w]));
  }

  const baseTouched = new Set<string>();
  if (p.base) {
    const tree = new Map(prev.tree);
    const touched = new Map(prev.touched);
    let stubs: Map<string, Stub> | null = null; // copied on the first change
    const stubsW = (): Map<string, Stub> => (stubs ??= new Map(prev.stubs));
    for (const f of p.base.upsert ?? []) {
      tree.set(f.path, f.size);
      if (f.touched) touched.set(f.path, f.touched);
      else touched.delete(f.path);
      const stub = stubOf(f);
      if (stub) stubsW().set(f.path, stub);
      else if (prev.stubs.has(f.path)) stubsW().delete(f.path);
      // Swapping a collapsed folder for its contents (or a folder's summary
      // for a new one) changes no file in base, so it is no merge signal.
      if (!stub && !prev.stubs.has(f.path)) baseTouched.add(f.path);
    }
    for (const path of p.base.remove ?? []) {
      tree.delete(path);
      touched.delete(path);
      if (prev.stubs.has(path)) stubsW().delete(path);
      else baseTouched.add(path);
    }
    next.tree = tree;
    next.touched = touched;
    if (stubs) next.stubs = stubs;
    if (!p.repos) next.repo = { ...prev.repo, baseSha: p.base.sha };
  }
  if (p.repos) next.repos = p.repos.map((r) => ({ ...r }));

  // Entries removed by this patch, remembered with their previous stage.
  // Only worktrees still present after the patch contribute: the server
  // removes every path of a vanished worktree in the same patch that drops
  // it from `worktrees`, and those removals are not merges.
  const removed: ChangeEntry[] = [];
  if (p.overlays || p.worktrees) {
    const overlays = new Map(prev.overlays);
    for (const [id, op] of Object.entries(p.overlays ?? {})) {
      const m = new Map(overlays.get(id) ?? []);
      const alive = next.worktrees.has(id);
      for (const path of op.remove ?? []) {
        const old = m.get(path);
        if (old && alive) removed.push(old);
        m.delete(path);
      }
      for (const e of op.upsert ?? []) m.set(e.path, e);
      if (m.size === 0) overlays.delete(id);
      else overlays.set(id, m);
    }
    // Defensive: a worktree that left the list takes any remaining overlay
    // with it. These removals are NOT merge candidates either.
    for (const id of [...overlays.keys()]) {
      if (!next.worktrees.has(id)) overlays.delete(id);
    }
    next.overlays = overlays;
  }

  if (p.activity && p.activity.length > 0) {
    next.activity = prev.activity.concat(p.activity).slice(-ACTIVITY_LIMIT);
  }

  return { state: next, merged: mergedPaths(next, removed, p.base !== undefined, baseTouched) };
}

// A removed overlay entry counts as "merged into base" when no overlay still
// touches the path, base has the path after the patch, and either the entry
// was already committed on its branch and this same patch moved base, or
// this same patch changed the base entry itself. Requiring base to move stops
// a reverted uncommitted edit, or a committed one dropped by a branch reset,
// from shimmering.
function mergedPaths(s: RepoState, removed: ChangeEntry[], baseMoved: boolean, baseTouched: Set<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of removed) {
    if (seen.has(e.path)) continue;
    seen.add(e.path);
    if (!s.tree.has(e.path)) continue;
    if (!baseTouched.has(e.path) && !(e.stage === "committed" && baseMoved)) continue;
    let stillTouched = false;
    for (const m of s.overlays.values()) {
      if (m.has(e.path)) {
        stillTouched = true;
        break;
      }
    }
    if (!stillTouched) out.push(e.path);
  }
  return out;
}
