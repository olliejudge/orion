import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { boxDist, type Box } from "../plan/geom";
import { BRIDGE, inRiver, planCity, riverZ } from "../plan/layout";
import { houseBox } from "../plan/neighbourhood";
import { buildLayout } from "../plan/streets";
import type { CityAgent, CitySnapshot } from "../feed/types";
import { Crowd, MAX_COURIERS } from "./crowd";
import { displayOf, statusLine, TONES } from "./display";

describe("Crowd", () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));

  it("places one figure per agent, working ones at their landmark", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    expect(crowd.figures.size).toBe(snap.agents.length);
    for (const a of snap.agents.filter((x) => x.state === "working")) {
      const f = crowd.figures.get(a.id);
      const hood = layout.hoods.find((h) => h.plot.project.id === a.projectId);
      expect(f && hood && Math.hypot(f.x - hood.plot.x, f.z - hood.plot.z)).toBeLessThan((hood?.plot.radius ?? 0) + 25);
    }
  });

  it("walks a figure to its new project and gathers there", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const a = snap.agents.find((x) => x.state === "idle");
    if (!a) throw new Error("mock has no idle agent");
    const target = snap.projects.find((p) => p.id !== a.projectId);
    crowd.sync({ ...snap, agents: snap.agents.map((x) => (x.id === a.id ? { ...x, state: "working", projectId: target?.id ?? null } : x)) });
    const f = crowd.figures.get(a.id);
    expect(f?.mode).toBe("walk");
    for (let i = 0; i < 20 * 300; i++) crowd.step(1 / 20);
    const hood = layout.hoods.find((h) => h.plot.project.id === target?.id);
    expect(f?.mode).toBe("stand");
    expect(Math.hypot((f?.x ?? 0) - (hood?.plot.x ?? 0), (f?.z ?? 0) - (hood?.plot.z ?? 0))).toBeLessThan(25);
  });

  it("dims offline figures instead of removing them", () => {
    const crowd = new Crowd(layout);
    const off = { ...snap, agents: snap.agents.map((x) => ({ ...x, state: "offline" as const, projectId: null })) };
    crowd.sync(off);
    for (let i = 0; i < 100; i++) crowd.step(0.05);
    for (const f of crowd.figures.values()) expect(f.presence).toBeLessThan(0.4);
  });

  const run = (crowd: Crowd, seconds: number): void => {
    for (let i = 0; i < seconds * 20; i++) crowd.step(1 / 20);
  };
  const withAgent = (id: string, patch: Partial<CityAgent>): CitySnapshot => ({ ...snap, agents: snap.agents.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const worker = (state: CityAgent["state"]): CityAgent => {
    const a = snap.agents.find((x) => x.role === "worker" && x.state === state);
    if (!a) throw new Error(`mock has no ${state} worker`);
    return a;
  };

  it("walks a worker that reports back to its lead bot's home", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const a = worker("working");
    const lead = snap.agents.find((x) => x.role === "bot" && x.id !== a.bot)?.id ?? a.bot;
    crowd.sync(withAgent(a.id, { state: "finished", lead }));
    crowd.report(a.id, lead);
    const f = crowd.figures.get(a.id);
    expect(f?.mode).toBe("walk");
    run(crowd, 300);
    const home = layout.graph.nodes.get(crowd.home(lead));
    expect(Math.hypot((f?.x ?? 0) - (home?.x ?? 0), (f?.z ?? 0) - (home?.z ?? 0))).toBeLessThan(0.01);
  });

  it("sends a courier between two bots and drops it when it arrives", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const bots = snap.agents.filter((x) => x.role === "bot" && x.state !== "offline");
    const [from, to] = bots;
    if (!from || !to) throw new Error("mock needs two bots");
    const before = crowd.figures.size;
    crowd.handoff(from.id, to.id, 1);
    const c = crowd.figures.get("handoff:1");
    expect(c?.courier).toBe(true);
    expect(c?.agent.bot).toBe(from.id);
    expect(c?.display.key).toBe("courier");
    // A snapshot does not remove it.
    crowd.sync(snap);
    expect(crowd.figures.has("handoff:1")).toBe(true);
    // Long enough for both to reach their work, wherever their homes stand.
    run(crowd, 400);
    expect(crowd.figures.has("handoff:1")).toBe(false);
    expect(crowd.figures.size).toBe(before);
    for (let i = 0; i < MAX_COURIERS + 4; i++) crowd.handoff(from.id, to.id, `n${i}`);
    expect([...crowd.figures.values()].filter((f) => f.courier).length).toBe(MAX_COURIERS);
  });

  it("stops an agent waiting on the owner, lifts its lantern, and lets it go once answered", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const a = worker("working");
    crowd.sync(withAgent(a.id, { state: "waiting", needsOwner: true, waitCode: "owner" }));
    run(crowd, 30);
    const f = crowd.figures.get(a.id);
    expect(f?.mode).toBe("stand");
    expect(f?.display).toMatchObject({ key: "owner", tone: "amber", colour: TONES.amber, gesture: "wave", label: "waiting on you" });
    expect(f?.lift).toBeGreaterThan(0.95);
    const at = { x: f?.x, z: f?.z };
    run(crowd, 30);
    expect({ x: f?.x, z: f?.z }).toEqual(at);
    crowd.sync(withAgent(a.id, { state: "working", activity: "editing" }));
    run(crowd, 3);
    expect(f?.lift).toBeLessThan(0.05);
    expect(f?.display).toMatchObject({ key: "working", tone: null, verb: "editing" });
  });

  it("does not wave for a wait on someone else", () => {
    const crowd = new Crowd(layout);
    crowd.sync(withAgent(worker("working").id, { state: "waiting", needsOwner: false, waitCode: "ci" }));
    const f = crowd.figures.get(worker("working").id);
    run(crowd, 10);
    expect(f?.display).toMatchObject({ key: "waiting", tone: null, gesture: null, label: "waiting on CI" });
    expect(f?.lift).toBe(0);
  });

  it("stands a stuck agent still, mid-walk too, in red", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const a = worker("idle");
    const target = snap.projects.find((p) => p.id !== a.projectId);
    crowd.sync(withAgent(a.id, { state: "working", projectId: target?.id ?? null }));
    run(crowd, 1);
    const f = crowd.figures.get(a.id);
    expect(f?.mode).toBe("walk");
    crowd.sync(withAgent(a.id, { state: "stuck", stuck: true, stuckCode: "usage-limit", projectId: target?.id ?? null }));
    const at = { x: f?.x, z: f?.z };
    run(crowd, 60);
    expect(f?.mode).toBe("stand");
    expect({ x: f?.x, z: f?.z }).toEqual(at);
    expect(f?.display).toMatchObject({ key: "stuck", tone: "red", colour: TONES.red, verb: "held by a usage limit" });
    expect(statusLine("Rook", displayOf({ ...a, state: "stuck", stuckCode: "usage-limit" }))).toBe("Rook · stuck · held by a usage limit");
  });

  const walls: Box[] = layout.hoods.flatMap((h) => [...(h.footprint ? [h.footprint] : []), ...h.houses.map(houseBox)]);
  /** Why a figure's spot is wrong (in a wall, or in the water off a bridge), or null. */
  const wrong = (f: { x: number; z: number }): string | null => {
    for (const b of walls) if (Math.abs(b.x - f.x) < 14 && Math.abs(b.z - f.z) < 14 && boxDist(b, f) <= 0) return `in a building at ${b.x.toFixed(1)},${b.z.toFixed(1)}`;
    if (inRiver(f.x, f.z) && !layout.plan.bridges.some((bx) => Math.abs(f.x - bx) < BRIDGE.walk + 0.2 && Math.abs(f.z - riverZ(f.x)) < BRIDGE.halfSpan)) return "in the river";
    return null;
  };
  const isDoor = (f: { x: number; z: number }): boolean => layout.nav.doors.some((d) => Math.hypot(layout.nav.point(d).x - f.x, layout.nav.point(d).z - f.z) < 0.01);

  it("never stands or walks in a wall or the water, through a busy few minutes", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const projects = snap.projects.map((p) => p.id);
    const bots = snap.agents.filter((a) => a.role === "bot").map((a) => a.id);
    for (let t = 0; t < 240 * 20; t++) {
      if (t % 100 === 0) {
        // Shuffle who works where, and send a courier now and then.
        const k = t / 100;
        crowd.sync({
          ...snap,
          agents: snap.agents.map((a, i) => ((i + k) % 3 === 0 ? { ...a, state: "working" as const, projectId: projects[(i * 7 + k) % projects.length] ?? null } : (i + k) % 5 === 0 ? { ...a, state: "idle" as const } : a)),
        });
        crowd.handoff(bots[k % bots.length] ?? "", bots[(k + 1) % bots.length] ?? "", `busy${k}`);
      }
      crowd.step(1 / 20);
      if (t % 3 !== 0) continue;
      for (const f of crowd.shown()) {
        const w = wrong(f);
        if (w) throw new Error(`${f.id} at ${f.x.toFixed(2)},${f.z.toFixed(2)} after ${t / 20}s: ${w}`);
      }
    }
  }, 30_000);

  it("brings a courier out of one door and in at another, over a bridge between banks", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const bots = snap.agents.filter((x) => x.role === "bot" && x.state !== "offline");
    // Put the two bots to work on opposite banks.
    const north = layout.hoods.find((h) => h.plot.bank === "north");
    const south = layout.hoods.find((h) => h.plot.bank === "south");
    const [a, b] = bots;
    if (!a || !b || !north || !south) throw new Error("mock needs two bots and both banks");
    crowd.sync({ ...snap, agents: snap.agents.map((x) => (x.id === a.id ? { ...x, state: "working" as const, projectId: north.plot.project.id } : x.id === b.id ? { ...x, state: "working" as const, projectId: south.plot.project.id } : x)) });
    // Long enough for both to reach their work, wherever their homes stand.
    run(crowd, 400);
    crowd.handoff(a.id, b.id, "x");
    const c = crowd.figures.get("handoff:x");
    if (!c) throw new Error("no courier");
    expect(c.visible).toBe(0);
    expect(isDoor(c)).toBe(true);
    let bridged = false;
    let last = { x: c.x, z: c.z };
    for (let i = 0; i < 20 * 300 && crowd.figures.has("handoff:x"); i++) {
      crowd.step(1 / 20);
      if (c.y > 1) bridged = true;
      last = { x: c.x, z: c.z };
    }
    expect(crowd.figures.has("handoff:x")).toBe(false);
    expect(bridged).toBe(true);
    expect(isDoor(last)).toBe(true);
    expect(Math.hypot(last.x - south.door.x, last.z - south.door.z)).toBeLessThan(south.plot.radius + 20);
  });

  it("keeps two figures passing head-on apart", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const bots = snap.agents.filter((x) => x.role === "bot" && x.state !== "offline");
    const [a, b] = bots;
    if (!a || !b) throw new Error("mock needs two bots");
    crowd.handoff(a.id, b.id, "there");
    crowd.handoff(b.id, a.id, "back");
    let closest = Infinity;
    for (let i = 0; i < 20 * 200; i++) {
      crowd.step(1 / 20);
      const p = crowd.figures.get("handoff:there");
      const q = crowd.figures.get("handoff:back");
      if (!p || !q) break;
      if (p.mode === "walk" && q.mode === "walk" && p.visible > 0.9 && q.visible > 0.9) closest = Math.min(closest, Math.hypot(p.x - q.x, p.z - q.z));
    }
    expect(closest).toBeGreaterThan(0.45);
  });

  it("gives working figures their own spots before the door, and takes the rest inside", () => {
    const crowd = new Crowd(layout);
    const hood = layout.hoods.find((h) => h.footprint) ?? layout.hoods[0];
    if (!hood) throw new Error("no hoods");
    const many: CityAgent[] = Array.from({ length: hood.gather.length + 3 }, (_, i) => ({ ...worker("working"), id: `w${i}`, projectId: hood.plot.project.id }));
    crowd.sync({ ...snap, agents: [...snap.agents.filter((a) => a.role === "bot"), ...many] });
    crowd.sync({ ...snap, agents: [...snap.agents.filter((a) => a.role === "bot"), ...many.map((a) => ({ ...a, activity: "editing" as const }))] });
    // Newcomers after the first snapshot walk there from home.
    const late: CityAgent = { ...worker("working"), id: "late", projectId: hood.plot.project.id };
    crowd.sync({ ...snap, agents: [...snap.agents.filter((a) => a.role === "bot"), ...many, late] });
    expect(crowd.figures.get("late")?.inside).toBe(false);
    expect(crowd.figures.get("late")?.visible).toBe(0);
    run(crowd, 200);
    const at = many.map((a) => crowd.figures.get(a.id)).filter((f) => f !== undefined);
    // Everyone working there, bots included, shares the forecourt.
    const out = [...crowd.figures.values()].filter((f) => f.agent.state === "working" && f.agent.projectId === hood.plot.project.id && !f.inside);
    expect(out).toHaveLength(hood.gather.length);
    const spots = new Set(out.map((f) => `${f.x.toFixed(3)},${f.z.toFixed(3)}`));
    expect(spots.size).toBe(out.length);
    for (const f of out) expect(hood.gather.some((g) => Math.hypot(g.x - f.x, g.z - f.z) < 0.01)).toBe(true);
    for (const f of at.filter((x) => x.inside)) expect(Math.hypot(f.x - hood.door.x, f.z - hood.door.z)).toBeLessThan(0.01);
    expect(crowd.figures.get("late")?.inside).toBe(true);
  });

  it("walks a departed agent to a door and lets it go in before dropping it", () => {
    const crowd = new Crowd(layout);
    crowd.sync(snap);
    const a = worker("working");
    crowd.sync({ ...snap, agents: snap.agents.filter((x) => x.id !== a.id) });
    const f = crowd.figures.get(a.id);
    expect(f?.leaving).toBe(true);
    run(crowd, 120);
    expect(crowd.figures.has(a.id)).toBe(false);
  });
});
