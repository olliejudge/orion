import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../feed/testing";
import { EMBANKMENT_ROAD, planCity, RIVER, riverZ } from "../../plan/layout";
import { buildLayout } from "../../plan/streets";
import { rng } from "../../rand";
import { buildFabric, MAIN } from "./fabric";
import { Kit } from "./kit";

describe("the town fabric", () => {
  const layout = buildLayout(planCity(demoSnapshot().projects));
  const kit = new Kit(rng(20261218), "high");
  buildFabric(layout, kit);

  it("starts its rows past the embankment roads", () => {
    // The road's far side: roadZ ± EMBANKMENT_ROAD / 2 (plan/streets.ts).
    const road = RIVER.halfWidth + EMBANKMENT_ROAD + 0.3;
    for (const l of kit.lots) {
      const off = Math.abs(l.z - riverZ(l.x));
      if (off > 60) continue;
      expect(off - l.half, `lot at ${l.x.toFixed(1)}, ${l.z.toFixed(1)}`).toBeGreaterThanOrEqual(road - 0.05);
    }
  });

  it("leaves the vanishing street unwalked: no street, lane or road of the plan enters it", () => {
    const { nodes, adj } = layout.graph;
    for (const [k, edges] of adj) {
      const a = nodes.get(k);
      if (!a) continue;
      for (const e of edges) {
        const b = nodes.get(e.to);
        if (!b) continue;
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        for (let s = 0; s <= len; s += 0.5) {
          const x = a.x + ((b.x - a.x) * s) / Math.max(len, 1e-6);
          const z = a.z + ((b.z - a.z) * s) / Math.max(len, 1e-6);
          for (const side of [-e.w, e.w]) expect(MAIN.covers(x + side, riverZ(x) - z), `${k} to ${e.to}`).toBe(false);
        }
      }
    }
  });

  it("lines every link between neighbourhoods: none crosses open ground", () => {
    const inPlot = (x: number, z: number): boolean => layout.hoods.some((h) => Math.hypot(x - h.plot.x, z - h.plot.z) < h.plot.radius + 2);
    const lined = (x: number, z: number): boolean => kit.lots.some((l) => Math.hypot(x - l.x, z - l.z) < l.r + 3.2);
    for (const [a, b] of layout.links) {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      let open = 0;
      let run = 0;
      for (let s = 3; s <= len - 3; s += 1) {
        const x = a.x + ((b.x - a.x) * s) / len;
        const z = a.z + ((b.z - a.z) * s) / len;
        run = inPlot(x, z) || lined(x, z) ? 0 : run + 1;
        open = Math.max(open, run);
      }
      expect(open, `link ${a.x.toFixed(0)},${a.z.toFixed(0)} to ${b.x.toFixed(0)},${b.z.toFixed(0)}: longest open stretch`).toBeLessThanOrEqual(6);
    }
  });
});
