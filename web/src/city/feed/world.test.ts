import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MockCity } from "./mock";
import type { Delta, Snapshot } from "./wire";
import { cityEvent, World } from "./world";

const FIXTURES = resolve(import.meta.dirname, "../../../../docs/city/fixtures");
const fixture = (name: string): Snapshot => JSON.parse(readFileSync(resolve(FIXTURES, name), "utf8")) as Snapshot;
/** The real box, public view: each delta, then the final snapshot. */
const real = (): { deltas: Delta[]; snap: Snapshot } => {
  const lines = readFileSync(resolve(FIXTURES, "real-public.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Delta | Snapshot);
  return { deltas: lines.filter((l): l is Delta => l.type === "delta"), snap: lines.find((l): l is Snapshot => l.type === "snapshot") as Snapshot };
};
const EMPTY: Snapshot = { type: "snapshot", view: "public", seq: 0, ts: 0, machines: [], projects: [], bots: [], workspaces: [], agents: [], totals: { idle: 0, working: 0, waiting: 0, finished: 0, stuck: 0, needsOwner: 0 }, events: [] };

describe("World", () => {
  it("reads the recorded public fixture: one figure per bot and worker, no private text", () => {
    const snap = fixture("snapshot-public.json");
    const w = new World();
    w.reset(snap);
    const city = w.city();
    expect(city.projects).toHaveLength(snap.projects.length);
    const workers = snap.agents.filter((a) => a.role === "worker").length;
    expect(city.agents).toHaveLength(snap.bots.length + workers);
    for (const a of city.agents) {
      expect(a.task).toBeUndefined();
      expect(a.branch).toBeUndefined();
    }
  });

  it("carries task text and branches in the private view", () => {
    const w = new World();
    w.reset(fixture("snapshot-private.json"));
    expect(w.city().agents.some((a) => a.task && a.branch)).toBe(true);
  });

  it("shows agents on an offline machine as offline, not gone", () => {
    const mock = new MockCity({ seed: 3 });
    const snap = mock.snapshot();
    for (const m of snap.machines) m.online = false;
    const w = new World();
    w.reset(snap);
    expect(w.city().agents.every((a) => a.state === "offline")).toBe(true);
  });

  it("applies the mock's deltas and turns its events into city events", () => {
    const mock = new MockCity({ seed: 5 });
    const w = new World(true);
    w.reset(mock.snapshot());
    const kinds = new Set<string>();
    for (let i = 0; i < 200; i++) for (const e of w.apply(mock.step())) kinds.add(cityEvent(e).kind);
    expect(kinds.has("agent.started")).toBe(true);
    expect(kinds.has("commit")).toBe(true);
    expect(w.city().demo).toBe(true);
  });

  it("reads stuck, waits on the owner and on others, leads and activity from the synthetic fixture", () => {
    const snap = fixture("snapshot-public.json");
    const w = new World();
    w.reset(snap);
    const city = w.city();
    const byId = new Map(city.agents.map((a) => [a.id, a]));
    for (const a of snap.agents.filter((x) => x.role === "worker")) {
      const c = byId.get(a.id);
      expect(c?.state).toBe(a.state);
      expect(c?.lead).toBe(a.lead ?? a.bot);
      if (a.state === "stuck") expect(c).toMatchObject({ stuck: true, stuckCode: a.stuck });
      if (a.state === "waiting") expect(c).toMatchObject({ needsOwner: a.needsOwner === true, waitCode: a.waitCode });
      if (a.state === "working") expect(c?.activity).toBe(a.activity);
      if (a.state !== "working") expect(c?.activity).toBeUndefined();
    }
    expect(city.agents.some((a) => a.state === "stuck" && a.stuckCode)).toBe(true);
    expect(city.agents.some((a) => a.state === "working" && a.activity)).toBe(true);
    expect(city.totals).toEqual({ working: snap.totals.working, needsOwner: snap.totals.needsOwner, stuck: snap.totals.stuck, waiting: snap.totals.waiting });
    expect(city.version).toBe(snap.version);
  });

  it("lets a bot's chat waiting on the owner speak for the bot", () => {
    const snap = fixture("snapshot-public.json");
    const w = new World();
    w.reset(snap);
    const city = w.city();
    for (const chat of snap.agents.filter((a) => a.role === "chat" && a.needsOwner && a.bot)) {
      const bot = city.agents.find((a) => a.id === chat.bot);
      expect(bot).toMatchObject({ role: "bot", state: "waiting", needsOwner: true, waitCode: "owner" });
    }
    // A bot only reads stuck or waiting through its own chats, never through a worker.
    for (const b of city.agents.filter((a) => a.role === "bot" && (a.state === "stuck" || a.state === "waiting"))) {
      expect(snap.agents.some((a) => a.role === "chat" && a.bot === b.id && a.state === b.state)).toBe(true);
    }
  });

  it("builds the real box from its deltas alone and matches its final snapshot", () => {
    const { deltas, snap } = real();
    const live = new World();
    live.reset(EMPTY);
    for (const d of deltas) live.apply(d);
    const fromSnap = new World();
    fromSnap.reset(snap);
    const a = live.city();
    const b = fromSnap.city();
    expect(a.agents.map((x) => [x.id, x.state, x.needsOwner, x.waitCode, x.stuckCode, x.activity])).toEqual(b.agents.map((x) => [x.id, x.state, x.needsOwner, x.waitCode, x.stuckCode, x.activity]));
    expect(a.totals).toEqual(b.totals);
    expect(a.version).toBe("fixture");
  });

  it("reads the real box in real proportions: many idle, a few working, several waiting on the owner", () => {
    const { snap } = real();
    const w = new World();
    w.reset(snap);
    const city = w.city();
    expect(city.totals).toEqual({ working: snap.totals.working, needsOwner: snap.totals.needsOwner, stuck: snap.totals.stuck, waiting: snap.totals.waiting });
    expect(city.totals.needsOwner).toBeGreaterThan(0);
    // Most owner waits are bot chats: they show on the bot's own figure.
    const ownerBots = new Set(snap.agents.filter((a) => a.role === "chat" && a.needsOwner && a.bot).map((a) => a.bot));
    expect(city.agents.filter((a) => a.role === "bot" && a.needsOwner).map((a) => a.id).sort()).toEqual([...ownerBots].sort());
    const stuck = city.agents.filter((a) => a.state === "stuck");
    expect(stuck.length).toBe(snap.agents.filter((a) => a.role === "worker" && a.state === "stuck").length);
    for (const a of city.agents) {
      expect(a.task).toBeUndefined();
      expect(a.question).toBeUndefined();
      expect(a.status).toBeUndefined();
    }
  });

  it("follows the serving version through deltas and version events", () => {
    const w = new World();
    w.reset({ ...EMPTY, version: "1.3.0" });
    expect(w.city().version).toBe("1.3.0");
    const d: Delta = { type: "delta", view: "public", seq: 1, ts: 1, upsert: { machines: [], projects: [], bots: [], workspaces: [], agents: [] }, remove: {}, events: [], totals: EMPTY.totals };
    w.apply(d);
    expect(w.city().version).toBe("1.3.0");
    w.apply({ ...d, version: "1.3.1" });
    expect(w.city().version).toBe("1.3.1");
    w.apply({ ...d, events: [{ id: 9, ts: 2, kind: "version", version: "1.4.0" }] });
    expect(w.city().version).toBe("1.4.0");
  });

  it("carries the hand-off and report-back targets on city events", () => {
    const e = cityEvent({ id: 1, ts: 5, kind: "agent.reported", agent: "a-1", bot: "b-1", toBot: "b-2", toAgent: "a-2" });
    expect(e).toMatchObject({ kind: "agent.reported", agentId: "a-1", botId: "b-1", toBotId: "b-2", toAgentId: "a-2" });
    expect(cityEvent({ id: 2, ts: 6, kind: "agent.stuck", agent: "a-1", code: "usage-limit" }).code).toBe("usage-limit");
  });

  it("gives the demo city every new look: stuck, waiting on the owner, waiting on others, reports and hand-offs", () => {
    const mock = new MockCity({ seed: 7 });
    const w = new World(true);
    w.reset(mock.snapshot());
    const first = w.city();
    expect(first.agents.some((a) => a.state === "stuck")).toBe(true);
    expect(first.agents.some((a) => a.needsOwner)).toBe(true);
    expect(first.agents.some((a) => a.state === "waiting" && !a.needsOwner)).toBe(true);
    expect(first.totals.needsOwner).toBeGreaterThan(0);
    const kinds = new Set<string>();
    for (let i = 0; i < 400; i++) for (const e of w.apply(mock.step())) kinds.add(e.kind);
    expect(kinds.has("agent.reported")).toBe(true);
    expect(kinds.has("bot.handoff")).toBe(true);
    expect(kinds.has("agent.stuck")).toBe(true);
  });
});
