// A demo city in the feed's own wire format, so it goes through exactly the
// same code as live data. Used when Orion serves no city feed, by the
// screenshot script, and by tests. Every name here is invented.

import { int, pick, range, rng, type Rng } from "../rand";
import type { Agent, Bot, Counts, Delta, Entities, Event, EventKind, Machine, Project, Snapshot, State, Workspace } from "./wire";

const PROJECTS = [
  "lamplighter", "tidewater", "orrery", "beacon-watch", "kiln-ci", "gasworks-infra", "marginalia-docs", "broadsheet-site",
  "wireline-api", "ledger-billing", "cogwheel-sdk", "chimes-scheduler", "quayside-pipeline", "hothouse-lab", "limelight-app",
  "fathom-data", "tallow-cli",
];
const BOTS = [
  "Wren", "Heron", "Magpie", "Kestrel", "Rook", "Plover", "Linnet", "Curlew", "Siskin", "Dunlin", "Merlin", "Bittern",
  "Godwit", "Shrike", "Tern", "Whimbrel", "Corncrake",
];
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
      this.agents.push({ id: `a-${b.name.toLowerCase()}-chat`, machine: b.machine, workspace: home.id, bot: b.id, role: "chat", name: b.name, state: pickState(r) });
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
        const a: Agent = { id: `a-${b.name.toLowerCase()}-${i}`, machine: b.machine, workspace: ws.id, project: project.id, bot: b.id, role: "worker", agentType: "claude", name: b.name, state: pickState(r) };
        if (this.view === "private") a.private = { title: task, task: `${task}. Keep it small.`, branch: ws.private?.branch };
        this.agents.push(a);
      }
    }
    // Every demo city has one agent waiting on its owner and one gone quiet
    // mid-task (the city calls it stuck), so both looks are always on show.
    const workers = this.agents.filter((a) => a.role === "worker");
    const [stalled, waiting] = workers;
    if (stalled) Object.assign(stalled, { state: "working", since: this.#now - 50 * 60_000, lastActivity: this.#now - 30 * 60_000 });
    if (waiting) Object.assign(waiting, { state: "waiting", since: this.#now - 6 * 60_000 });
    this.#stalled = stalled?.id;
    this.#rollup();
  }

  #stalled: string | undefined;

  snapshot(): Snapshot {
    return { type: "snapshot", view: this.view, seq: this.#seq, ts: this.#now, machines: [...this.machines], projects: [...this.projects], bots: [...this.bots], workspaces: [...this.workspaces], agents: [...this.agents], totals: this.#totals(), events: [] };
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
    } else {
      const next: State = a.state === "working" ? (roll < 0.8 ? "finished" : "waiting") : a.state === "finished" && roll < 0.6 ? "idle" : "working";
      if (next !== a.state) {
        a.state = next;
        a.since = this.#now;
        a.lastActivity = this.#now;
        upsert.agents.push(a);
        if (next === "working") ev("agent.started", a);
        else if (next === "finished") ev("agent.finished", a);
        else if (next === "waiting") ev("agent.waiting", a);
      }
    }
    this.#rollup();
    upsert.projects.push(...this.projects);
    upsert.bots.push(...this.bots);
    upsert.workspaces.push(...this.workspaces.filter((w) => w.id === a.workspace));
    return { type: "delta", view: this.view, seq: this.#seq, ts: this.#now, upsert, remove: {}, events, totals: this.#totals() };
  }

  #rollup(): void {
    const online = (m: string): boolean => this.machines.find((x) => x.id === m)?.online ?? false;
    for (const p of this.projects) {
      const as = this.agents.filter((a) => a.project === p.id);
      p.agents = count(as.map((a) => (online(a.machine) ? a.state : "idle")));
      p.state = busiest(p.agents);
      p.workspaces = this.workspaces.filter((w) => w.project === p.id).length;
      p.lastActivity = this.#now;
    }
    for (const b of this.bots) {
      const as = this.agents.filter((a) => a.bot === b.id);
      b.agents = count(as.map((a) => (online(a.machine) ? a.state : "idle")));
      b.state = busiest(b.agents);
      const busy = as.filter((a) => a.project && a.state === b.state)[0] ?? as.find((a) => a.project);
      b.project = busy?.project;
      b.workspaces = this.workspaces.filter((w) => w.bot === b.id && !w.home).length;
    }
    for (const w of this.workspaces) w.state = this.agents.find((a) => a.workspace === w.id)?.state ?? "idle";
  }

  #totals(): Counts {
    return count(this.agents.map((a) => a.state));
  }
}

function zero(): Counts {
  return { idle: 0, working: 0, waiting: 0, finished: 0 };
}

function count(states: State[]): Counts {
  const c = zero();
  for (const s of states) c[s]++;
  return c;
}

function busiest(c: Counts): State {
  return c.waiting > 0 ? "waiting" : c.working > 0 ? "working" : c.finished > 0 ? "finished" : "idle";
}

function pickState(r: Rng): State {
  const x = range(r, 0, 1);
  return x < 0.5 ? "working" : x < 0.6 ? "waiting" : x < 0.75 ? "finished" : "idle";
}
