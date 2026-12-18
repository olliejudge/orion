// The city feed's wire types, exactly as docs/city/feed.md declares them.

export type State = "idle" | "working" | "waiting" | "finished";

export interface Counts {
  idle: number;
  working: number;
  waiting: number;
  finished: number;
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
  role: "chat" | "worker";
  agentType?: string;
  name: string;
  state: State;
  since?: number;
  lastActivity?: number;
  private?: { title?: string; task?: string; lastSaid?: string; branch?: string };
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
  pr?: number;
  files?: number;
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
  upsert: Entities;
  remove: { machines?: string[]; projects?: string[]; bots?: string[]; workspaces?: string[]; agents?: string[] };
  events: Event[];
  totals: Counts;
}

export interface Session {
  private: boolean;
  loginEnabled: boolean;
  reportEnabled: boolean;
}
