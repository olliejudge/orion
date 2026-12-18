// A house in the round-3 shape language: tall and thin, top-heavy (the walls
// widen toward the top), leaning, under a steep hat (a narrow gable, a witch
// hat that ends in a curl, or a mansard), with chimneys too tall that kink
// halfway, and windows that never hang straight. It has no colour of its
// own: walls, roof and trim are tones of its depth layer.

import { CylinderGeometry, Vector3 } from "three";
import { curlGeo, FH, frustum, gable, K, Kit, LID, mul, POT, RY, RZ, S, shearXY, STACK, T } from "./kit";
import { SHAPE, tone } from "./style";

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
  /** Kept for callers of the round-2 builder; ignored. */
  wall?: number;
  roof?: number;
}

/** Builds one house with its front (+z before yaw) facing the street. Returns its height to the roof tip. */
export function house(kit: Kit, x: number, z: number, yaw: number, w: number, d: number, floors: number, opt: HouseOpts = {}): number {
  const { r } = kit;
  const L = opt.layer ?? 1;
  const sc = opt.s ?? 1;
  const wall = tone(L, kit.rr(0.8, 1.25));
  const roofC = tone(L, kit.rr(1.3, 1.7));
  const trim = tone(L, 1.9);
  const h = floors * FH + 0.3;
  const top = opt.far ? 1 : kit.rr(SHAPE.topHeavy[0], SHAPE.topHeavy[1]);
  const lean = opt.lean ?? [kit.rr(-SHAPE.lean, SHAPE.lean), kit.rr(-SHAPE.leanForward, SHAPE.leanForward)];
  const hm = mul(kit.origin ?? T(0, 0, 0), T(x, 0, z), RY(yaw + kit.rr(-SHAPE.twist, SHAPE.twist)), shearXY(lean[0], lean[1]), S(sc, sc, sc));
  kit.add(frustum(w, d, h, top, true), hm, wall);
  const wt = w * top;
  const dt = d * top;
  if (!opt.far) {
    if (L < 3) kit.add(LID, mul(hm, T(0, 0.22, 0), S(w + 0.12, 0.45, d + 0.12)), tone(L, 1.45), 0);
    kit.add(LID, mul(hm, T(0, h - 0.08, 0), S(wt + 0.25, 0.15, dt + 0.25)), trim, 0);
  }
  const kind = r();
  const rh = kit.rr(SHAPE.roof[0], SHAPE.roof[1]);
  let tip: number;
  if (kind < SHAPE.gable) {
    kit.add(gable(wt, dt, rh), mul(hm, T(0, h, 0)), roofC, 0);
    tip = h + rh;
  } else if (kind < SHAPE.gable + SHAPE.witch) {
    // The witch hat: four-sided and steep, its point bent a little off true.
    // No curl: that ornament is kept for the Crooked Hour (SHAPE.curl).
    const hh = rh * 1.35;
    const hat = mul(hm, T(0, h, 0));
    kit.add(frustum(wt + 0.3, dt + 0.3, hh * 0.8, 0.3, true), hat, roofC, 0);
    kit.add(new CylinderGeometry(0.02, 0.3 * Math.SQRT1_2, hh * 0.45, 4, 1, true).rotateY(Math.PI / 4).translate(0, hh * 0.225, 0).scale(wt + 0.3, 1, dt + 0.3), mul(hat, T(0, hh * 0.8 - 0.02, 0), RZ(kit.rr(-0.35, 0.35))), roofC, 0);
    if (!opt.far && SHAPE.curl > 0 && r() < SHAPE.curl) kit.add(curlGeo(kit.rr(1.5, 3.2), 0.1, kit.rr(0.45, 0.95)), mul(hat, T(0, hh * 1.2, 0)), roofC, 0);
    tip = h + hh * 1.25;
  } else {
    kit.add(frustum(wt + 0.25, dt + 0.25, 1.7, 0.62, true), mul(hm, T(0, h, 0)), roofC, 0);
    kit.box(mul(hm, T(0, h + 1.75, 0)), wt * 0.62, 0.1, dt * 0.62, wall, 0);
    tip = h + 1.8;
  }
  // Chimneys: too tall, too thin, kinked halfway up.
  const nst = opt.far ? (r() < 0.6 ? 1 : 0) : r() < 0.3 ? 2 : 1;
  for (let i = 0; i < nst; i++) {
    const cx = (i === 0 ? -1 : 1) * (wt / 2 - 0.35);
    const c1 = kit.rr(SHAPE.chimney[0], SHAPE.chimney[1]);
    const c2 = kit.rr(SHAPE.chimney[0] * 0.8, SHAPE.chimney[1] * 0.9);
    const cy = h + (kind < SHAPE.gable + SHAPE.witch ? rh * 0.3 : 0.5);
    const cz = kit.rr(-0.4, 0.4);
    const a = kit.rr(-SHAPE.kink, SHAPE.kink);
    const m1 = mul(hm, T(cx, cy, cz), RZ(a));
    const m2 = mul(m1, T(0, c1, 0), RZ(-a * 2.2));
    kit.add(STACK, mul(m1, S(0.42, c1 + 0.1, 0.38)), wall, 0);
    kit.add(STACK, mul(m2, S(0.35, c2, 0.31)), wall, 0);
    if (!opt.far && L < 3) {
      kit.add(LID, mul(m2, T(0, c2 + 0.04, 0), S(0.58, 0.1, 0.48)), trim, 0);
      kit.add(POT, mul(m2, T(0, c2 + 0.27, 0)), tone(L, 1.2), 0);
    }
    if (r() < (opt.smoke ?? (opt.far ? 0.08 : 0.12))) kit.smokes.push(new Vector3(0, c2 + 0.5, 0).applyMatrix4(m2));
  }
  const [ww, wh] = SHAPE.window;
  if (opt.far) {
    for (let f = 0; f < floors; f++) for (let b = 0; b < Math.max(1, Math.floor(w / (2.4 * K))); b++) if (r() < 0.24) kit.win(hm, 0, d / 2, -w / 2 + 0.6 + b * 1.2, 1.05 + f * FH, ww, wh * 0.82, true);
    return tip * sc;
  }
  const litness = opt.litness ?? (r() < 0.25 ? 0.04 : kit.rr(0.15, 0.6));
  const bays = Math.max(1, Math.round(w / (2.2 * K)));
  const shop = opt.shop ?? r() < 0.2;
  // A face's half-depth at height y, as the walls widen toward the top.
  const at = (half: number, y: number): number => half * (1 + ((top - 1) * y) / h);
  const faces: [number, number, number, number][] = [
    [0, d / 2, w, bays],
    [Math.PI, d / 2, w, opt.noBack ? 0 : bays],
    [Math.PI / 2, w / 2, d, opt.endL ? 3 : 0],
    [-Math.PI / 2, w / 2, d, opt.endR ? 3 : 0],
  ];
  for (const [ang, half, span, nb] of faces) {
    for (let f = 0; f < floors; f++) {
      if (f === 0 && shop && ang === 0) {
        kit.win(hm, 0, at(half, 1), 0, 0.98, w - 0.65, 1.15, true, true);
        kit.box(mul(hm, T(0, 1.72, at(half, 1.7) + 0.12)), w - 0.2, 0.25, 0.25, tone(L, 1.6), 0);
        continue;
      }
      for (let b = 0; b < nb; b++) {
        const y = 1.08 + f * FH;
        const u = (-span / 2 + (span * (b + 0.5)) / nb) * (1 + ((top - 1) * y) / h);
        kit.win(hm, ang, at(half, y + 0.45), u, y, ww, f === floors - 1 ? wh * 0.72 : wh, r() < litness);
      }
    }
  }
  return tip * sc;
}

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
    const w = kit.rr(SHAPE.width[0], SHAPE.width[1]);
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
