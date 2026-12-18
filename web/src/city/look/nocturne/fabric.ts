// The city between the projects: terraces stepping back from the river in
// layers, then skyline flats, with a bank of fog between each layer (the
// depth structure in style.ts). Also the street lamps, the bare plane trees
// and the fog lying on the river. Nothing here carries data; it is the set
// the neighbourhoods stand in.

import { CylinderGeometry, Quaternion, Vector3 } from "three";
import { EMBANKMENT_ROAD, RIVER, riverZ } from "../../plan/layout";
import type { Point } from "../../plan/neighbourhood";
import type { CityLayout } from "../../plan/streets";
import { flat } from "./flats";
import { row } from "./houses";
import { K, Kit, M4 } from "./kit";
import { FOG_BANKS, LAYERS, SHAPE } from "./style";

const EDGE = RIVER.halfWidth + EMBANKMENT_ROAD;

function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}

export interface Fabric {
  /** Street lamps (feet) beyond the embankments. */
  lamps: Point[];
}

export function buildFabric(layout: CityLayout, kit: Kit): Fabric {
  const L = layout.plan.halfLength;
  const hoods = layout.hoods;
  const clear = (x: number, z: number, margin: number): boolean => {
    for (const h of hoods) if (Math.hypot(x - h.plot.x, z - h.plot.z) < h.plot.radius + margin) return false;
    for (const [a, b] of layout.links) if (segDist({ x, z }, a, b) < 1.6 + margin * 0.4) return false;
    for (const bx of layout.plan.bridges) if (Math.abs(x - bx) < 4.5 && Math.abs(z - riverZ(x)) < EDGE + 14) return false;
    return true;
  };
  const lamps: Point[] = [];
  const depth = (SHAPE.depth[0] + SHAPE.depth[1]) / 2;

  LAYERS.forEach((layer, li) => {
    for (const side of [-1, 1]) {
      // The south bank is the foreground: houses only, and not as deep.
      if (side > 0 && (layer.kind === "flat" || li > 1)) continue;
      const reach = L + 40 + li * 40;
      for (let r = 0; r < layer.rows; r++) {
        const off = EDGE + layer.offset + r * layer.spacing + depth / 2;
        const zAt = (x: number): number => riverZ(x) * Math.max(0, 1 - off / 160) + side * off;
        if (layer.kind === "houses") {
          row(kit, -reach, reach, {
            zAt,
            south: side > 0,
            // The south bank is lower, so the river stays in view across it.
            min: side > 0 ? 2 : layer.floors[0],
            max: side > 0 ? 3.4 : layer.floors[1],
            noBack: side < 0,
            skip: (x, z) => !clear(x, z, depth * 0.6 + 1),
          });
          // Lamps along the street in front of the row.
          const sz = (x: number): number => zAt(x) - side * (depth / 2 + 1.5);
          for (let x = -reach; x < reach; x += 15.5) {
            const lx = x + kit.rr(-3, 3);
            if (clear(lx, sz(lx), 1)) lamps.push({ x: lx, z: sz(lx) });
          }
        } else {
          flat(kit, { z: zAt(0), x0: -reach - 200, x1: reach + 200, floors: layer.floors, haze: layer.haze });
        }
      }
      // Fog lies in the gap in front of each layer.
      if (li > 0) {
        const z = side * (EDGE + layer.offset - 2);
        for (let x = -reach - 100; x < reach + 100; x += 70) {
          const sx = kit.rr(70, 130);
          kit.card(x + kit.rr(-20, 20), kit.rr(FOG_BANKS.height[0], FOG_BANKS.height[1]) * 0.6, z + riverZ(x) * 0.5, sx, kit.rr(FOG_BANKS.height[0], FOG_BANKS.height[1]), kit.rr(FOG_BANKS.opacity[0], FOG_BANKS.opacity[1]), 1 + li * 0.2);
        }
      }
    }
  });

  // Fog on the river, and a haze over the far roofs.
  for (let i = 0; i < 30; i++) {
    const x = kit.rr(-L - 150, L + 150);
    kit.card(x, RIVER.waterY + kit.rr(1, 3.5), riverZ(x) + kit.rr(-RIVER.halfWidth + 3, RIVER.halfWidth - 3), kit.rr(60, 120), kit.rr(4, 8), kit.rr(0.1, 0.22), kit.rr(0.7, 1.2));
  }
  for (let i = 0; i < 10; i++) kit.card(kit.rr(-L - 200, L + 200), kit.rr(2, 7), -kit.rr(160, 260), kit.rr(130, 210), kit.rr(7, 11), kit.rr(0.06, 0.12), kit.rr(1.4, 2.0));

  // Bare plane trees along the north quay, a few on the south.
  for (let x = -L - 60; x <= L + 60; x += 17) {
    const tx = x + kit.rr(-1.5, 1.5);
    const tz = riverZ(tx) - EDGE + 1.2;
    if (clear(tx, tz, 0.5)) tree(kit, tx, tz, kit.rr(0.9, 1.25));
    if (kit.r() < 0.5) {
      const sx = x + 8 + kit.rr(-1.5, 1.5);
      const sz = riverZ(sx) + EDGE - 1.2;
      if (clear(sx, sz, 0.5)) tree(kit, sx, sz, kit.rr(0.8, 1.1));
    }
  }
  return { lamps };
}

/** A bare winter plane tree: Grimshaw's signature silhouette. Trunk and boughs are solids; twigs are lines. */
export function tree(kit: Kit, x: number, z: number, sc: number): void {
  const up = new Vector3(0, 1, 0);
  const grow = (p: Vector3, dir: Vector3, len: number, r: number, depth: number): void => {
    const q = p.clone().addScaledVector(dir, len);
    if (depth < 2) {
      const m = M4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(up, dir));
      m.setPosition(p);
      kit.add(trunk(r, len), m, "#0b0f12", 0);
    } else kit.twigs.push(p.x, p.y, p.z, q.x, q.y, q.z);
    if (depth >= 5) return;
    const n = depth < 1 ? 3 : 2 + (kit.r() < 0.35 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const d2 = dir
        .clone()
        .add(new Vector3(kit.rr(-1, 1), kit.rr(-0.15, 0.75), kit.rr(-1, 1)).multiplyScalar(0.62))
        .normalize();
      grow(q, d2, len * kit.rr(0.62, 0.8), r * 0.6, depth + 1);
    }
  };
  grow(new Vector3(x, 0, z), new Vector3(kit.rr(-0.08, 0.08), 1, kit.rr(-0.08, 0.08)).normalize(), 5.2 * sc * K, 0.42 * sc * K, 0);
}

function trunk(r: number, len: number): CylinderGeometry {
  return new CylinderGeometry(r * 0.62, r, len, 5).translate(0, len / 2, 0);
}
