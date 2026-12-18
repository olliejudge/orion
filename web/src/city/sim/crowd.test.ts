import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { planCity } from "../plan/layout";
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
});
