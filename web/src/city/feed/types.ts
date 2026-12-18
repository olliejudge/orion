// The city's own view of the world: what the scene reads. feed/world.ts
// derives it from the wire format (feed/wire.ts), live or mocked.

import type { EventKind } from "./wire";

/** "offline": its machine is offline (the feed says idle; the city dims it). */
export type AgentState = "idle" | "working" | "waiting" | "finished" | "offline";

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
  /** When it entered its state, and when it last did anything (ms since epoch). */
  since?: number;
  lastActivity?: number;
  /**
   * Working, but silent for longer than STUCK_MS: the feed has no "stuck"
   * state, so the city derives one and marks it red.
   */
  stuck?: boolean;
  /** Private view only. */
  task?: string;
  branch?: string;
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
  pr?: number;
}

export interface CitySnapshot {
  projects: CityProject[];
  agents: CityAgent[];
  machines: CityMachine[];
  visibility: "public" | "private";
  /** True when this is the built-in demo city, not live data. */
  demo: boolean;
}

/** A source of city state: a snapshot now, then changes. */
export interface CityFeed {
  /** Calls `onSnapshot` with the full state whenever it changes, `onEvent` per event. Returns a stop function. */
  subscribe(onSnapshot: (s: CitySnapshot) => void, onEvent: (e: CityEvent) => void): () => void;
}
