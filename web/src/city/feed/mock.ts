// A demo city in the feed's own wire format, so it goes through exactly the
// same code as live data. Used when Orion serves no city feed, by the
// screenshot script, and by tests. Every name here is invented.

import { hash, int, pick, range, rng, unit, type Rng } from "../rand";
import type { Activity, Agent, Bot, Counts, Delta, Entities, Event, EventKind, Machine, Project, Snapshot, State, StuckCode, WaitCode, Workspace } from "./wire";

const PROJECTS = [
  "lamplighter", "tidewater", "orrery", "beacon-watch", "kiln-ci", "gasworks-infra", "marginalia-docs", "broadsheet-site",
  "wireline-api", "ledger-billing", "cogwheel-sdk", "chimes-scheduler", "quayside-pipeline", "hothouse-lab", "limelight-app",
  "fathom-data", "tallow-cli",
];
const BOTS = [
  "Wren", "Heron", "Magpie", "Kestrel", "Rook", "Plover", "Linnet", "Curlew", "Siskin", "Dunlin", "Merlin", "Bittern",
  "Godwit", "Shrike", "Tern", "Whimbrel", "Corncrake",
];
const ACTIVITIES: Activity[] = ["reading", "editing", "running", "testing", "reviewing", "talking", "thinking"];
const WAITS: WaitCode[] = ["ci", "review", "bot", "deploy"];
const STUCKS: StuckCode[] = ["failed", "stopped", "usage-limit", "error"];
/** The demo's version: the demo never reloads itself. */
export const DEMO_VERSION = "demo";
const TASKS = ["Tidy the release notes", "Fix a flaky test", "Speed up the first load", "Add a settings page", "Chase a memory leak", "Survey the clock tower", "Re-letter the shop signs"];

export interface MockOptions {
  seed?: number;
  view?: "public" | "private";
  /** Base time for every timestamp, so a still city renders the same every time. */
  now?: number;
}

export class MockCity {
  readonly machines: Machine[];
  readonly projects: Project[];
  readonly bots: Bot[];
  readonly workspaces: Workspace[];
  readonly agents: Agent[];
  readonly view: "public" | "private";
  #r: Rng;
  #seq = 1;
  #eventId = 1;
  #now: number;

  constructor(opts: MockOptions = {}) {
    const r = rng(opts.seed ?? 7);
    this.#r = r;
    this.view = opts.view ?? "public";
    this.#now = opts.now ?? 1_800_000_000_000;
    this.machines = [
      { id: "m-harbour", name: "harbour", platform: "linux", online: true, lastSeen: this.#now },
      { id: "m-attic", name: "attic", platform: "darwin", online: r() < 0.7, lastSeen: this.#now },
    ];
    this.projects = PROJECTS.map((name) => ({ id: `p-${name}`, name, sources: ["git", "orca"], state: "idle", workspaces: 0, agents: zero() }));
    this.bots = BOTS.map((name, i) => ({
      id: `b-${name.toLowerCase()}`,
      name,
      machine: i % 3 === 2 ? "m-attic" : "m-harbour",
      agentType: "claude",
      paused: false,
      state: "idle",
      workspaces: 0,
      agents: zero(),
    }));
    this.workspaces = [];
    this.agents = [];
    for (const b of this.bots) {
      const home: Workspace = { id: `w-${b.name.toLowerCase()}-home`, machine: b.machine, bot: b.id, home: true, state: "idle", agents: 1 };
      this.workspaces.push(home);
      const chat: Agent = { id: `a-${b.name.toLowerCase()}-chat`, machine: b.machine, workspace: home.id, bot: b.id, role: "chat", name: b.name, state: "idle" };
      setState(chat, pickState(r), 0);
      if (this.view === "private") chat.private = { title: `${b.name} home chat` };
      this.agents.push(chat);
      const n = int(r, 3, 8);
      for (let i = 0; i < n; i++) {
        const project = pick(r, this.projects);
        const task = pick(r, TASKS);
        const ws: Workspace = {
          id: `w-${b.name.toLowerCase()}-${i}`,
          machine: b.machine,
          project: project.id,
          bot: b.id,
          home: false,
          state: "idle",
          agents: 1,
          ...(r() < 0.3 ? { pr: { number: int(r, 20, 400), state: "open" as const } } : {}),
        };
        if (this.view === "private") ws.private = { name: `${task} (${i})`, branch: `demo/${b.name.toLowerCase()}-${i}` };
        this.workspaces.push(ws);
        const a: Agent = { id: `a-${b.name.toLowerCase()}-${i}`, machine: b.machine, workspace: ws.id, project: project.id, bot: b.id, lead: b.id, role: "worker", agentType: "claude", name: b.name, state: "idle" };
        setState(a, pickState(r), 0);
        if (this.view === "private") a.private = { title: task, task: `${task}. Keep it small.`, branch: ws.private?.branch };
        this.agents.push(a);
      }
    }
    // Every demo city has a worker waiting on its owner, one waiting on CI and
    // one stuck, so each look is always on show.
    const workers = this.agents.filter((a) => a.role === "worker");
    const [stalled, waiting, ci] = workers;
    if (stalled) setState(stalled, "stuck", this.#now - 30 * 60_000, "stopped");
    if (waiting) setState(waiting, "waiting", this.#now - 6 * 60_000, "owner");
    if (ci) setState(ci, "waiting", this.#now - 3 * 60_000, "ci");
    if (this.view === "private") {
      if (waiting?.private) waiting.private.question = "Ship the small fix now, or wait for the bigger one?";
      if (ci?.private) ci.private.question = "Waiting for the checks to go green";
    }
    this.#stalled = stalled?.id;
    this.#rollup();
  }

  #stalled: string | undefined;

  snapshot(): Snapshot {
    return { type: "snapshot", view: this.view, seq: this.#seq, ts: this.#now, version: DEMO_VERSION, machines: [...this.machines], projects: [...this.projects], bots: [...this.bots], workspaces: [...this.workspaces], agents: [...this.agents], totals: this.#totals(), events: [] };
  }

  /** One change, as the feed would send it. `dtMs` advances the mock's clock. */
  step(dtMs = 2000): Delta {
    const r = this.#r;
    this.#now += dtMs;
    this.#seq++;
    const events: Event[] = [];
    const ev = (kind: EventKind, a?: Agent, extra: Partial<Event> = {}): void => {
      events.push({ id: this.#eventId++, ts: this.#now, kind, machine: a?.machine, project: a?.project, bot: a?.bot, workspace: a?.workspace, agent: a?.id, ...extra });
    };
    const upsert: Entities = { machines: [], projects: [], bots: [], workspaces: [], agents: [] };
    const attic = this.machines[1];
    if (attic && r() < 0.03) {
      attic.online = !attic.online;
      upsert.machines.push(attic);
      events.push({ id: this.#eventId++, ts: this.#now, kind: attic.online ? "machine.online" : "machine.offline", machine: attic.id });
    }
    const workers = this.agents.filter((a) => a.role === "worker" && a.id !== this.#stalled);
    const a = pick(r, workers);
    const roll = r();
    if (a.state === "working" && roll < 0.5) {
      const k: EventKind = roll < 0.3 ? "commit" : roll < 0.4 ? "pr.opened" : roll < 0.46 ? "pr.merged" : "merge";
      ev(k, a, k.startsWith("pr") ? { pr: int(r, 20, 400) } : { files: int(r, 1, 12) });
    } else if (roll > 0.97) {
      // A bot hands work to another bot.
      const from = pick(r, this.bots);
      const to = pick(r, this.bots.filter((b) => b.id !== from.id));
      if (to) events.push({ id: this.#eventId++, ts: this.#now, kind: "bot.handoff", machine: from.machine, bot: from.id, toBot: to.id });
    } else {
      const next: State =
        a.state === "working" ? (roll < 0.7 ? "finished" : roll < 0.8 ? "stuck" : "waiting") : a.state === "finished" && roll < 0.6 ? "idle" : "working";
      if (next !== a.state) {
        setState(a, next, this.#now, next === "waiting" ? (roll < 0.9 ? "owner" : pick(r, WAITS)) : next === "stuck" ? pick(r, STUCKS) : undefined);
        if (next === "waiting" && a.needsOwner && this.view === "private" && a.private) a.private.question = "Which of the two designs?";
        upsert.agents.push(a);
        if (next === "working") ev("agent.started", a);
        else if (next === "finished") {
          ev("agent.finished", a);
          // A worker reports back to its lead when it is done.
          const lead = this.agents.find((x) => x.role === "chat" && x.bot === a.lead);
          ev("agent.reported", a, { toBot: a.lead, toAgent: lead?.id });
        } else if (next === "waiting") ev("agent.waiting", a, { code: a.waitCode });
        else if (next === "stuck") ev("agent.stuck", a, { code: a.stuck });
      } else if (next === "working") {
        a.activity = pick(r, ACTIVITIES);
        upsert.agents.push(a);
      }
    }
    this.#rollup();
    upsert.projects.push(...this.projects);
    upsert.bots.push(...this.bots);
    upsert.workspaces.push(...this.workspaces.filter((w) => w.id === a.workspace));
    return { type: "delta", view: this.view, seq: this.#seq, ts: this.#now, version: DEMO_VERSION, upsert, remove: {}, events, totals: this.#totals() };
  }

  #rollup(): void {
    const online = (m: string): boolean => this.machines.find((x) => x.id === m)?.online ?? false;
    for (const p of this.projects) {
      const as = this.agents.filter((a) => a.project === p.id);
      p.agents = count(as.map((a) => (online(a.machine) ? a : { state: "idle" as State })));
      p.state = busiest(p.agents);
      p.workspaces = this.workspaces.filter((w) => w.project === p.id).length;
      p.lastActivity = this.#now;
    }
    for (const b of this.bots) {
      const as = this.agents.filter((a) => a.bot === b.id);
      b.agents = count(as.map((a) => (online(a.machine) ? a : { state: "idle" as State })));
      b.state = busiest(b.agents);
      const busy = as.filter((a) => a.project && a.state === b.state)[0] ?? as.find((a) => a.project);
      b.project = busy?.project;
      b.workspaces = this.workspaces.filter((w) => w.bot === b.id && !w.home).length;
    }
    for (const w of this.workspaces) w.state = this.agents.find((a) => a.workspace === w.id)?.state ?? "idle";
  }

  #totals(): Counts {
    const online = (m: string): boolean => this.machines.find((x) => x.id === m)?.online ?? false;
    return count(this.agents.map((a) => (online(a.machine) ? a : { state: "idle" as State })));
  }
}

function zero(): Counts {
  return { idle: 0, working: 0, waiting: 0, finished: 0, stuck: 0, needsOwner: 0 };
}

function count(agents: { state: State; needsOwner?: boolean }[]): Counts {
  const c = zero();
  for (const a of agents) {
    c[a.state]++;
    if (a.state === "waiting" && a.needsOwner) c.needsOwner++;
  }
  return c;
}

function busiest(c: Counts): State {
  return c.waiting > 0 ? "waiting" : c.stuck > 0 ? "stuck" : c.working > 0 ? "working" : c.finished > 0 ? "finished" : "idle";
}

function pickState(r: Rng): State {
  const x = range(r, 0, 1);
  return x < 0.5 ? "working" : x < 0.6 ? "waiting" : x < 0.75 ? "finished" : "idle";
}

/** Puts an agent in a state with the codes that go with it; the rest are cleared, as the feed does. */
function setState(a: Agent, s: State, since: number, code?: WaitCode | StuckCode): void {
  a.state = s;
  if (since) {
    a.since = since;
    a.lastActivity = since;
  }
  delete a.stuck;
  delete a.needsOwner;
  delete a.waitCode;
  delete a.activity;
  if (s === "working") a.activity = ACTIVITIES[hash(`${a.id}/${since}`) % ACTIVITIES.length];
  if (s === "stuck") a.stuck = (code as StuckCode | undefined) ?? "error";
  if (s === "waiting") {
    // Without a code, a third of the demo's waits are on the owner.
    const w = (code as WaitCode | undefined) ?? (unit(`${a.id}/wait`) < 0.35 ? "owner" : (WAITS[hash(a.id) % WAITS.length] as WaitCode));
    a.waitCode = w;
    if (w === "owner") a.needsOwner = true;
  }
}
