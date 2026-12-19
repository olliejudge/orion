// The set the neighbourhoods stand in, built like a toy theatre from front
// to back (art direction, "Depth staging"): ink wings and the south bank in
// front, the river, six built rows stepping back through the depth ladder,
// three far rows of bare house shapes with needle spires and bent mill
// chimneys, then two painted backdrops. A scrim of mist stands in every gap.
// Up the middle runs the vanishing street: it narrows and its houses shrink
// toward the Crooked Hour, so it reads twice as long as it is. Nothing here
// carries data.

import { Vector3 } from "three";
import { EMBANKMENT_ROAD, RIVER, riverZ } from "../../plan/layout";
import type { Point } from "../../plan/neighbourhood";
import { roadZ, type CityLayout } from "../../plan/streets";
import { backdrop } from "./flats";
import { house, row, type RowOpts } from "./houses";
import { frustum, K, Kit, mul, RY, RZ, S, seg, shearXY, T } from "./kit";
import { SCRIM, SHAPE, STAGE, tone } from "./style";
import { CylinderGeometry } from "three";

const EDGE = RIVER.halfWidth + EMBANKMENT_ROAD;

/**
 * Where a row's houses may stand, off the river's line: their fronts clear
 * the far side of the embankment road (roadZ ± EMBANKMENT_ROAD / 2), allowing
 * for the deepest lot and the row's jitter (houses.ts, row).
 */
export function rowClear(x: number, bank: "north" | "south"): number {
  const side = bank === "north" ? -1 : 1;
  return roadZ(x, bank) + side * (EMBANKMENT_ROAD / 2 + SHAPE.depth[1] / 2 + 0.8 + 0.2);
}

function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}

/** The vanishing street: x of its centre line, and its half width and house scale at a distance back from the river. */
export const MAIN = {
  x: 0,
  t(back: number): number {
    return Math.max(0, Math.min(1, (back - STAGE.street.near) / (STAGE.street.far - STAGE.street.near)));
  },
  halfWidth(back: number): number {
    const [a, b] = STAGE.street.halfWidth;
    return a + (b - a) * MAIN.t(back);
  },
  scale(back: number): number {
    const [a, b] = STAGE.street.scale;
    return a + (b - a) * MAIN.t(back);
  },
  /** Whether (x, back) is inside the street or its houses. */
  covers(x: number, back: number): boolean {
    if (back < STAGE.street.near - 2 || back > STAGE.tower + 8) return false;
    return Math.abs(x - MAIN.x) < MAIN.halfWidth(back) + 5.5 * MAIN.scale(back) + 0.75;
  },
  /** The square at the street's foot, on the north quay. */
  square(x: number, back: number): boolean {
    return back > 0 && back < STAGE.street.near + 1 && Math.abs(x - MAIN.x) < 15;
  },
};

/** The Crooked Hour's foot (world). */
export function towerFoot(): Vector3 {
  return new Vector3(MAIN.x, 0, riverZ(MAIN.x) - STAGE.tower);
}

export interface Fabric {
  /** Street lamps (feet) beyond the embankments, with an optional facing and scale. */
  lamps: (Point & { s?: number; yaw?: number })[];
  /** Trees: foot and scale. */
  trees: (Point & { s: number })[];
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
  const back = (x: number, z: number): number => riverZ(x) - z;
  const lamps: Fabric["lamps"] = [];
  const trees: Fabric["trees"] = [];
  const depth = (SHAPE.depth[0] + SHAPE.depth[1]) / 2;
  const reach = L + 60;
  // Toward the rim the rows thin out and shrink into the mist (atmo.ts, rimMist).
  const ease = (a: number, b: number, v: number): number => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const nearFade = (x: number): number => 1 - ease(L - 20, reach, Math.abs(x));
  const farFade = (x: number): number => 1 - ease(L + 10, reach + 110, Math.abs(x));

  // North bank: six built rows, each a step paler.
  STAGE.rows.forEach((rw, i) => {
    const zAt = (x: number): number => Math.min(riverZ(x) * Math.max(0, 1 - rw.z / 200) - rw.z - depth / 2 + 1, rowClear(x, "north"));
    fadedRow(kit, -reach, reach, nearFade, {
      zAt,
      layer: rw.layer,
      min: rw.floors[0],
      max: rw.floors[1],
      noBack: true,
      skip: (x, z) => !clear(x, z, depth * 0.6 + 0.5) || (i < 2 ? MAIN.square(x, back(x, z)) : MAIN.covers(x, back(x, z))),
    });
    if (i < 4) {
      // Lamps along the street in front of the row: dim, so the ground stays blue between them.
      const sz = (x: number): number => zAt(x) + depth / 2 + 1.2;
      for (let x = -reach; x < reach; x += 15.5) {
        const lx = x + kit.rr(-3, 3);
        if (kit.r() < nearFade(lx) && clear(lx, sz(lx), 1) && !MAIN.covers(lx, back(lx, sz(lx))) && !MAIN.square(lx, back(lx, sz(lx)))) lamps.push({ x: lx, z: sz(lx) });
      }
    }
  });
  // Far rows: bare shapes, few windows.
  for (const rw of STAGE.far) {
    fadedRow(kit, -reach - 120, reach + 120, farFade, {
      zAt: (x) => riverZ(x) * 0.3 - rw.z,
      layer: rw.layer,
      far: true,
      // The far skyline favours tall accents over ordinary roofs.
      accents: 0.05,
      min: rw.floors[0],
      max: rw.floors[1],
      skip: (x) => Math.abs(x - MAIN.x) < 8 && rw.z < 120,
    });
  }
  // The painted flats curve round the back and both sides, far past the rows.
  STAGE.backdrops.forEach((b, i) => backdrop(kit, { rx: reach + 230 + i * 70, rz: b.z, height: b.height, layer: b.layer, k: b.k, count: b.count }));

  // The vanishing street: both sides lean in over it and shrink with distance.
  for (const side of [-1, 1]) {
    let bk = STAGE.street.near;
    while (bk < STAGE.street.far) {
      const sc = MAIN.scale(bk);
      const w = kit.rr(4 * K, 6.4 * K);
      const d = kit.rr(8 * K, 10 * K);
      const x = MAIN.x + side * (MAIN.halfWidth(bk) + (d * sc) / 2);
      const z = riverZ(MAIN.x) - bk - (w * sc) / 2;
      house(kit, x, z, -side * (Math.PI / 2), w, d, Math.round(kit.rr(4, 6.6)), {
        s: sc,
        layer: MAIN.t(bk) < 0.45 ? 2 : 3,
        lean: [kit.rr(-0.08, 0.08), kit.rr(0.05, 0.16)],
        shop: kit.r() < 0.45,
        endL: true,
        endR: true,
        noBack: true,
      });
      bk += w * sc - 0.05;
    }
  }
  for (let bk = STAGE.street.near + 2; bk < STAGE.street.far; bk += 7.5 * MAIN.scale(bk))
    for (const side of [-1, 1]) lamps.push({ x: MAIN.x + side * (MAIN.halfWidth(bk) - 0.6 * MAIN.scale(bk)), z: riverZ(MAIN.x) - bk, s: 1.6 * MAIN.scale(bk) / 1.3, yaw: side > 0 ? Math.PI : 0 });
  // Lamps round the square. The front pair stands wide, arms turned out, so
  // the ride climbing out of the square passes well clear of their heads.
  for (const [x, bk] of [[-13.5, 26], [13.5, 26], [-13.5, 42], [13.5, 42]] as const) lamps.push({ x: MAIN.x + x, z: riverZ(MAIN.x) - bk, s: 1.3 });
  for (const side of [-1, 1]) lamps.push({ x: MAIN.x + side * 9.5, z: riverZ(MAIN.x) - 23.5, s: 1.3, yaw: side > 0 ? 0 : Math.PI });

  // Far flats: needle spires and bent mill chimneys. No domes: nothing nameable.
  for (const [x, z, hh] of [[-24, 100, 31], [50, 106, 27], [118, 95, 35], [-131, 90, 29], [165, 125, 38], [-175, 132, 41], [-75, 114, 45], [86, 135, 43], [-48, 148, 48], [210, 110, 33], [-220, 105, 36]] as const) {
    const m = mul(T(x, 0, -z), shearXY(kit.rr(-0.09, 0.09), 0));
    const w = hh * 0.11;
    kit.add(frustum(w, w, hh * 0.5, 0.8), m, tone(4, 0.9));
    kit.add(new CylinderGeometry(0.15, w * 0.62, hh * 0.52, 4).rotateY(Math.PI / 4).translate(0, hh * 0.76, 0), m, tone(4, 1.15), 0);
  }
  for (const [x, z, hh] of [[102, 75, 30], [111, 79, 24], [-107, 75, 28], [150, 100, 34]] as const) {
    const m = mul(T(x, 0, -z), shearXY(kit.rr(-0.05, 0.05), 0));
    const a = kit.rr(-0.1, 0.1);
    kit.add(new CylinderGeometry(0.85, 1.3, hh * 0.6, 8).translate(0, hh * 0.3, 0), m, tone(3, 0.9), 0);
    const m2 = mul(m, T(0, hh * 0.6, 0), RZ(a));
    kit.add(new CylinderGeometry(0.55, 0.85, hh * 0.4, 8).translate(0, hh * 0.2, 0), m2, tone(3, 0.9), 0);
    const p = new Vector3(0, hh * 0.4 + 0.5, 0).applyMatrix4(m2);
    kit.smokes.push(p, p.clone());
  }

  // South bank: the foreground, all ink, low so the river stays in view; a quay yard in the middle.
  STAGE.south.forEach((d0, i) => {
    fadedRow(kit, -reach, reach, nearFade, {
      zAt: (x) => Math.max(riverZ(x) * Math.max(0, 1 - d0 / 200) + d0 + depth / 2 - 1, rowClear(x, "south")),
      south: true,
      layer: 0,
      // The rows behind the river's front step down and break up, so the
      // ride, coming home behind the south bank, sees its neighbourhoods.
      min: 3 - i * 0.4,
      max: 4.6 - i * 0.6,
      skip: (x, z) => !clear(x, z, depth * 0.6 + 0.5) || (x > -26 && x < 50) || (i > 0 && hash(Math.floor(x / 6) + i * 101) < 0.22 * i),
    });
  });
  for (const [x, z, w] of [[-17, 42, 10], [42, 46, 12], [15, 52, 15]] as const) house(kit, x, z, Math.PI + kit.rr(-0.2, 0.2), w, 5, 1, { shop: false, layer: 0, noBack: true });
  for (let i = 0; i < 26; i++) {
    const x = kit.rr(-22, 47);
    const z = kit.rr(26, 50);
    if (!clear(x, z, 1)) continue;
    const n = 1 + Math.floor(kit.r() * 3);
    for (let j = 0; j < n; j++) kit.box(mul(T(x + kit.rr(-0.75, 0.75), 0.3, z + kit.rr(-0.75, 0.75)), RY(kit.rr(0, 3))), kit.rr(0.5, 0.9), kit.rr(0.45, 0.75), kit.rr(0.5, 0.9), tone(0, kit.rr(1, 1.8)), 0);
  }
  for (const x of [-15, 48, 75]) {
    const z = riverZ(x) + EDGE + 2.5;
    if (!clear(x, z, 1)) continue;
    const cm = mul(T(x, 0, z), RY(kit.rr(-0.4, 0.4)));
    kit.box(mul(cm, T(0, 2, 0)), 1.6, 4, 1.6, tone(0, 1.5), 0);
    kit.box(mul(cm, T(0, 4.3, 0)), 2.1, 0.6, 2.1, tone(0, 1), 0);
    kit.add(seg(new Vector3(0, 4.6, 0), new Vector3(0, 14, -7), 0.18, 0.1, 4), cm, tone(0, 1), 0);
    kit.add(seg(new Vector3(0, 4.6, 0.6), new Vector3(0, 7.5, 2.2), 0.14, 0.1, 4), cm, tone(0, 1), 0);
  }
  // The wings: an oversized ink house on the left of the default view and a bare tree on the right.
  house(kit, -23.5, 75, Math.PI, 3.5, 4.5, 11, { s: 1.35, layer: 0, lean: [-0.08, 0], shop: false, noBack: true });
  trees.push({ x: 39, z: 79, s: 3.4 });

  // Mist: on the river, and a scrim in every gap between rows, thicker and paler with each step back.
  for (let i = 0; i < 30; i++) {
    const x = kit.rr(-L - 150, L + 150);
    kit.card(x, RIVER.waterY + kit.rr(1, 3.5), riverZ(x) + kit.rr(-RIVER.halfWidth + 2, RIVER.halfWidth - 2), kit.rr(60, 120), kit.rr(4, 8), kit.rr(0.1, 0.22), kit.rr(0.7, 1.2));
  }
  STAGE.scrims.forEach((d, i) => {
    for (let j = 0; j < 9; j++) {
      const x = kit.rr(-reach - 100, reach + 100);
      kit.card(x, kit.rr(1.5, 4.5) + i * 0.8, riverZ(x) * 0.5 - d + kit.rr(-1.5, 1.5), kit.rr(75, 150), kit.rr(SCRIM.height[0], SCRIM.height[1]) + i * SCRIM.heightStep, kit.rr(SCRIM.opacity[0], SCRIM.opacity[1]) + i * SCRIM.perStep, 1 + i * SCRIM.tintStep);
    }
  });
  for (let i = 0; i < 5; i++) kit.card(MAIN.x + kit.rr(-5, 5), kit.rr(1, 3), riverZ(MAIN.x) - kit.rr(STAGE.street.near, STAGE.street.far), kit.rr(20, 35), kit.rr(2.5, 4.5), kit.rr(0.08, 0.14), 1.5);

  // Bare trees along the north quay, a few on the south, and two at the square.
  for (let x = -L - 60; x <= L + 60; x += 17) {
    const tx = x + kit.rr(-1.5, 1.5);
    const tz = riverZ(tx) - EDGE + 1.2;
    if (clear(tx, tz, 0.5) && !MAIN.square(tx, back(tx, tz))) trees.push({ x: tx, z: tz, s: kit.rr(0.9, 1.25) });
    if (kit.r() < 0.5) {
      const sx = x + 8 + kit.rr(-1.5, 1.5);
      const sz = riverZ(sx) + EDGE - 1.2;
      if (clear(sx, sz, 0.5)) trees.push({ x: sx, z: sz, s: kit.rr(0.8, 1.1) });
    }
  }
  trees.push({ x: MAIN.x - 12, z: riverZ(MAIN.x) - 33, s: 1.5 }, { x: MAIN.x + 12.5, z: riverZ(MAIN.x) - 35, s: 1.35 });
  for (const t of trees) tree(kit, t.x, t.z, t.s);
  lineLinks(layout, kit, lamps, (x, z, r) => {
    for (const h of hoods) if (Math.hypot(x - h.plot.x, z - h.plot.z) < h.plot.radius + r + 0.5) return false;
    for (const bx of layout.plan.bridges) if (Math.abs(x - bx) < 6 + r && Math.abs(z - riverZ(x)) < EDGE + 14) return false;
    // Behind the embankment roads, as the rows are, and clear of the vanishing street and its square.
    if (Math.abs(z - riverZ(x)) < EDGE + 0.3 + r) return false;
    if (MAIN.covers(x, back(x, z)) || MAIN.square(x, back(x, z))) return false;
    return Math.abs(x) < reach;
  });
  void S;
  return { lamps, trees };
}

/**
 * A row that thins out toward the set's rim: where `fade` (1 = the whole
 * city, 0 = nothing) drops, the row is built in short stretches that are
 * lower, darker and more broken, until only the odd roof stands in the mist.
 */
function fadedRow(kit: Kit, x0: number, x1: number, fade: (x: number) => number, opt: RowOpts): void {
  const STEP = 14;
  let a = x0;
  while (a < x1) {
    // Full-strength stretches run in one piece; the faded ends go in steps.
    let b = a + STEP;
    const k0 = fade(a + STEP / 2);
    if (k0 >= 0.999) while (b < x1 && fade(b + STEP / 2) >= 0.999) b += STEP;
    b = Math.min(b, x1);
    const k = Math.max(0, Math.min(1, fade((a + b) / 2)));
    if (k >= 0.999) row(kit, a, b, opt);
    else if (k > 0.04) {
      const s = 0.5 + 0.5 * k;
      const skip = opt.skip;
      row(kit, a, b, {
        ...opt,
        min: Math.max(2, (opt.min ?? 3) * s),
        max: Math.max(2.4, (opt.max ?? 5.3) * s),
        litness: (opt.litness ?? 0.3) * k * k,
        // What stands out of the mist at the rim is tall: spires, belfries, mills, tanks.
        accents: Math.max(opt.accents ?? 0, 0.03 + 0.15 * (1 - k)),
        // Gaps widen: a stretch of the row is left out by a hash of where it stands.
        skip: (x, z) => (skip?.(x, z) ?? false) || hash(Math.floor(x / 5)) > k * 1.1,
      });
    }
    a = b;
  }
}

const hash = (n: number): number => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** A bare tree: thin, crooked limbs that fork and taper. Trunk and boughs are solids; twigs are lines. No curls. */
export function tree(kit: Kit, x: number, z: number, sc: number): void {
  const grow = (p: Vector3, dir: Vector3, len: number, r: number, depth: number): void => {
    const q = p.clone().addScaledVector(dir, len);
    if (depth < 3) kit.add(seg(p, q, r, r * 0.62, 4), T(0, 0, 0), tone(0, 1), 0);
    else kit.twigs.push(p.x, p.y, p.z, q.x, q.y, q.z);
    if (depth >= 5) return;
    const n = depth < 1 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const d2 = dir
        .clone()
        .add(new Vector3(kit.rr(-1, 1), kit.rr(-0.15, 0.75), kit.rr(-1, 1)).multiplyScalar(0.66))
        .normalize();
      grow(q, d2, len * kit.rr(0.62, 0.8), r * 0.6, depth + 1);
    }
  };
  grow(new Vector3(x, 0, z), new Vector3(kit.rr(-0.2, 0.2), 1, kit.rr(-0.1, 0.1)).normalize(), 5.6 * sc * K, 0.4 * sc * K, 0);
}

/** Half the width of a link's paving (ground.ts draws it 1.9 wide). */
const LINK_HALF = 0.95;

/**
 * Links between neighbourhoods (and down to the embankment) are real streets:
 * wherever one crosses open ground, low terraces line it on both sides,
 * fronts to the lane, with a lamp now and then. Lots already built (kit.lots,
 * the rows and the neighbourhoods) and other links are kept clear; the two
 * ends stay open where the lane meets a neighbourhood or the road.
 */
function lineLinks(layout: CityLayout, kit: Kit, lamps: Fabric["lamps"], free: (x: number, z: number, r: number) => boolean): void {
  const seen = new Set<string>();
  const links = layout.links.filter(([a, b]) => {
    const k = [a, b].map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).sort().join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const lotFree = (x: number, z: number, r: number): boolean => {
    for (const l of kit.lots) if (Math.hypot(x - l.x, z - l.z) < (l.r + r) * 0.8) return false;
    return true;
  };
  const offLinks = (x: number, z: number, d: number): boolean => {
    for (const [a, b] of links) if (segDist({ x, z }, a, b) < LINK_HALF + 0.25 + d) return false;
    return true;
  };
  for (const [a, b] of links) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 6) continue;
    const ux = (b.x - a.x) / len;
    const uz = (b.z - a.z) / len;
    for (const side of [-1, 1]) {
      const nx = -uz * side;
      const nz = ux * side;
      // Fronts to the lane: a house's front is its local +z.
      const yaw = Math.atan2(-nx, -nz);
      let s = 2;
      let lit = 0;
      while (s < len - 2) {
        const w = kit.rr(3, 4.2);
        const d = kit.rr(2.6, 3.4);
        const cs = s + w / 2;
        if (cs + w / 2 > len - 2) break;
        const off = LINK_HALF + 0.4 + d / 2;
        const x = a.x + ux * cs + nx * off;
        const z = a.z + uz * cs + nz * off;
        const r = 0.5 * Math.hypot(w, d);
        if (free(x, z, d / 2) && offLinks(x, z, d / 2 - 0.05) && lotFree(x, z, r)) {
          house(kit, x, z, yaw, w, d, Math.round(kit.rr(2, 2.8)), { kind: "terrace", layer: z > riverZ(x) ? 0 : 1, noBack: true, endL: true, endR: true });
          if (cs - lit > 9) {
            const lx = a.x + ux * cs + nx * (LINK_HALF + 0.2);
            const lz = a.z + uz * cs + nz * (LINK_HALF + 0.2);
            lamps.push({ x: lx, z: lz });
            lit = cs;
          }
        }
        s += w + (kit.r() < 0.2 ? kit.rr(1, 2) : 0.05);
      }
    }
  }
}
