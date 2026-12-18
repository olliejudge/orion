import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { planCity } from "../plan/layout";
import { buildLayout } from "../plan/streets";
import { Crowd } from "./crowd";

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
});
