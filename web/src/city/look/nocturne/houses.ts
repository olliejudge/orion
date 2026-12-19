// The houses, in the round-3 shape language: tall and thin, top-heavy,
// leaning, under steep roofs, with chimneys too tall that kink halfway and
// windows that never hang straight. A house has no colour of its own: walls,
// roof and trim are tones of its depth layer.
//
// There is a small vocabulary of kinds rather than one stretched block (see
// HouseKind): seven ordinary ones and four tall accents. Each street
// district and each neighbourhood has its own blend of them, neighbours
// differ, most roofs are low and a few accents stand well clear, so the
// skyline has a rhythm. No kind curls: that ornament is the Crooked Hour's.
//
// Every kind only says where its windows are (WindowSlot). `glaze` is the
// one place a slot becomes a pane and is lit or left dark.

import { Color, CylinderGeometry, ExtrudeGeometry, PlaneGeometry, Shape, Vector3, type Matrix4 } from "three";
import { FH, frustum, gable, hatGeo, K, Kit, LID, mul, noise, POT, RY, RZ, S, shearXY, SMOOTH, STACK, sweep, T, turned } from "./kit";
import { P, SHAPE, tone } from "./style";

/**
 * The kinds of house. Ordinary: a terrace house (gable or mansard, sometimes
 * a bay), a narrow leaner under a witch hat, a merchant's house with a
 * stepped gable to the street, a mansard with dormers and a chimney cluster,
 * an eight-sided turret, a jettied house wider at every storey, a warehouse
 * with a hoist. Accents, a few per district: a spire over a low nave, a
 * skinny open belfry, a water tank on stilts, a mill with one great stack.
 */
export type HouseKind = "terrace" | "leaner" | "merchant" | "mansard" | "turret" | "jettied" | "warehouse" | "spire" | "belfry" | "tank" | "mill";
const ORDINARY: readonly [HouseKind, number][] = [["terrace", 2.6], ["leaner", 1.6], ["merchant", 1.3], ["mansard", 1.5], ["turret", 0.8], ["jettied", 1.3], ["warehouse", 0.9]];
const ACCENTS: readonly HouseKind[] = ["spire", "belfry", "tank", "mill"];
const SLENDER: readonly HouseKind[] = ["spire", "belfry", "mill"];
/** Share of houses tall enough (four storeys asked) that become an accent. */
const ACCENT_SHARE = 0.07;

export interface HouseOpts {
  far?: boolean;
  shop?: boolean;
  /** Windows on the left / right end walls (exposed ends of a terrace). */
  endL?: boolean;
  endR?: boolean;
  /** Chance each window is lit; drawn per house when absent. */
  litness?: number;
  /** Depth layer (0 = ink, nearest). */
  layer?: number;
  /** Lean override: sideways and forward shear. */
  lean?: [number, number];
  /** Uniform scale (forced perspective). */
  s?: number;
  /** Smoke chance per stack. */
  smoke?: number;
  /** Skip the back windows (a face nobody sees). */
  noBack?: boolean;
  /** The kind to build; drawn from the district's blend when absent. */
  kind?: HouseKind;
  /** Build exactly the storeys asked for (no low roofs, no accents). */
  exact?: boolean;
  /**
   * Share of lots that become a tall accent (spire, belfry, tank, mill),
   * whatever their storeys: the far skyline and the rim, where a few tall
   * shapes stand out of the mist. Ordinary rows leave it unset.
   */
  accents?: number;
  /** Kept for callers of the round-2 builder; ignored. */
  wall?: number;
  roof?: number;
}

/**
 * Where a window goes: on the face of a block at `half` from the centre of
 * frame `m`, facing `angle` (0 = the front), `u` along the face and `y` up.
 */
export interface WindowSlot {
  m: Matrix4;
  angle: number;
  half: number;
  u: number;
  y: number;
  w: number;
  h: number;
  /** A shop front: lit, and hung straight. */
  shop?: boolean;
  /** Fixed state: true is always lit, false never (louvres, loading doors). Absent: by the house's litness. */
  lit?: boolean;
}

/**
 * Turns a house's window slots into panes. This is the one place a window
 * of any kind of house is lit or left dark.
 */
export function glaze(kit: Kit, slots: readonly WindowSlot[], litness: number): void {
  for (const s of slots) kit.win(s.m, s.angle, s.half, s.u, s.y, s.w, s.h, s.shop === true || (s.lit ?? kit.r() < litness), s.shop);
}

interface Ctx {
  kit: Kit;
  /** The house's frame: origin at the middle of its lot on the ground, +z the street. */
  hm: Matrix4;
  /** The lot. */
  w: number;
  d: number;
  floors: number;
  /** Storeys of the tall part of an accent. */
  tall: number;
  L: number;
  wall: Color;
  roof: Color;
  trim: Color;
  far: boolean;
  opt: HouseOpts;
  slots: WindowSlot[];
}

const LAST = new WeakMap<Kit, HouseKind>();

/** The kind for a lot: each neighbourhood and each stretch of a row has its own blend, and neighbours differ. */
function pickKind(kit: Kit, x: number, z: number, w: number, floors: number, far: boolean, accents?: number): HouseKind {
  const district = kit.hood >= 0 ? kit.hood * 7.3 + 3 : 100 + Math.floor(x / 70) * 13.1 + Math.round(z / 30) * 1.7;
  // Where the row asks for accents (the far skyline, the rim) any lot may be one.
  if (accents !== undefined ? kit.r() < accents && LAST.get(kit) !== "spire" : !far && floors >= 4 && kit.r() < ACCENT_SHARE) {
    // On the far skyline only the slender ones: needles, belfries and mill stacks.
    const kinds = far ? SLENDER : ACCENTS;
    const fav = Math.floor(noise(district * 3.1) * kinds.length);
    return kinds[kit.r() < 0.5 ? fav : Math.floor(kit.r() * kinds.length)] ?? "spire";
  }
  const weights = ORDINARY.map(([k, base], i) => {
    if (far && k !== "terrace" && k !== "leaner" && k !== "turret" && k !== "merchant") return 0;
    if (k === "warehouse" && w < 2.7) return 0;
    if (k === "turret" && w > 3) return 0;
    return base * (0.3 + 2 * noise(district + i * 5.3)) * (LAST.get(kit) === k ? 0.25 : 1);
  });
  let pick = kit.r() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    pick -= weights[i] ?? 0;
    if (pick <= 0) return ORDINARY[i]?.[0] ?? "terrace";
  }
  return "terrace";
}

/** Builds one house with its front (+z before yaw) facing the street, inside its w × d lot. Returns its height to the roof tip. */
export function house(kit: Kit, x: number, z: number, yaw: number, w: number, d: number, floors: number, opt: HouseOpts = {}): number {
  const { r } = kit;
  const L = opt.layer ?? 1;
  const sc = opt.s ?? 1;
  const far = opt.far === true;
  const kind = opt.kind ?? (opt.exact ? "terrace" : pickKind(kit, x, z, w, floors, far, opt.accents));
  LAST.set(kit, kind);
  const accent = ACCENTS.includes(kind);
  // Many low roofs, and a few accents standing well clear of them.
  const low = opt.exact ? floors : Math.max(2, Math.round(floors * (accent ? 0.55 : kit.rr(0.6, 1.04))));
  const tall = Math.min(floors + 4, Math.round(floors * kit.rr(1.4, 1.8)));
  const lean = opt.lean ?? [kit.rr(-SHAPE.lean, SHAPE.lean) * (kind === "leaner" ? 1.6 : 1), kit.rr(-SHAPE.leanForward, SHAPE.leanForward)];
  if (!kit.origin) kit.lots.push({ x, z, r: 0.5 * Math.hypot(w, d) * sc, half: (d / 2) * sc });
  const hm = mul(kit.origin ?? T(0, 0, 0), T(x, 0, z), RY(yaw + kit.rr(-SHAPE.twist, SHAPE.twist)), shearXY(lean[0], lean[1]), S(sc, sc, sc));
  const c: Ctx = { kit, hm, w, d, floors: low, tall, L, wall: tone(L, kit.rr(0.8, 1.25)), roof: tone(L, kit.rr(1.3, 1.7)), trim: tone(L, 1.9), far, opt, slots: [] };
  const tip = KINDS[kind](c);
  glaze(kit, c.slots, far ? 1 : (opt.litness ?? (r() < 0.25 ? 0.04 : kit.rr(0.15, 0.6))));
  return tip * sc;
}

/**
 * Walls: an open block on a w × d base, h high, `top` times as wide at the
 * eaves, with a plinth and a cornice band close up. Returns the eaves' size.
 */
function walls(c: Ctx, m: Matrix4, w: number, d: number, h: number, top: number, plinth = true): [number, number] {
  c.kit.add(frustum(w, d, h, top, true), m, c.wall);
  if (!c.far) {
    if (plinth && c.L < 3) c.kit.add(STACK, mul(m, S(w + 0.12, 0.45, d + 0.12)), tone(c.L, 1.45), 0);
    c.kit.add(STACK, mul(m, T(0, h - 0.16, 0), S(w * top + 0.25, 0.16, d * top + 0.25)), c.trim, 0);
  }
  return [w * top, d * top];
}

interface Grid {
  /** Bays on the front; the back takes the same unless the house has no back. */
  bays?: number;
  /** Skip a front bay on a floor (a bay window, a loading door or a shop front stands there). */
  skip?: (floor: number, bay: number) => boolean;
  /** Narrower or shorter panes. */
  ww?: number;
  wh?: number;
  /** Take the ground floor's front as a shop when the house is one. */
  shop?: boolean;
}

/** The ordinary grid of window slots on a block's faces, following the walls as they widen. */
function grid(c: Ctx, m: Matrix4, w: number, d: number, h: number, top: number, floors: number, g: Grid = {}): void {
  const { kit, opt } = c;
  const [w0, h0] = SHAPE.window;
  const ww = g.ww ?? w0;
  const wh = g.wh ?? h0;
  const at = (half: number, y: number): number => half * (1 + ((top - 1) * y) / h);
  if (c.far) {
    for (let f = 0; f < floors; f++) for (let b = 0; b < Math.max(1, Math.floor(w / (2.4 * K))); b++) if (kit.r() < 0.24) c.slots.push({ m, angle: 0, half: at(d / 2, 1.05 + f * FH), u: -w / 2 + 0.6 + b * 1.2, y: 1.05 + f * FH, w: ww, h: wh * 0.82, lit: true });
    return;
  }
  const bays = g.bays ?? Math.max(1, Math.round(w / (2.2 * K)));
  const faces: [number, number, number, number][] = [
    [0, d / 2, w, bays],
    [Math.PI, d / 2, w, opt.noBack ? 0 : bays],
    [Math.PI / 2, w / 2, d, opt.endL ? 3 : 0],
    [-Math.PI / 2, w / 2, d, opt.endR ? 3 : 0],
  ];
  for (const [angle, half, span, nb] of faces) {
    for (let f = 0; f < floors; f++) {
      if (f === 0 && g.shop && angle === 0) {
        c.slots.push({ m, angle: 0, half: at(half, 1), u: 0, y: 0.98, w: w - 0.65, h: 1.15, shop: true });
        kit.box(mul(m, T(0, 1.72, at(half, 1.7) + 0.12)), w - 0.2, 0.25, 0.25, tone(c.L, 1.6), 0);
        continue;
      }
      for (let b = 0; b < nb; b++) {
        if (angle === 0 && g.skip?.(f, b)) continue;
        const y = 1.08 + f * FH;
        const u = (-span / 2 + (span * (b + 0.5)) / nb) * (1 + ((top - 1) * y) / h);
        c.slots.push({ m, angle, half: at(half, y + 0.45), u, y, w: ww, h: f === floors - 1 ? wh * 0.72 : wh });
      }
    }
  }
}

/** Chimneys standing at (x, y, z) in m: too tall, too thin, kinked halfway; `n` side by side make a cluster. Returns the highest top. */
function stacks(c: Ctx, m: Matrix4, x: number, y: number, z: number, n = 1, k = 1): number {
  const { kit } = c;
  let top = 0;
  for (let i = 0; i < n; i++) {
    const c1 = kit.rr(SHAPE.chimney[0], SHAPE.chimney[1]) * k;
    const c2 = kit.rr(SHAPE.chimney[0] * 0.8, SHAPE.chimney[1] * 0.9) * k;
    const a = kit.rr(-SHAPE.kink, SHAPE.kink);
    const m1 = mul(m, T(x + i * 0.46 * Math.sign(-x || 1), y, z), RZ(a));
    const m2 = mul(m1, T(0, c1, 0), RZ(-a * 2.2));
    kit.add(STACK, mul(m1, S(0.42 * k, c1 + 0.1, 0.38 * k)), c.wall, 0);
    kit.add(STACK, mul(m2, S(0.35 * k, c2, 0.31 * k)), c.wall, 0);
    if (!c.far && c.L < 3) {
      kit.add(LID, mul(m2, T(0, c2 + 0.04, 0), S(0.58 * k, 0.1, 0.48 * k)), c.trim, 0);
      kit.add(POT, mul(m2, T(0, c2 + 0.27, 0)), tone(c.L, 1.2), 0);
    }
    if (kit.r() < (c.opt.smoke ?? (c.far ? 0.08 : 0.12))) kit.smokes.push(new Vector3(0, c2 + 0.5, 0).applyMatrix4(m2));
    top = Math.max(top, y + c1 + c2);
  }
  return top;
}

/** A line in the iron of the skyline (vanes, ropes, braces): costs no triangles. */
function line(c: Ctx, m: Matrix4, a: [number, number, number], b: [number, number, number]): void {
  const p = new Vector3(...a).applyMatrix4(m);
  const q = new Vector3(...b).applyMatrix4(m);
  c.kit.twigs.push(p.x, p.y, p.z, q.x, q.y, q.z);
}

/** A weathervane on a rod at the top of m: an arrow that has swung to wherever, a little off level. */
function vane(c: Ctx, m: Matrix4, h = 0.9): void {
  if (c.far) return;
  const a = c.kit.rr(0, Math.PI);
  const dx = Math.cos(a) * 0.45;
  const dz = Math.sin(a) * 0.45;
  line(c, m, [0, 0, 0], [0, h, 0]);
  line(c, m, [-dx, h * 0.8, -dz], [dx, h * 0.86, dz]);
  line(c, m, [dx, h * 0.86, dz], [dx * 0.6, h * 0.98, dz * 0.6]);
  line(c, m, [-0.18, h * 0.55, 0], [0.18, h * 0.55, 0]);
}

/** A gable roof on a wt × dt top: ridge along the street, or end-on to it with `toStreet`. Swept where the tier can pay. */
function gableRoof(c: Ctx, m: Matrix4, wt: number, dt: number, rh: number, toStreet = false, ov?: number): void {
  const sag = c.far || c.kit.tier === 0 || c.kit.detail < 2 ? 0 : 0.1;
  if (toStreet) c.kit.add(gable(dt, wt, rh, ov, sag), mul(m, RY(Math.PI / 2)), c.roof, 0, SMOOTH);
  else c.kit.add(gable(wt, dt, rh, ov, sag), m, c.roof, 0, SMOOTH);
}

/** A witch hat on a wt × dt top, hh to its bent point. */
function hatRoof(c: Ctx, m: Matrix4, wt: number, dt: number, hh: number, bend: number): void {
  c.kit.add(hatGeo(wt + 0.3, dt + 0.3, hh, bend, c.far || c.kit.detail < 2 ? 2 : c.kit.byTier(2, 3, 4)), m, c.roof, 0, SMOOTH);
}

const KINDS: Record<HouseKind, (c: Ctx) => number> = {
  // The ordinary house of a terrace: top-heavy under a steep gable or a
  // mansard, with one or two chimneys and sometimes a bay window.
  terrace(c) {
    const { kit, hm, w, d, floors } = c;
    const h = floors * FH + 0.3;
    const top = c.far ? 1 : kit.rr(SHAPE.topHeavy[0], SHAPE.topHeavy[1]);
    const [wt, dt] = walls(c, hm, w, d, h, top);
    const rh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]);
    const steep = kit.r() < 0.62;
    let tip = h + rh;
    if (steep) gableRoof(c, mul(hm, T(0, h, 0)), wt, dt, rh);
    else {
      kit.add(frustum(wt + 0.25, dt + 0.25, 1.7, 0.62, true), mul(hm, T(0, h, 0)), c.roof, 0);
      kit.add(LID, mul(hm, T(0, h + 1.75, 0), S(wt * 0.62, 0.1, dt * 0.62)), c.wall, 0);
      tip = h + 1.8;
    }
    const n = c.far ? (kit.r() < 0.6 ? 1 : 0) : kit.r() < 0.3 ? 2 : 1;
    for (let i = 0; i < n; i++) stacks(c, hm, (i === 0 ? -1 : 1) * (wt / 2 - 0.35), h + (steep ? rh * 0.3 : 0.5), kit.rr(-0.4, 0.4));
    const shop = c.opt.shop ?? kit.r() < 0.2;
    // A bay window standing out over the street on the middle floors.
    const bay = !c.far && !shop && floors >= 3 && kit.r() < 0.3;
    const bays = Math.max(1, Math.round(w / (2.2 * K)));
    const col = Math.floor(kit.r() * bays);
    grid(c, hm, w, d, h, top, floors, { shop, bays, skip: (f, b) => bay && b === col && (f === 1 || f === 2) });
    if (bay) {
      const u = -w / 2 + (w * (col + 0.5)) / bays;
      const bm = mul(hm, T(u, FH + 0.55, d / 2 + 0.1));
      kit.add(LID, mul(bm, T(0, FH, 0), S(0.95, FH * 2 + 0.2, 0.7)), tone(c.L, 1.45), 0);
      for (const f of [0, 1]) c.slots.push({ m: bm, angle: 0, half: 0.36, u: 0, y: 0.55 + f * FH, w: 0.62, h: SHAPE.window[1] * 0.9 });
    }
    return tip;
  },
  // Narrow, leaning further than its neighbours, under a witch hat bent off true.
  leaner(c) {
    const { kit, hm, d, floors } = c;
    const w = Math.max(1.6, c.w * 0.8);
    const h = floors * FH + 0.3;
    const top = c.far ? 1 : kit.rr(1.08, 1.24);
    const [wt, dt] = walls(c, hm, w, d, h, top);
    const hh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]) * 1.6;
    hatRoof(c, mul(hm, T(0, h, 0)), wt, dt, hh, kit.rr(-0.35, 0.35));
    stacks(c, hm, (kit.r() < 0.5 ? -1 : 1) * (wt / 2 - 0.3), h + hh * 0.18, kit.rr(-0.4, 0.4), 1, 0.9);
    grid(c, hm, w, d, h, top, floors, { shop: c.opt.shop ?? kit.r() < 0.15 });
    return h + hh;
  },
  // A merchant's house, its roof end-on to the street behind a stepped gable with an attic light.
  merchant(c) {
    const { kit, hm, w, d, floors } = c;
    const h = floors * FH + 0.3;
    const top = c.far ? 1 : kit.rr(0.98, 1.08);
    const [wt, dt] = walls(c, hm, w, d, h, top);
    const rh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]) * 0.85;
    gableRoof(c, mul(hm, T(0, h, -0.1)), wt, dt, rh, true, 0.05);
    const n = c.far ? 2 : kit.byTier(2, 3, 3);
    const half = wt / 2 + 0.1;
    const run = (half - 0.42) / n;
    const rise = (rh * 1.1) / n;
    const s = new Shape();
    s.moveTo(-half, 0);
    s.lineTo(half, 0);
    for (let i = 1; i <= n; i++) {
      s.lineTo(half - (i - 1) * run, i * rise);
      s.lineTo(half - i * run, i * rise);
    }
    for (let i = n; i >= 1; i--) {
      s.lineTo(-(half - i * run), i * rise);
      s.lineTo(-(half - (i - 1) * run), i * rise);
    }
    s.closePath();
    const g = new ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
    kit.add(g, mul(hm, T(0, h, dt / 2 - 0.18)), c.wall, 0);
    g.dispose();
    if (!c.far) c.slots.push({ m: hm, angle: 0, half: dt / 2 + 0.13, u: 0, y: h + rise * 0.95, w: SHAPE.window[0] * 0.9, h: SHAPE.window[1] * 0.62 });
    stacks(c, hm, (kit.r() < 0.5 ? -1 : 1) * (wt / 2 - 0.4), h + rh * 0.2, -dt * 0.2);
    grid(c, hm, w, d, h, top, floors, { shop: c.opt.shop ?? kit.r() < 0.3 });
    return h + rh * 1.1;
  },
  // A mansard with dormers in its slope and a cluster of chimneys.
  mansard(c) {
    const { kit, hm, w, d, floors } = c;
    const h = floors * FH + 0.3;
    const top = c.far ? 1 : kit.rr(0.96, 1.12);
    const [wt, dt] = walls(c, hm, w, d, h, top);
    const mh = 2.1;
    kit.add(frustum(wt + 0.25, dt + 0.25, mh, 0.58, true), mul(hm, T(0, h, 0)), c.roof, 0);
    kit.add(LID, mul(hm, T(0, h + mh + 0.05, 0), S(wt * 0.58 + 0.1, 0.12, dt * 0.58 + 0.1)), c.trim, 0);
    if (!c.far) {
      const nd = wt > 2.6 ? 2 : 1;
      for (let i = 0; i < nd; i++) {
        const u = nd === 1 ? 0 : (i - 0.5) * wt * 0.42;
        // The slope's half depth at the dormer's sill.
        const z = ((dt + 0.25) / 2) * (1 - 0.42 * (0.35 / mh));
        const dm = mul(hm, T(u, h + 0.3, z - 0.28));
        kit.add(LID, mul(dm, T(0, 0.45, 0), S(0.72, 0.9, 0.62)), c.wall, 0);
        kit.add(gable(0.62, 0.72, 0.42, 0.07), mul(dm, T(0, 0.9, 0), RY(Math.PI / 2)), c.roof, 0);
        c.slots.push({ m: dm, angle: 0, half: 0.32, u: 0, y: 0.48, w: 0.42, h: 0.62 });
      }
    }
    stacks(c, hm, (kit.r() < 0.5 ? -1 : 1) * (wt * 0.29 - 0.3), h + mh * 0.7, -dt * 0.12, c.far ? 1 : 2 + (kit.r() < 0.4 ? 1 : 0), 0.85);
    grid(c, hm, w, d, h, top, floors, { shop: c.opt.shop ?? kit.r() < 0.2 });
    return h + mh + 0.2;
  },
  // An eight-sided turret, a little wider at the top, under a swept cap with a vane; a low lean-to behind it.
  turret(c) {
    const { kit, hm, w, d, floors } = c;
    const R = Math.min(w, 3) / 2;
    const h = floors * FH * 1.15 + 0.3;
    const top = c.far ? 1 : kit.rr(1.04, 1.14);
    const tm = mul(hm, T(0, 0, d / 2 - R));
    kit.add(new CylinderGeometry(R * top, R, h, 8, 1, true).rotateY(Math.PI / 8).translate(0, h / 2, 0), tm, c.wall, 1, SMOOTH);
    if (!c.far) kit.add(new CylinderGeometry(R * top + 0.14, R * top + 0.14, 0.16, 8, 1, true).rotateY(Math.PI / 8), mul(tm, T(0, h - 0.08, 0)), c.trim, 0, SMOOTH);
    const hh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]) * 1.15;
    const cap = mul(tm, T(0, h, 0), RZ(kit.rr(-0.07, 0.07)));
    const cg = turned([...sweep(R * top + 0.3, 0, 0, hh, 1.5, c.far || kit.detail < 2 ? 2 : kit.byTier(2, 3, 4))], 8);
    kit.add(cg, cap, c.roof, 0, SMOOTH);
    cg.dispose();
    vane(c, mul(cap, T(0, hh - 0.05, 0)));
    if (d > R * 2 + 1 && !c.far) {
      const bh = Math.max(1.6, h * 0.45);
      const bm = mul(hm, T(0, 0, -R));
      const bd = d - R * 2;
      kit.add(frustum(w * 0.86, bd, bh, 1, true), bm, c.wall);
      gableRoof(c, mul(bm, T(0, bh, 0)), w * 0.86, bd, 1.3, true, 0.1);
    }
    const ww = SHAPE.window[0] * 0.8;
    for (let f = 0; f < floors; f++) {
      const y = 1.2 + f * FH * 1.15;
      const half = R * (1 + ((top - 1) * y) / h) * Math.cos(Math.PI / 8);
      if (c.far) {
        if (kit.r() < 0.3) c.slots.push({ m: tm, angle: 0, half, u: 0, y, w: ww, h: SHAPE.window[1] * 0.8, lit: true });
      } else c.slots.push({ m: tm, angle: ([0, Math.PI / 4, -Math.PI / 4][f % 3] ?? 0) + (f % 2 && !c.opt.noBack ? Math.PI : 0), half, u: 0, y, w: ww, h: SHAPE.window[1] * 0.9 });
    }
    return h + hh;
  },
  // Jettied: each tier of storeys wider than the one below and stepping out over the street, gable end-on, top-heavy.
  jettied(c) {
    const { kit, hm, w, d, floors } = c;
    const tiers = Math.min(3, floors);
    let y = 0;
    let wi = w;
    let di = d;
    for (let i = 0; i < tiers; i++) {
      const fl = Math.floor(floors / tiers) + (i < floors % tiers ? 1 : 0);
      const th = fl * FH + (i === tiers - 1 ? 0.3 : 0);
      wi = w * (1 - 0.09 * (tiers - 1 - i));
      di = d - 0.5 + 0.25 * i;
      const tm = mul(hm, T(0, y, -0.25 + 0.125 * i + 0.25));
      kit.add(frustum(wi, di, th, 1, true), tm, c.wall);
      if (!c.far) kit.add(STACK, mul(tm, T(0, th - 0.14, 0), S(wi + 0.22, 0.14, di + 0.22)), c.trim, 0);
      grid(c, tm, wi, di, th, 1, fl, { shop: i === 0 && (c.opt.shop ?? kit.r() < 0.25) });
      y += th;
    }
    const rh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]) * 1.05;
    gableRoof(c, mul(hm, T(0, y, 0.125 * (tiers - 1))), wi, di, rh, true, 0.3);
    stacks(c, hm, (kit.r() < 0.5 ? -1 : 1) * (wi / 2 - 0.45), y + rh * 0.15, -di * 0.25);
    return y + rh;
  },
  // A warehouse: broad and plain, gable end-on, a loading door on every floor and a hoist beam out over the street.
  warehouse(c) {
    const { kit, hm, w, d } = c;
    const floors = Math.max(2, Math.round(c.floors * 0.85));
    const h = floors * FH + 0.3;
    const [wt, dt] = walls(c, hm, w, d, h, 1);
    const rh = SHAPE.roof[0] * kit.rr(0.75, 1.05);
    gableRoof(c, mul(hm, T(0, h, 0)), wt, dt, rh, true, 0.12);
    grid(c, hm, w, d, h, 1, floors, { bays: 3, skip: (_f, b) => b === 1, ww: SHAPE.window[0] * 0.8, wh: SHAPE.window[1] * 0.6 });
    if (!c.far) {
      for (let f = 0; f < floors; f++) c.slots.push({ m: hm, angle: 0, half: d / 2, u: 0, y: 0.95 + f * FH, w: 0.95, h: 1.25, lit: f === 0 ? undefined : false });
      const by = h + rh * 0.62;
      kit.box(mul(hm, T(0, by, dt / 2 + 0.55)), 0.13, 0.13, 1.5, P.iron, 0);
      line(c, hm, [0, by, dt / 2 + 1.2], [0.05, 1.9 + kit.rr(0, 1.5), dt / 2 + 1.2]);
      line(c, hm, [0, by + 0.07, dt / 2 + 1.25], [0, by + 0.75, dt / 2 + 0.2]);
    }
    if (kit.r() < 0.5) stacks(c, hm, wt / 2 - 0.4, h + 0.3, -dt * 0.3);
    return h + rh;
  },
  // Accent: a slender square tower under a very tall swept spire, a little bent, over a low nave.
  spire(c) {
    const { kit, hm, w, d, floors } = c;
    const s = Math.min(w, 2.6) * 0.8;
    const hN = Math.min(floors, 2) * FH + 0.3;
    const nd = d - s * 0.6;
    if (nd > 1.2) {
      const nm = mul(hm, T(0, 0, -d / 2 + nd / 2));
      walls(c, nm, w * 0.92, nd, hN, 1);
      gableRoof(c, mul(nm, T(0, hN, 0)), w * 0.92, nd, SHAPE.roof[0] * 1.1, true, 0.12);
      grid(c, nm, w * 0.92, nd, hN, 1, Math.min(floors, 2), { bays: 0, wh: SHAPE.window[1] * 1.3 });
    }
    const hT = c.tall * FH * 0.8;
    const tm = mul(hm, T(0, 0, d / 2 - s / 2));
    const [st] = walls(c, tm, s, s, hT, 1.06);
    const hh = Math.min(hT * 0.9, SHAPE.roof[1] * kit.rr(1.3, 1.9));
    hatRoof(c, mul(tm, T(0, hT, 0)), st, st, hh, kit.rr(-0.14, 0.14));
    if (!c.far) for (const angle of [0, Math.PI / 2, -Math.PI / 2]) c.slots.push({ m: tm, angle, half: (s / 2) * 1.05, u: 0, y: hT - 1.3, w: s * 0.34, h: 1.5, lit: false });
    grid(c, tm, s, s, hT - 2.4, 1.04, Math.max(1, Math.floor((hT - 2.4) / (FH * 1.5))), { bays: 1, ww: SHAPE.window[0] * 0.7 });
    return hT + hh;
  },
  // Accent: a skinny bell tower, top-heavy, its bell hanging in an open stage of four posts under a low cap with a vane.
  belfry(c) {
    const { kit, hm, w, d, floors } = c;
    const hB = floors * FH + 0.3;
    const [wt, dt] = walls(c, hm, w, d, hB, 1);
    gableRoof(c, mul(hm, T(0, hB, 0)), wt, dt, SHAPE.roof[0] * 0.9);
    grid(c, hm, w, d, hB, 1, floors, { skip: () => true });
    const s = Math.min(w, d) * 0.46;
    const hT = c.tall * FH * 0.95;
    const tm = mul(hm, T(kit.rr(-0.2, 0.2) * w, 0, d / 2 - s / 2 - 0.05));
    kit.add(frustum(s, s, hT, 1.18, true), tm, c.wall);
    const st = s * 1.18;
    kit.add(LID, mul(tm, T(0, hT + 0.08, 0), S(st + 0.3, 0.16, st + 0.3)), c.trim, 0);
    const open = 1.25;
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) kit.add(STACK, mul(tm, T((px * st) / 2, hT + 0.16, (pz * st) / 2), S(0.16, open, 0.16)), c.wall, 0);
    kit.add(new CylinderGeometry(0.1, st * 0.3, 0.7, 5, 1, true), mul(tm, T(0, hT + 0.75, 0), RZ(kit.rr(-0.3, 0.3))), P.iron, 0, SMOOTH);
    const cm = mul(tm, T(0, hT + 0.16 + open, 0));
    kit.add(frustum(st + 0.5, st + 0.5, 1.1, 0.04, true), cm, c.roof, 0);
    vane(c, mul(cm, T(0, 1.05, 0)), 1.1);
    for (let f = 1; f < Math.floor(hT / (FH * 1.6)); f++) c.slots.push({ m: tm, angle: f % 2 ? 0 : Math.PI / 2, half: (s / 2) * (1 + (0.18 * f * FH * 1.6) / hT), u: 0, y: f * FH * 1.6, w: SHAPE.window[0] * 0.6, h: SHAPE.window[1] * 0.9 });
    return hT + open + 1.3;
  },
  // Accent: a water tank on four stilts over a flat-roofed block.
  tank(c) {
    const { kit, hm, w, d, floors } = c;
    const hB = (floors + 1) * FH + 0.3;
    walls(c, hm, w, d, hB, 1);
    kit.add(LID, mul(hm, T(0, hB + 0.06, 0), S(w + 0.2, 0.14, d + 0.2)), c.trim, 0);
    grid(c, hm, w, d, hB, 1, floors + 1, { shop: c.opt.shop ?? kit.r() < 0.2 });
    const R = Math.min(w, d) * 0.36;
    const legs = Math.max(2, (c.tall - floors - 1) * FH * 0.55);
    const tm = mul(hm, T(kit.rr(-0.15, 0.15) * w, hB + 0.1, kit.rr(-0.1, 0.25) * d), shearXY(kit.rr(-0.06, 0.06), 0));
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      kit.add(STACK, mul(tm, T(px * R * 0.62, 0, pz * R * 0.62), S(0.09, legs, 0.09)), P.iron, 0);
      line(c, tm, [px * R * 0.62, 0.2, pz * R * 0.62], [-px * R * 0.62, legs * 0.9, pz * R * 0.62]);
    }
    const th = R * 1.7;
    const tg = turned([[0, 0], [R, 0], [R * 1.08, th], [0, th + R * 0.75]], 8);
    kit.add(tg, mul(tm, T(0, legs, 0)), c.wall, 0, SMOOTH);
    tg.dispose();
    kit.add(new CylinderGeometry(R * 1.1, R * 1.06, 0.12, 8, 1, true).rotateY(Math.PI / 8), mul(tm, T(0, legs + th * 0.55, 0)), c.trim, 0, SMOOTH);
    return hB + legs + th + R * 0.75;
  },
  // Accent: a mill, a plain low block with one great round stack that kinks on its way up.
  mill(c) {
    const { kit, hm, w, d, floors } = c;
    const hB = floors * FH + 0.3;
    const [wt, dt] = walls(c, hm, w, d, hB, 1);
    gableRoof(c, mul(hm, T(0, hB, 0)), wt, dt, SHAPE.roof[0] * 0.7, w > 2.8, 0.1);
    grid(c, hm, w, d, hB, 1, floors, { wh: SHAPE.window[1] * 1.2 });
    const R = Math.min(0.62, w * 0.2);
    const h1 = c.tall * FH * 0.62;
    const h2 = c.tall * FH * 0.5;
    const a = kit.rr(0.05, 0.13) * (kit.r() < 0.5 ? -1 : 1);
    const m1 = mul(hm, T((kit.r() < 0.5 ? -1 : 1) * (w / 2 - R - 0.1), 0, -d / 2 + R + 0.2), RZ(a * 0.4));
    const m2 = mul(m1, T(0, h1, 0), RZ(-a * 1.6));
    const sides = c.far ? 6 : 8;
    kit.add(new CylinderGeometry(R * 0.82, R, h1, sides, 1, true).translate(0, h1 / 2, 0), m1, c.wall, 0, SMOOTH);
    kit.add(new CylinderGeometry(R * 0.6, R * 0.82, h2, sides, 1, true).translate(0, h2 / 2, 0), m2, c.wall, 0, SMOOTH);
    if (!c.far) kit.add(new CylinderGeometry(R * 0.74, R * 0.7, 0.3, sides, 1, true), mul(m2, T(0, h2 - 0.15, 0)), c.trim, 0, SMOOTH);
    if (kit.r() < 0.7) kit.smokes.push(new Vector3(0, h2 + 0.5, 0).applyMatrix4(m2));
    return h1 + h2;
  },
};

export interface RowOpts extends HouseOpts {
  min?: number;
  max?: number;
  /** Leave a gap at this point (a plot, a lane, a bridge foot). */
  skip?: (x: number, z: number) => boolean;
  /** The row's z at x (it follows the river's bends). */
  zAt: (x: number) => number;
  /** True when the fronts face -z (the south bank). */
  south?: boolean;
}

/** A terrace along x from x0 to x1, broken by occasional gaps. */
export function row(kit: Kit, x0: number, x1: number, opt: RowOpts): void {
  let x = x0;
  let first = true;
  while (x < x1 - 2) {
    // Now and then a lot half as wide again: room for a warehouse or a mill.
    const w = kit.rr(SHAPE.width[0], SHAPE.width[1]) * (kit.r() < 0.12 ? 1.45 : 1);
    const cx = x + w / 2;
    const z = opt.zAt(cx);
    if (opt.skip?.(cx, z)) {
      x += 2.5;
      first = true;
      continue;
    }
    const gap = kit.r() < 0.12;
    const slope = (opt.zAt(cx + 1) - opt.zAt(cx - 1)) / 2;
    const yaw = -Math.atan(slope) + (opt.south ? Math.PI : 0);
    const fl = Math.max(2, Math.round(kit.rr(opt.min ?? 3, opt.max ?? 5.3) + (kit.r() < 0.15 ? 2 : 0)));
    const ends = opt.south ? { endL: gap, endR: first } : { endL: first, endR: gap };
    house(kit, cx, z + kit.rr(-0.8, 0.8), yaw, w, kit.rr(SHAPE.depth[0], SHAPE.depth[1]), fl, { ...opt, ...ends });
    x += w + (gap ? kit.rr(1.25, 2.5) : -0.08);
    first = gap;
  }
}

const PANE = new PlaneGeometry(1, 1).translate(0, 0.5, 0);

/**
 * A doorway in a front wall, on the ground at (x, z) facing `yaw` (0 = +z):
 * a pale stone surround, a dark door and a step; `lit` doors stand open on
 * a warm hall (a landmark's, where agents go in), and some shut ones have a
 * lit fanlight. Figures fade out in it (sim/crowd.ts, DOOR_FADE), so they
 * show going in, dark against the light. A few triangles each: quads and a box.
 */
export function doorway(kit: Kit, x: number, z: number, yaw: number, w: number, h: number, layer: number, lit: boolean): void {
  const m = mul(T(x, 0, z), RY(yaw));
  kit.add(PANE, mul(m, T(0, 0, 0.02), S(w + 0.34, h + 0.26, 1)), tone(layer, 1.9), 0);
  if (lit) {
    kit.addLit(PANE, mul(m, T(0, 0.02, 0.04), S(w, h, 1)), new Color(P.gaslight).multiplyScalar(0.85));
    kit.glow(...new Vector3(0, h * 0.55, 0.6).applyMatrix4(m).toArray(), P.gaslight, w * 2.2, 0.8, 0.15);
    kit.pool(...xzOf(m, 0, 1.2), w * 1.6, P.gaslight, 0.22);
  } else {
    kit.add(PANE, mul(m, T(0, 0.02, 0.04), S(w, h * 0.8, 1)), tone(0, 1.6), 0);
    const fan = kit.r() < 0.45;
    if (fan) kit.addLit(PANE, mul(m, T(0, 0.02 + h * 0.82, 0.04), S(w * 0.86, h * 0.16, 1)), new Color(pickWin(kit)).multiplyScalar(0.9));
    else kit.add(PANE, mul(m, T(0, 0.02 + h * 0.82, 0.04), S(w * 0.86, h * 0.16, 1)), P.darkGlass, 0);
  }
  kit.box(mul(m, T(0, 0.07, 0.3)), w + 0.4, 0.14, 0.55, tone(layer, 1.5), 0);
}

const xzOf = (m: Matrix4, x: number, z: number): [number, number] => {
  const v = new Vector3(x, 0, z).applyMatrix4(m);
  return [v.x, v.z];
};

const pickWin = (kit: Kit): string => P.win[Math.floor(kit.r() * P.win.length)] ?? P.win[0];
