// A house: narrow, tall, crooked, every detail baked into the merged mesh.
// Gable, mansard or hipped roofs; chimney stacks with pots carry most of the
// skyline; dormers, bay windows and shopfronts near the camera's usual
// distance. Far houses are silhouettes with a scatter of lit windows.

import { Vector3, type Matrix4 } from "three";
import { FH, frustum, gable, K, Kit, mul, POT, RY, RZ, shearXY, T } from "./kit";
import { P, SHAPE } from "./style";

export interface HouseOpts {
  far?: boolean;
  shop?: boolean;
  /** Windows on the left / right end walls (exposed ends of a terrace). */
  endL?: boolean;
  endR?: boolean;
  /** Chance each window is lit; drawn per house when absent. */
  litness?: number;
  /** Fixed wall colour index. */
  wall?: number;
  roof?: number;
  /** Lean override, radians. */
  lean?: number;
  /** Smoke chance per stack. */
  smoke?: number;
  /** Skip the back windows (a face nobody sees). */
  noBack?: boolean;
}

/** Builds one house with its front (+z before yaw) facing the street. Returns its roof height. */
export function house(kit: Kit, x: number, z: number, yaw: number, w: number, d: number, floors: number, opt: HouseOpts = {}): number {
  const { r } = kit;
  const h = floors * FH + 0.3;
  const wall = opt.wall !== undefined ? (P.walls[opt.wall % P.walls.length] ?? P.walls[0]) : kit.pick(P.walls);
  const roofC = opt.roof !== undefined ? (P.roofs[opt.roof % P.roofs.length] ?? P.roofs[0]) : kit.pick(P.roofs);
  const hm = mul(kit.origin ?? T(0, 0, 0), T(x, 0, z), RY(yaw + kit.rr(-SHAPE.twist, SHAPE.twist)), shearXY(opt.lean ?? kit.rr(-SHAPE.lean, SHAPE.lean), kit.rr(-SHAPE.lean * 0.6, SHAPE.lean * 0.6)));
  kit.box(mul(hm, T(0, h / 2, 0)), w, h, d, wall);
  if (!opt.far) {
    if (kit.detail >= 2) kit.box(mul(hm, T(0, 0.22, 0)), w + 0.12, 0.45, d + 0.12, P.stone, 0);
    kit.box(mul(hm, T(0, h - 0.08, 0)), w + 0.2, 0.15, d + 0.2, P.trim, 0);
  }
  const kind = r();
  const rh = d * kit.rr(SHAPE.pitch[0], SHAPE.pitch[1]);
  let top: number;
  if (kind < SHAPE.gable) {
    kit.add(gable(w, d, rh), mul(hm, T(0, h, 0)), roofC, 0);
    top = h + rh;
  } else if (kind < SHAPE.gable + SHAPE.mansard) {
    kit.add(frustum(w + 0.25, d + 0.25, 1.7, 0.62), mul(hm, T(0, h, 0)), roofC, 0);
    top = h + 1.8;
  } else {
    kit.add(frustum(w + 0.25, d + 0.25, rh * 1.15, 0.04), mul(hm, T(0, h, 0)), roofC, 0);
    top = h + rh * 0.6;
  }
  // Chimney stacks with pots: tall and slightly bent.
  const nst = opt.far ? (r() < 0.6 ? 1 : 0) : r() < 0.55 ? 2 : 1;
  for (let i = 0; i < nst; i++) {
    const cx = (i === 0 ? -1 : i === 1 ? 1 : 0) * (w / 2 - 0.38);
    const ch = kit.rr(SHAPE.chimney[0], SHAPE.chimney[1]);
    const cy = kind < SHAPE.gable ? h + rh * 0.45 : h + 0.6;
    const cz = kit.rr(-0.3, 0.3);
    const cm = mul(hm, T(cx, cy, cz), RZ(kit.rr(-0.05, 0.05)));
    kit.box(mul(cm, T(0, ch / 2, 0)), 0.52, ch, 0.4, wall, 0);
    if (!opt.far) {
      kit.box(mul(cm, T(0, ch + 0.04, 0)), 0.65, 0.1, 0.5, P.trim, 0);
      const np = 1 + Math.floor(r() * 2.2);
      for (let p = 0; p < np; p++) kit.add(POT, mul(cm, T((p - (np - 1) / 2) * 0.18, ch + 0.27, 0)), P.pots, 0);
    }
    if (r() < (opt.smoke ?? (opt.far ? 0.08 : 0.12))) kit.smokes.push(new Vector3(cx, cy + ch + 0.5, cz).applyMatrix4(hm));
  }
  if (opt.far) {
    for (let f = 0; f < floors; f++) for (let b = 0; b < Math.floor(w / 1.2); b++) if (r() < 0.3) kit.win(hm, 0, d / 2, -w / 2 + 0.6 + b * 1.2, 1.05 + f * FH, 0.5, 0.75, true);
    return top;
  }
  const litness = opt.litness ?? (r() < 0.2 ? 0.05 : kit.rr(0.2, 0.75));
  const bays = Math.max(2, Math.round(w / (2.3 * K)));
  const shop = opt.shop ?? r() < 0.22;
  const faces: [number, number, number, number][] = [
    [0, d / 2, w, bays],
    [Math.PI, d / 2, w, opt.noBack ? 0 : bays],
    [Math.PI / 2, w / 2, d, opt.endL ? 3 : 0],
    [-Math.PI / 2, w / 2, d, opt.endR ? 3 : 0],
  ];
  for (const [ang, half, span, nb] of faces) {
    for (let f = 0; f < floors; f++) {
      if (f === 0 && shop && ang === 0) {
        kit.win(hm, 0, half, 0, 0.98, w - 0.75, 1.15, true, true);
        kit.box(mul(hm, T(0, 1.72, half + 0.12)), w - 0.25, 0.28, 0.25, kit.pick(["#3a1f1c", "#1f3330", "#2c2a1c"]), 0);
        continue;
      }
      for (let b = 0; b < nb; b++) {
        const u = -span / 2 + (span * (b + 0.5)) / nb;
        kit.win(hm, ang, half, u, 1.08 + f * FH, f === 0 ? 0.58 : 0.5, f === floors - 1 ? 0.68 : 0.88, r() < litness);
      }
    }
  }
  if (kind < SHAPE.gable && r() < 0.45) dormer(kit, hm, w, d, h, rh, wall, roofC);
  if (r() < 0.25 && floors > 1) bay(kit, hm, w, d, floors, wall, roofC);
  return top;
}

function dormer(kit: Kit, hm: Matrix4, w: number, d: number, h: number, rh: number, wall: string, roofC: string): void {
  const dm = mul(hm, T(kit.rr(-w / 5, w / 5), h + rh * 0.22, d * 0.3));
  kit.box(mul(dm, T(0, 0.38, 0)), 0.75, 0.75, 0.8, wall, 0);
  kit.add(gable(0.8, 0.75, 0.45, 0.08), mul(dm, T(0, 0.75, 0), RY(Math.PI / 2)), roofC, 0);
  kit.win(dm, 0, 0.42, 0, 0.4, 0.45, 0.5, kit.r() < 0.5);
}

function bay(kit: Kit, hm: Matrix4, w: number, d: number, floors: number, wall: string, roofC: string): void {
  const bw = w * 0.5;
  const bh = FH * Math.min(2, floors - 1);
  const bm = mul(hm, T(kit.rr(-w / 6, w / 6), 1.7 + bh / 2, d / 2 + 0.22));
  kit.box(bm, bw, bh, 0.45, wall, 0);
  kit.add(frustum(bw + 0.15, 0.6, 0.35, 0.5), mul(bm, T(0, bh / 2, 0)), roofC, 0);
  kit.win(bm, 0, 0.23, 0, 0, bw - 0.35, bh - 0.6, kit.r() < 0.7);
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
      x += 3;
      first = true;
      continue;
    }
    const gap = kit.r() < 0.1;
    const slope = (opt.zAt(cx + 1) - opt.zAt(cx - 1)) / 2;
    const yaw = -Math.atan(slope) + (opt.south ? Math.PI : 0);
    const fl = Math.max(2, Math.round(kit.rr(opt.min ?? 3, opt.max ?? 5.3)));
    const ends = opt.south ? { endL: gap, endR: first } : { endL: first, endR: gap };
    house(kit, cx, z + kit.rr(-0.3, 0.3), yaw, w, kit.rr(SHAPE.depth[0], SHAPE.depth[1]), fl, { ...opt, ...ends });
    x += w + (gap ? kit.rr(1.5, 2.5) : 0.01);
    first = gap;
  }
}
