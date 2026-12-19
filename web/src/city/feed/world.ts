// Holds the feed's world (a snapshot plus the deltas since) and derives the
// city's view of it. The only code that knows both formats.

import type { AgentState, CityAgent, CityEvent, CitySnapshot, CityTotals } from "./types";
import type { Agent, Bot, Counts, Delta, Entities, Event, Snapshot, State } from "./wire";

type Kind = keyof Entities;
const KINDS: Kind[] = ["machines", "projects", "bots", "workspaces", "agents"];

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
  /** The feed's clock: the last snapshot's or delta's time. */
  ts = 0;
  /** The serving Orion's version, when the feed sends one: from a snapshot, a delta or a `version` event. */
  version: string | undefined;
  totals: Counts = { idle: 0, working: 0, waiting: 0, finished: 0, stuck: 0, needsOwner: 0 };

  constructor(demo = false) {
    this.demo = demo;
  }

  /** Starts over from a snapshot. Returns its events (the recent past). */
  reset(s: Snapshot): Event[] {
    this.view = s.view;
    this.ts = s.ts;
    this.version = s.version;
    this.totals = s.totals;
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
    if (d.version) this.version = d.version;
    if (d.totals) this.totals = d.totals;
    for (const e of d.events) if (e.kind === "version" && e.version) this.version = e.version;
    for (const k of KINDS) {
      const m = this.#maps[k] as Map<string, { id: string }>;
      for (const e of (d.upsert[k] ?? []) as { id: string }[]) m.set(e.id, e);
      for (const id of d.remove[k] ?? []) m.delete(id);
    }
    return d.events;
  }

  city(): CitySnapshot {
    const { machines, projects, bots, workspaces, agents } = this.#maps;
    const online = (id: string): boolean => machines.get(id)?.online ?? false;
    const host = (id: string): string => machines.get(id)?.name ?? "unknown";
    const chats = new Map<string, Agent[]>();
    for (const a of agents.values()) {
      if (a.role !== "chat" || !a.bot) continue;
      let list = chats.get(a.bot);
      if (!list) chats.set(a.bot, (list = []));
      list.push(a);
    }
    const out: CityAgent[] = [];
    for (const b of bots.values()) {
      const own = botSelf(b, chats.get(b.id) ?? []);
      out.push({
        id: b.id,
        name: b.name,
        bot: b.id,
        lead: b.id,
        role: "bot",
        host: host(b.machine),
        projectId: b.project ?? null,
        lastActivity: b.lastActivity,
        ...agentState(own, online(b.machine)),
        task: own.agent ? privateTask(own.agent) : undefined,
      });
    }
    for (const a of agents.values()) {
      if (a.role !== "worker") continue; // a bot's chats are the bot itself
      const ws = workspaces.get(a.workspace);
      out.push({
        id: a.id,
        name: a.name,
        bot: a.bot ?? `type:${a.agentType ?? "agent"}`,
        lead: a.lead ?? a.bot,
        role: "worker",
        host: host(a.machine),
        since: a.since,
        lastActivity: a.lastActivity,
        ...agentState({ state: a.state, agent: a }, online(a.machine)),
        projectId: a.project ?? ws?.project ?? null,
        workspace: ws?.private?.name,
        task: privateTask(a),
        branch: a.private?.branch ?? ws?.private?.branch,
      });
    }
    out.sort((x, y) => (x.id < y.id ? -1 : 1));
    const t = this.totals;
    const totals: CityTotals = { working: t.working, needsOwner: t.needsOwner ?? 0, stuck: t.stuck ?? 0, waiting: t.waiting };
    return {
      projects: [...projects.values()].map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.name,
        state: p.state,
        working: p.agents.working,
        agents: p.agents.idle + p.agents.working + p.agents.waiting + p.agents.finished + (p.agents.stuck ?? 0),
        workspaces: p.workspaces,
        lastActivity: p.lastActivity,
      })),
      agents: out,
      machines: [...machines.values()].map((m) => ({ id: m.id, name: m.name, online: m.online })),
      totals,
      visibility: this.view,
      demo: this.demo,
      version: this.version,
    };
  }
}

/**
 * What a bot's own figure shows. Its chats are the bot, so a chat that waits,
 * is stuck or works speaks for it (a chat waiting on the owner first). Else it
 * follows its workers, but only as far as working: a worker's wait or stuck
 * shows on the worker's own figure, not twice.
 */
function botSelf(b: Bot, chats: Agent[]): { state: State; agent?: Agent } {
  const owner = chats.find((c) => c.state === "waiting" && c.needsOwner);
  if (owner) return { state: "waiting", agent: owner };
  for (const s of ["waiting", "stuck", "working"] as State[]) {
    const c = chats.find((x) => x.state === s);
    if (c) return { state: s, agent: c };
  }
  if (b.paused) return { state: "idle" };
  if (b.agents.working > 0) return { state: "working" };
  const s: State = b.agents.finished > 0 ? "finished" : "idle";
  return { state: s, agent: chats.find((c) => c.state === s) };
}

/** The state fields of a figure, from the agent that speaks for it; everything reads offline on an offline machine. */
function agentState(own: { state: State; agent?: Agent }, online: boolean): Pick<CityAgent, "state" | "stuck" | "stuckCode" | "needsOwner" | "waitCode" | "activity" | "status" | "question"> {
  const a = own.agent;
  const priv = { status: a?.private?.status, question: a?.private?.question };
  if (!online) return { state: "offline" as AgentState, ...priv };
  const s = own.state;
  return {
    state: s,
    stuck: s === "stuck",
    stuckCode: s === "stuck" ? a?.stuck : undefined,
    needsOwner: s === "waiting" && a?.needsOwner === true,
    waitCode: s === "waiting" ? (a?.waitCode ?? (a?.needsOwner ? "owner" : undefined)) : undefined,
    activity: s === "working" ? a?.activity : undefined,
    ...priv,
  };
}

function privateTask(a: Agent): string | undefined {
  return a.private?.title ?? a.private?.task;
}

export function cityEvent(e: Event): CityEvent {
  return { kind: e.kind, at: e.ts, agentId: e.agent, botId: e.bot, projectId: e.project, toBotId: e.toBot, toAgentId: e.toAgent, code: e.code, pr: e.pr, version: e.version };
}
