// The city feed's wire types, exactly as docs/city/feed.md declares them.

export type State = "idle" | "working" | "waiting" | "finished" | "stuck";

/** Why an agent is stuck. */
export type StuckCode = "failed" | "stopped" | "usage-limit" | "error";
/** What a waiting agent waits on: "owner" is the owner (with needsOwner). */
export type WaitCode = "owner" | "ci" | "review" | "bot" | "deploy" | "paused" | "other";
/** What a working agent is doing. */
export type Activity = "reading" | "editing" | "running" | "testing" | "reviewing" | "talking" | "thinking";

/** Every agent is in exactly one state; needsOwner is the part of waiting that waits on the owner. */
export interface Counts {
  idle: number;
  working: number;
  waiting: number;
  finished: number;
  stuck: number;
  needsOwner: number;
}

export interface Machine {
  id: string;
  name: string;
  platform?: string;
  online: boolean;
  lastSeen?: number;
}

export interface Project {
  id: string;
  name: string;
  sources: ("git" | "orca")[];
  state: State;
  workspaces: number;
  agents: Counts;
  lastActivity?: number;
}

export interface Bot {
  id: string;
  name: string;
  machine: string;
  agentType?: string;
  paused: boolean;
  state: State;
  project?: string;
  workspaces: number;
  agents: Counts;
  lastActivity?: number;
}

export interface Workspace {
  id: string;
  machine: string;
  project?: string;
  bot?: string;
  home: boolean;
  state: State;
  agents: number;
  pr?: { number: number; state: "open" | "merged" | "closed" };
  createdAt?: number;
  lastActivity?: number;
  private?: { name?: string; branch?: string; prTitle?: string; prUrl?: string };
}

export interface Agent {
  id: string;
  machine: string;
  workspace: string;
  project?: string;
  bot?: string;
  parent?: string;
  /** A worker's lead: the Bot id that dispatched it. */
  lead?: string;
  role: "chat" | "worker";
  agentType?: string;
  name: string;
  state: State;
  stuck?: StuckCode;
  needsOwner?: boolean;
  waitCode?: WaitCode;
  activity?: Activity;
  since?: number;
  lastActivity?: number;
  private?: { title?: string; task?: string; lastSaid?: string; branch?: string; status?: string; question?: string };
}

export type EventKind =
  | "machine.online"
  | "machine.offline"
  | "project.added"
  | "project.removed"
  | "bot.added"
  | "bot.removed"
  | "workspace.opened"
  | "workspace.closed"
  | "agent.started"
  | "agent.waiting"
  | "agent.finished"
  | "agent.closed"
  | "agent.stuck"
  | "agent.reported"
  | "bot.handoff"
  | "version"
  | "pr.opened"
  | "pr.merged"
  | "pr.closed"
  | "commit"
  | "merge";

export interface Event {
  id: number;
  ts: number;
  kind: EventKind;
  machine?: string;
  project?: string;
  bot?: string;
  workspace?: string;
  agent?: string;
  /** agent.reported: the lead's Bot id; bot.handoff: the Bot it went to. */
  toBot?: string;
  /** agent.reported: the lead's Agent id, when known. */
  toAgent?: string;
  /** agent.stuck: a StuckCode; agent.waiting: a WaitCode. */
  code?: string;
  pr?: number;
  files?: number;
  version?: string;
  private?: { text?: string; branch?: string; sha?: string; url?: string };
}

export interface Entities {
  machines: Machine[];
  projects: Project[];
  bots: Bot[];
  workspaces: Workspace[];
  agents: Agent[];
}

export interface Snapshot extends Entities {
  type: "snapshot";
  view: "public" | "private";
  seq: number;
  ts: number;
  version?: string;
  totals: Counts;
  events: Event[];
}

export interface Delta {
  type: "delta";
  view: "public" | "private";
  seq: number;
  ts: number;
  version?: string;
  upsert: Entities;
  remove: { machines?: string[]; projects?: string[]; bots?: string[]; workspaces?: string[]; agents?: string[] };
  events: Event[];
  totals: Counts;
}

export interface Session {
  private: boolean;
  loginEnabled: boolean;
  reportEnabled: boolean;
  /** This browser carries Orion's token, so the star map at /stars opens (a city login does not open it). */
  starMap?: boolean;
}
