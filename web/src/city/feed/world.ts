// Holds the feed's world (a snapshot plus the deltas since) and derives the
// city's view of it. The only code that knows both formats.

import type { AgentState, CityAgent, CityEvent, CitySnapshot } from "./types";
import type { Agent, Delta, Entities, Event, Snapshot, State } from "./wire";

type Kind = keyof Entities;
const KINDS: Kind[] = ["machines", "projects", "bots", "workspaces", "agents"];

/** How long a working agent may stay silent before the city calls it stuck. */
export const STUCK_MS = 20 * 60_000;

export class World {
  #maps: { [K in Kind]: Map<string, Entities[K][number]> } = {
    machines: new Map(),
    projects: new Map(),
    bots: new Map(),
    workspaces: new Map(),
    agents: new Map(),
  };
  view: "public" | "private" = "public";
  demo = false;
  /** The feed's clock: the last snapshot's or delta's time, so stuck needs no local clock. */
  ts = 0;
  /** The serving Orion's version, when the feed sends one. */
  version: string | undefined;

  constructor(demo = false) {
    this.demo = demo;
  }

  /** Starts over from a snapshot. Returns its events (the recent past). */
  reset(s: Snapshot): Event[] {
    this.view = s.view;
    this.ts = s.ts;
    this.version = s.version;
    for (const k of KINDS) {
      const m = this.#maps[k] as Map<string, { id: string }>;
      m.clear();
      for (const e of s[k] as { id: string }[]) m.set(e.id, e);
    }
    return s.events;
  }

  /** Applies a delta. Returns its new events. */
  apply(d: Delta): Event[] {
    this.ts = Math.max(this.ts, d.ts);
    for (const k of KINDS) {
      const m = this.#maps[k] as Map<string, { id: string }>;
      for (const e of (d.upsert[k] ?? []) as { id: string }[]) m.set(e.id, e);
      for (const id of d.remove[k] ?? []) m.delete(id);
    }
    return d.events;
  }

  city(now = this.ts): CitySnapshot {
    const { machines, projects, bots, workspaces, agents } = this.#maps;
    const online = (id: string): boolean => machines.get(id)?.online ?? false;
    const state = (s: State, machine: string): AgentState => (online(machine) ? s : "offline");
    const host = (id: string): string => machines.get(id)?.name ?? "unknown";
    const out: CityAgent[] = [];
    for (const b of bots.values())
      out.push({ id: b.id, name: b.name, bot: b.id, role: "bot", host: host(b.machine), state: state(b.paused ? "idle" : b.state, b.machine), projectId: b.project ?? null });
    for (const a of agents.values()) {
      if (a.role !== "worker") continue; // a bot's chats are the bot itself
      const ws = workspaces.get(a.workspace);
      out.push({
        id: a.id,
        name: a.name,
        bot: a.bot ?? `type:${a.agentType ?? "agent"}`,
        role: "worker",
        host: host(a.machine),
        state: state(a.state, a.machine),
        since: a.since,
        lastActivity: a.lastActivity,
        stuck: online(a.machine) && a.state === "working" && a.lastActivity !== undefined && now - a.lastActivity > STUCK_MS,
        projectId: a.project ?? ws?.project ?? null,
        workspace: ws?.private?.name,
        task: privateTask(a),
        branch: a.private?.branch ?? ws?.private?.branch,
      });
    }
    out.sort((x, y) => (x.id < y.id ? -1 : 1));
    return {
      projects: [...projects.values()].map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.name,
        state: p.state,
        working: p.agents.working,
        agents: p.agents.idle + p.agents.working + p.agents.waiting + p.agents.finished,
        workspaces: p.workspaces,
        lastActivity: p.lastActivity,
      })),
      agents: out,
      machines: [...machines.values()].map((m) => ({ id: m.id, name: m.name, online: m.online })),
      visibility: this.view,
      demo: this.demo,
    };
  }
}

function privateTask(a: Agent): string | undefined {
  return a.private?.title ?? a.private?.task;
}

export function cityEvent(e: Event): CityEvent {
  return { kind: e.kind, at: e.ts, agentId: e.agent, botId: e.bot, projectId: e.project, pr: e.pr };
}
