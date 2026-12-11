// Mirrors the Go `internal/model` wire types exactly (spec §5).
// Field names and optionality must match the JSON tags in internal/model/types.go.

export type WorktreeId = string;
export type Kind = "added" | "modified" | "deleted" | "renamed";
export type Stage = "uncommitted" | "committed";

export interface ChangeEntry {
  path: string;
  kind: Kind;
  from?: string;
  stage: Stage;
  size: number;
  /** When this change was last touched, unix ms (uncommitted: the file's mtime; committed: the branch commit). Absent or 0: unknown. */
  touched?: number;
  /** Summary mode: this entry stands for a worktree's changes inside a collapsed folder (at `path`); how many it folds together. */
  files?: number;
}

export interface FileEntry {
  path: string;
  size: number;
  /** The base file's last commit time, unix ms. Absent or 0: unknown. */
  touched?: number;
  /**
   * Summary mode: set when this entry stands for a whole collapsed folder
   * the client has not opened yet. `files` is how many base files it holds
   * (`size` and `touched` are then their total and latest), `weight` the sum
   * of their packValues.
   */
  files?: number;
  weight?: number;
}

export interface Worktree {
  id: WorktreeId;
  path: string;
  label: string;
  branch?: string;
  head: string;
  isMain: boolean;
  locked: boolean;
  colorIndex: number;
  /** The repo's key when several repos are served. */
  repo?: string;
}

export interface RepoInfo {
  /** In `Snapshot.repos` only: the repo's path prefix in the combined tree. */
  key?: string;
  name: string;
  base: string;
  baseSha: string;
}

export interface Activity {
  ts: number;
  worktree: WorktreeId;
  kind: Kind | "commit" | "merge";
  path?: string;
  from?: string;
  sha?: string;
  subject?: string;
  files?: number;
}

export interface Snapshot {
  type: "snapshot";
  seq: number;
  repo: RepoInfo;
  worktrees: Worktree[];
  tree: FileEntry[];
  overlays: Record<WorktreeId, ChangeEntry[]>;
  activity: Activity[];
  /** The serving orion's version (absent from older servers). */
  version?: string;
  /** Every repo, when several are served; `repo` then names the project and has no base. */
  repos?: RepoInfo[];
}

export interface Patch {
  type: "patch";
  seq: number;
  worktrees?: Worktree[];
  base?: { sha: string; upsert: FileEntry[]; remove: string[] };
  overlays?: Record<WorktreeId, { upsert: ChangeEntry[]; remove: string[] }>;
  activity?: Activity[];
  /** The full repo list, sent with several repos when a base moves (`base.sha` is then empty). */
  repos?: RepoInfo[];
}

export type ServerMessage = Snapshot | Patch;

/** Client → server: asks for a fresh snapshot (spec §5). */
export interface ResyncRequest {
  type: "resync";
}

/** Client → server, summary mode: replace these collapsed folders with their contents. */
export interface OpenRequest {
  type: "open";
  paths: string[];
}
