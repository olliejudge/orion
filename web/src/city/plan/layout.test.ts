import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { ARCHETYPES } from "./landmarks";
import { assignLandmarks, inRiver, planCity, RIVER, riverZ, VANISHING_STREET } from "./layout";
import { buildLayout, route } from "./streets";

const projects = demoSnapshot().projects;

describe("planCity", () => {
  it("is deterministic and ignores input order", () => {
    const a = planCity(projects);
    const b = planCity([...projects].reverse());
    expect(b.plots.map((p) => [p.project.id, p.x, p.z])).toEqual(a.plots.map((p) => [p.project.id, p.x, p.z]));
  });

  it("gives every project one plot, clear of the river and of each other", () => {
    const { plots } = planCity(projects);
    expect(plots).toHaveLength(projects.length);
    for (const p of plots) {
      expect(Math.abs(p.z - riverZ(p.x))).toBeGreaterThan(RIVER.halfWidth + p.radius);
      expect(inRiver(p.x, p.z)).toBe(false);
    }
    for (const a of plots)
      for (const b of plots) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.radius + b.radius);
  });

  it("keeps the vanishing street clear at any size: no plot, path or lane on the north bank enters it", () => {
    const base = demoSnapshot().projects;
    for (const n of [1, 2, 5, 8, 12, 17, 21, 30, 40, 60]) {
      const ps = Array.from({ length: n }, (_, i) => ({ ...(base[i % base.length] as (typeof base)[number]), id: `p${i}`, name: `Project ${i}` }));
      const layout = buildLayout(planCity(ps));
      const { plots } = layout.plan;
      expect(plots, `${n} projects`).toHaveLength(n);
      for (const a of plots)
        for (const b of plots) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z), `${n} projects`).toBeGreaterThan(a.radius + b.radius);
      const north = (x: number, z: number): boolean => z < riverZ(x) - RIVER.halfWidth;
      // The embankment road runs along the quay at the street's foot: only what stands behind it counts.
      const behind = (x: number, z: number): boolean => riverZ(x) - z > RIVER.halfWidth + 5.5;
      for (const node of layout.graph.nodes.values())
        if (north(node.x, node.z) && behind(node.x, node.z)) expect(Math.abs(node.x - VANISHING_STREET.x), `${n} projects: ${node.key}`).toBeGreaterThanOrEqual(VANISHING_STREET.clear);
      for (const [a, b] of layout.links)
        if (north(a.x, a.z) && north(b.x, b.z)) expect((a.x - VANISHING_STREET.x) * (b.x - VANISHING_STREET.x), `${n} projects: a lane across`).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps existing plots in place when a project is added", () => {
    const before = planCity(projects.slice(0, 15));
    const after = planCity(projects.slice(0, 16));
    const moved = before.plots.filter((p) => {
      const q = after.plots.find((x) => x.project.id === p.project.id);
      return !q || q.x !== p.x || q.z !== p.z;
    });
    // Only plots whose landmark or slot the newcomer took may move.
    expect(moved.length).toBeLessThanOrEqual(3);
  });

  it("uses every landmark once before repeating any", () => {
    const l = assignLandmarks(projects.slice(0, ARCHETYPES.length));
    expect(new Set(l.values()).size).toBe(ARCHETYPES.length);
  });

  it("moors the tall ship on the river side", () => {
    const ship = planCity(projects).plots.find((p) => p.landmark === "tallShip");
    expect(ship?.row).toBe(0);
  });
});

describe("buildLayout", () => {
  it("connects every neighbourhood to every other", () => {
    const layout = buildLayout(planCity(projects));
    const [first, ...rest] = layout.hoods;
    for (const h of rest) expect(route(layout.graph, first?.hub ?? "", h.hub).length, h.plot.project.name).toBeGreaterThan(1);
  });

  it("puts houses in every neighbourhood, none in the river", () => {
    const layout = buildLayout(planCity(projects));
    for (const h of layout.hoods) {
      expect(h.houses.length).toBeGreaterThan(6);
      for (const house of h.houses) expect(inRiver(house.x, house.z)).toBe(false);
    }
  });
});
