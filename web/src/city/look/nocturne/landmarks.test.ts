// The landmarks keep to their plan footprints (plan/landmarks.ts) wherever a
// figure walks, so nobody walks through a wall to reach a door.

import { Matrix4 } from "three";
import { describe, expect, it } from "vitest";
import { FOOTPRINT, type Archetype } from "../../plan/landmarks";
import { rng } from "../../rand";
import { Kit } from "./kit";
import { buildLandmark } from "./landmarks";

describe("landmarks", () => {
  it("stand inside their footprints up to head height", () => {
    for (const [kind, fp] of Object.entries(FOOTPRINT)) {
      if (!fp) continue;
      const kit = new Kit(rng(3), "high");
      buildLandmark(kit, kind as Archetype, new Matrix4(), 2);
      let worst = 0;
      for (const list of kit.chunks.values())
        for (const g of list) {
          const p = g.getAttribute("position");
          for (let i = 0; i < p.count; i++) {
            const y = p.getY(i);
            if (y > 2.2 || y < -0.2) continue;
            const x = Math.abs(p.getX(i));
            const z = p.getZ(i);
            worst = Math.max(worst, x - fp.halfWidth, z - fp.front, -z - fp.back);
          }
        }
      expect(worst, kind).toBeLessThan(0.15);
    }
  });
});
