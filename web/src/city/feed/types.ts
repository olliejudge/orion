// The city's own view of the world: what the scene reads. feed/world.ts
// derives it from the wire format (feed/wire.ts), live or mocked.

import type { Activity, EventKind, StuckCode, WaitCode } from "./wire";

export type { Activity, StuckCode, WaitCode };

/** "offline": its machine is offline (the feed says idle; the city dims it). */
export type AgentState = "idle" | "working" | "waiting" | "finished" | "stuck" | "offline";

export interface CityProject {
  id: string;
  name: string;
  /** What picks the landmark: the feed has no project type, so the name stands in. */
  kind: string;
  state: AgentState;
  /** Agents working on it now. */
  working: number;
  /** All agents in it. */
  agents: number;
  workspaces: number;
  lastActivity?: number;
}

export interface CityAgent {
  id: string;
  name: string;
  /** The bot whose lantern colour it carries: a bot's own id for a bot. */
  bot: string;
  /** "bot": the coordinator itself; "worker": an agent in one of its workspaces. */
  role: "bot" | "worker";
  host: string;
  state: AgentState;
  projectId: string | null;
  workspace?: string;
  /** A worker's lead bot (the one it reports back to); a bot's own id for a bot. */
  lead?: string;
  /** When it entered its state, and when it last did anything (ms since epoch). */
  since?: number;
  lastActivity?: number;
  /** Same as `state === "stuck"`: kept as a flag because the look reads it. */
  stuck?: boolean;
  /** Why it is stuck, when it is. */
  stuckCode?: StuckCode;
  /** Waiting on the owner (amber): it stops and waves until answered. */
  needsOwner?: boolean;
  /** What it waits on, when waiting. */
  waitCode?: WaitCode;
  /** What it is doing, when working. */
  activity?: Activity;
  /** Private view only. */
  task?: string;
  branch?: string;
  /** Private view only: its progress note, and its question or wait note. */
  status?: string;
  question?: string;
}

export interface CityMachine {
  id: string;
  name: string;
  online: boolean;
}

export interface CityEvent {
  kind: EventKind;
  at: number;
  agentId?: string;
  botId?: string;
  projectId?: string;
  /** agent.reported: the lead bot; bot.handoff: the receiving bot. */
  toBotId?: string;
  toAgentId?: string;
  /** agent.stuck: the stuck code; agent.waiting: the wait code. */
  code?: string;
  pr?: number;
  version?: string;
}

/** The header's counts, from the feed's totals: every agent, chats included. */
export interface CityTotals {
  working: number;
  /** Waiting on the owner. */
  needsOwner: number;
  stuck: number;
  waiting: number;
}

export interface CitySnapshot {
  projects: CityProject[];
  agents: CityAgent[];
  machines: CityMachine[];
  totals: CityTotals;
  visibility: "public" | "private";
  /** True when this is the built-in demo city, not live data. */
  demo: boolean;
  /** The serving Orion's version, when the feed names one: a change means a redeploy. */
  version?: string;
}

/** A source of city state: a snapshot now, then changes. */
export interface CityFeed {
  /** Calls `onSnapshot` with the full state whenever it changes, `onEvent` per event. Returns a stop function. */
  subscribe(onSnapshot: (s: CitySnapshot) => void, onEvent: (e: CityEvent) => void): () => void;
}
