import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { segBoxDist, type Box, type Point } from "./geom";
import { BRIDGE, inRiver, planCity, riverZ } from "./layout";
import { houseBox } from "./neighbourhood";
import { buildLayout, type CityLayout } from "./streets";

const layouts: [string, CityLayout][] = [
  ["demo", buildLayout(planCity(demoSnapshot().projects))],
  // A bigger city, so plots crowd each other and the big landmarks repeat.
  [
    "busy",
    buildLayout(
      planCity(
        Array.from({ length: 40 }, (_, i) => ({ ...(demoSnapshot().projects[i % 17] as ReturnType<typeof demoSnapshot>["projects"][number]), id: `p${i}`, name: `Project ${i}` })),
      ),
    ),
  ],
];

/** Every building's ground box, with its centre for a quick reject. */
function buildings(l: CityLayout): { box: Box; r: number; own?: Point }[] {
  const out: { box: Box; r: number; own?: Point }[] = [];
  for (const h of l.hoods) {
    if (h.footprint) out.push({ box: h.footprint, r: Math.hypot(h.footprint.hx, h.footprint.hz) });
    for (const hs of h.houses) {
      const b = houseBox(hs);
      out.push({ box: b, r: Math.hypot(b.hx, b.hz) });
    }
  }
  return out;
}

/** The smallest distance from segment ab to any building (Infinity if none near). */
function clearance(all: { box: Box; r: number }[], a: Point, b: Point): number {
  let d = Infinity;
  const mx = (a.x + b.x) / 2;
  const mz = (a.z + b.z) / 2;
  const half = Math.hypot(b.x - a.x, b.z - a.z) / 2;
  for (const { box, r } of all) {
    if (Math.hypot(box.x - mx, box.z - mz) > r + half + 1) continue;
    d = Math.min(d, segBoxDist(a, b, box));
  }
  return d;
}

/** Whether the segment ab gets wet anywhere other than on a bridge. */
function swims(l: CityLayout, a: Point, b: Point): boolean {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.5) + 1;
  for (let i = 0; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n;
    const z = a.z + ((b.z - a.z) * i) / n;
    if (inRiver(x, z) && !l.plan.bridges.some((bx) => Math.abs(x - bx) < BRIDGE.walk && Math.abs(z - riverZ(x)) < BRIDGE.halfSpan)) return true;
  }
  return false;
}

describe.each(layouts)("the nav graph (%s)", (_, layout) => {
  const all = buildings(layout);
  const g = layout.graph;
  const edges: [Point, Point, string, string][] = [];
  for (const [k, es] of g.adj) for (const e of es) if (k < e.to) edges.push([g.nodes.get(k) as Point, g.nodes.get(e.to) as Point, k, e.to]);

  it("never runs an edge through a building", () => {
    const bad = edges.filter(([a, b]) => clearance(all, a, b) <= 0).map(([, , k1, k2]) => `${k1} - ${k2}`);
    expect(bad).toEqual([]);
  });

  it("crosses the river only on the bridges", () => {
    const wet = edges.filter(([a, b]) => swims(layout, a, b)).map(([, , k1, k2]) => `${k1} - ${k2}`);
    expect(wet).toEqual([]);
    const crossings = edges.filter(([a, b]) => Math.sign(a.z - riverZ(a.x)) !== Math.sign(b.z - riverZ(b.x)));
    expect(crossings.every(([, , k1, k2]) => k1.startsWith("bridge:") && k2.startsWith("bridge:"))).toBe(true);
    expect(crossings).toHaveLength(layout.plan.bridges.length);
  });

  it("gives every landmark and house a door, and reaches every door", () => {
    const houses = layout.hoods.reduce((n, h) => n + h.houses.length, 0);
    expect(layout.nav.doors).toHaveLength(layout.hoods.length + houses);
    const from = layout.nav.doors[0] as string;
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length)
      for (const e of g.adj.get(stack.pop() as string) ?? [])
        if (!seen.has(e.to)) {
          seen.add(e.to);
          stack.push(e.to);
        }
    expect(layout.nav.doors.filter((d) => !seen.has(d))).toEqual([]);
    for (const h of layout.hoods) expect(h.houses.length, h.plot.landmark).toBeGreaterThan(6);
  });

  it("walks from door to door on the pavements, across a bridge when it must", () => {
    const doors = layout.nav.doors;
    let bridged = 0;
    for (let i = 0; i < 120; i++) {
      const a = doors[(i * 7919) % doors.length] as string;
      const b = doors[(i * 104729 + 13) % doors.length] as string;
      const keys = layout.nav.route(a, b);
      expect(keys.length, `${a} to ${b}`).toBeGreaterThan(0);
      if (keys.some((k) => k.startsWith("bridge:"))) bridged++;
      for (const lane of [0.7, 1.15]) {
        const line = layout.nav.walk(keys, lane);
        expect(line[0]).toMatchObject(layout.nav.point(a));
        expect(line.at(-1)).toMatchObject(layout.nav.point(b));
        for (let j = 1; j < line.length; j++) {
          const p = line[j - 1] as Point;
          const q = line[j] as Point;
          expect(clearance(all, p, q), `${a} to ${b}, step ${j}`).toBeGreaterThan(0);
          expect(swims(layout, p, q), `${a} to ${b}, step ${j}`).toBe(false);
        }
      }
    }
    expect(bridged).toBeGreaterThan(10);
  });

  it("keeps working spots in front of the door, clear of every wall", () => {
    for (const h of layout.hoods) {
      expect(h.gather.length, h.plot.landmark).toBeGreaterThan(5);
      const from = layout.nav.point(h.approach);
      for (const p of h.gather) {
        expect(clearance(all, p, p)).toBeGreaterThan(0.3);
        expect(clearance(all, from, p), h.plot.landmark).toBeGreaterThan(0);
      }
    }
  });

  it("caches each route", () => {
    const [a, b] = [layout.nav.doors[1] as string, layout.nav.doors.at(-1) as string];
    const before = layout.nav.searches;
    const r1 = layout.nav.route(a, b);
    const r2 = layout.nav.route(a, b);
    expect(r2).toBe(r1);
    expect(layout.nav.searches - before).toBeLessThanOrEqual(1);
  });
});
