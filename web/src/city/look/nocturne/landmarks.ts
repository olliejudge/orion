// The landmarks: one per project, about fifteen silhouettes that should read
// from across the river as remembered rather than real (too tall, crooked,
// details exaggerated). Built from the kit's primitives into the merged
// city; their lights are painted glows. Local +z faces the river.

import { BoxGeometry, BufferGeometry, CircleGeometry, Color, ConeGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Matrix4, Quaternion, Shape, ShapeGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Archetype } from "../../plan/landmarks";
import { RIVER } from "../../plan/layout";
import { house } from "./houses";
import { BOX, FH, frustum, gable, Kit, mul, RX, RY, RZ, S, shearXY, T } from "./kit";
import { P } from "./style";

export interface LandmarkInfo {
  /** Highest point, for bursts and the label anchor (world). */
  top: Vector3;
  /** Where the landmark flares on events (world). */
  beacon: Vector3;
}

const warm = (k: number): Color => new Color(P.win[0]).multiplyScalar(k);
const DARK = "#2a3336";

type Builder = (kit: Kit, m: Matrix4) => { top: number; beacon: Vector3 };

const cyl = (rt: number, rb: number, h: number, seg = 8): CylinderGeometry => new CylinderGeometry(rt, rb, h, seg).translate(0, h / 2, 0) as CylinderGeometry;
const cone = (r: number, h: number, seg = 4): ConeGeometry => new ConeGeometry(r, h, seg).translate(0, h / 2, 0) as ConeGeometry;

/** A row of tall lit windows on a face. */
function windows(kit: Kit, m: Matrix4, half: number, span: number, n: number, y: number, ww: number, wh: number, lit = 0.7, angle = 0): void {
  for (let i = 0; i < n; i++) kit.win(m, angle, half, -span / 2 + (span * (i + 0.5)) / n, y, ww, wh, kit.r() < lit);
}

const lathe = (pts: [number, number][], seg = 10): LatheGeometry => new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), seg);
/** An onion dome, radius r and height h, base at y = 0. */
const onion = (r: number, h: number, seg = 10): LatheGeometry =>
  lathe(
    [
      [0, 0],
      [r * 0.8, 0],
      [r, h * 0.18],
      [r * 0.92, h * 0.42],
      [r * 0.55, h * 0.66],
      [r * 0.18, h * 0.84],
      [r * 0.06, h],
      [0, h],
    ].map(([x, y]) => [x ?? 0, y ?? 0] as [number, number]),
    seg,
  );
/** A ribbed dome: a hemisphere stretched upward, faceted. */
const dome = (r: number, h: number, seg = 12): LatheGeometry =>
  lathe(
    Array.from({ length: 7 }, (_, i) => {
      const a = (i / 6) * (Math.PI / 2);
      return [Math.cos(a) * r, Math.sin(a) * h] as [number, number];
    }),
    seg,
  );

/**
 * A spire that curls as it rises: tapered segments, each bent a little more
 * than the last (the shape language's "curling spires"). Returns the tip in
 * the frame `m`.
 */
function curl(kit: Kit, m: Matrix4, r0: number, h: number, bend: number, hex: string, segs = 7, sides = 4): Vector3 {
  const L = h / segs;
  const p = new Vector3();
  let a = 0;
  for (let i = 0; i < segs; i++) {
    const rb = r0 * (1 - i / segs);
    const rt = r0 * (1 - (i + 1) / segs);
    const g = new CylinderGeometry(Math.max(rt, 0.015), rb, L * 1.04, sides).translate(0, L / 2, 0);
    kit.add(g, mul(m, T(p.x, p.y, 0), RZ(-a)), hex, 0);
    p.x += Math.sin(a) * L;
    p.y += Math.cos(a) * L;
    a += bend * ((i + 1) / segs) ** 2;
  }
  return p;
}

/** A weathervane: a rod, a crossbar and an arrow plate. */
function vane(kit: Kit, m: Matrix4, s = 1): void {
  kit.box(mul(m, T(0, 0.9 * s, 0)), 0.06 * s, 1.8 * s, 0.06 * s, P.iron, 0);
  kit.box(mul(m, T(0, 1.2 * s, 0)), 1.0 * s, 0.05 * s, 0.05 * s, P.iron, 0);
  kit.box(mul(m, T(0.2 * s, 1.7 * s, 0), RZ(0.1)), 1.3 * s, 0.07 * s, 0.05 * s, P.iron, 0);
  kit.box(mul(m, T(-0.35 * s, 1.75 * s, 0)), 0.35 * s, 0.35 * s, 0.04 * s, P.iron, 0);
}

/** A flagpole with a flag streaming toward +x. */
function flag(kit: Kit, m: Matrix4, h: number, hex = "#3a2226"): void {
  kit.add(cyl(0.05, 0.08, h, 4), m, P.iron, 0);
  const f = new Shape();
  f.moveTo(0, 0);
  f.quadraticCurveTo(1.1, 0.35, 2.2, -0.1);
  f.lineTo(2.0, -1.1);
  f.quadraticCurveTo(1.0, -0.7, 0, -1.2);
  f.closePath();
  const g = new ExtrudeGeometry(f, { depth: 0.04, bevelEnabled: false, curveSegments: 3 });
  kit.add(g, mul(m, T(0.05, h - 0.1, 0)), hex, 0);
  g.dispose();
}

// Every landmark is drawn silhouette-first: it must read as a black shape
// 64 px high against the sky, no two alike, with one exaggeration each and
// one light of its own (the neighbourhood's status light). None is a copy of
// a real building. Sizes are world units (a storey is about 1.6).
const BUILDERS: Record<Archetype, Builder> = {
  // A slim square shaft that leans and tapers, a round clock drum far wider
  // than the shaft it sits on, an open bell lantern, a bulb dome and a
  // needle spire that curls at the tip. The clock is too big for its tower.
  clockTower(kit, m) {
    const tm = mul(m, shearXY(0.024, -0.01));
    kit.add(frustum(7.2, 7.2, 2.2, 0.82), tm, P.stone, 0);
    kit.add(frustum(4.6, 4.6, 22, 0.74), mul(tm, T(0, 2.2, 0)), DARK);
    for (const y of [7, 13.5, 19]) kit.add(frustum(4.9 - y * 0.05, 4.9 - y * 0.05, 0.35, 0.95), mul(tm, T(0, y, 0)), P.trim, 0);
    for (let f = 0; f < 3; f++) for (let a = 0; a < 4; a++) kit.win(tm, (a * Math.PI) / 2, 2.2 - f * 0.22, 0, 5 + f * 6, 0.45, 2.2, kit.r() < 0.5);
    // Corbels flaring out to carry the drum.
    kit.add(frustum(3.5, 3.5, 1.6, 2.1), mul(tm, T(0, 24.2, 0)), P.trim, 0);
    kit.add(cyl(4.2, 4.2, 5.8, 16), mul(tm, T(0, 25.8, 0)), "#2c3538", 0);
    kit.add(cyl(4.5, 4.4, 0.45, 16), mul(tm, T(0, 25.6, 0)), P.trim, 0);
    kit.add(cyl(4.55, 4.55, 0.5, 16), mul(tm, T(0, 31.6, 0)), P.trim, 0);
    for (let a = 0; a < 4; a++) {
      const big = a % 2 === 0;
      const fm = mul(tm, RY((a * Math.PI) / 2), T(0, 28.7, 4.05 + (big ? 0.12 : 0)));
      const r = big ? 2.55 : 1.6;
      kit.add(cyl(r + 0.25, r + 0.25, 0.2, 24).rotateX(Math.PI / 2), mul(fm, T(0, 0, -0.05)), P.iron, 0);
      kit.addLit(new CircleGeometry(r, 24), mul(fm, T(0, 0, 0.06)), new Color(1.55, 1.38, 1.0));
      kit.box(mul(fm, T(0.35 * r, 0.25 * r, 0.12), RZ(-0.95)), 0.13 * r, 0.75 * r, 0.04, P.iron, 0);
      kit.box(mul(fm, T(-0.15 * r, 0.33 * r, 0.14), RZ(0.42)), 0.09 * r, 0.95 * r, 0.04, P.iron, 0);
    }
    // Open bell lantern, lit from inside.
    kit.addLit(cyl(1.9, 1.9, 3.2, 8), mul(tm, T(0, 32.1, 0)), warm(1.5));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2.35, 33.7, Math.cos(a) * 2.35), RY(a)), 0.42, 3.2, 0.42, DARK, 0);
    }
    kit.add(cyl(2.9, 2.6, 0.45, 12), mul(tm, T(0, 35.3, 0)), P.trim, 0);
    kit.add(onion(2.7, 5.2, 12), mul(tm, T(0, 35.7, 0)), P.roofs[1], 0);
    const tip = curl(kit, mul(tm, T(0, 40.6, 0)), 0.5, 10, 0.9, P.roofs[2], 8, 6);
    vane(kit, mul(tm, T(tip.x, 40.6 + tip.y, 0)), 0.9);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      curl(kit, mul(tm, T(Math.sin(a) * 2.6, 24.2, Math.cos(a) * 2.6)), 0.32, 3.2, i % 2 ? 0.7 : -0.7, P.roofs[2], 4);
    }
    kit.glow(...at(tm, 0, 33.6, 0), P.win[2], 7, 1.2, 0.2);
    return { top: 52, beacon: new Vector3(0, 28.7, 4.3) };
  },
  tallShip(kit, m) {
    const sm = mul(m, T(0, RIVER.waterY, 0), RY(Math.PI / 2));
    const hull = new Shape();
    hull.moveTo(-11, 2.6);
    hull.lineTo(-9.5, 0);
    hull.quadraticCurveTo(0, -1.4, 10, 0);
    hull.lineTo(13, 2.2);
    hull.lineTo(9, 2.4);
    hull.lineTo(-8, 2.4);
    hull.lineTo(-8.5, 3.6);
    hull.lineTo(-11.5, 3.8);
    hull.closePath();
    const hg = new ExtrudeGeometry(hull, { depth: 4.6, bevelEnabled: false, curveSegments: 6 });
    hg.translate(0, 0, -2.3);
    kit.add(hg, sm, "#15130f", 0);
    hg.dispose();
    for (const [x, h] of [[-5, 17], [1.5, 21], [7.5, 15]] as const) {
      kit.add(cyl(0.12, 0.2, h, 5), mul(sm, T(x, 2.4, 0)), P.iron, 0);
      for (let y = 0; y < 3; y++) {
        const yy = 2.4 + h * (0.42 + y * 0.22);
        const span = 7.5 - y * 1.8;
        kit.box(mul(sm, T(x, yy, 0)), 0.14, 0.14, span, P.iron, 0);
        kit.box(mul(sm, T(x + 0.15, yy - h * 0.1, 0)), 0.06, h * 0.19, span * 0.92, "#8d9a80", 0);
      }
      kit.twigs.push(...lineTo(sm, [x, 2.4 + h, 0], [x + (x < 0 ? -6 : 5.5), 2.6, 0]));
    }
    kit.twigs.push(...lineTo(sm, [7.5, 17, 0], [13.5, 3, 0]), ...lineTo(sm, [-5, 19, 0], [1.5, 23, 0]));
    windows(kit, mul(sm, RY(Math.PI / 2)), 2.32, 12, 6, 1.6, 0.35, 0.35, 0.8);
    kit.glow(...at(sm, -10.8, 4.6, 0), P.win[0], 4.5, 2.6, 0.4);
    kit.glow(...at(sm, 1.5, 22, 0), P.seaGlass, 2.5, 2.4, 0.2);
    return { top: 24, beacon: new Vector3(0, RIVER.waterY + 22, 1.5) };
  },
  // Stands on its own pier at the river's edge: thin, tall and leaning, with
  // a lantern room far too big for it. No beam; the lantern pulses.
  lighthouse(kit, m) {
    kit.add(cyl(3.6, 4.2, 1.2 - RIVER.waterY, 10), mul(m, T(0, RIVER.waterY - 0.5, 0)), P.quay, 0);
    kit.add(cyl(3.7, 3.7, 0.3, 10), mul(m, T(0, 0.7, 0)), P.stone, 0);
    const tm = mul(m, T(0, 1, 0), shearXY(-0.045, 0.015));
    kit.add(lathe([[0, 0], [2.3, 0], [2.1, 4], [1.6, 13], [1.25, 21], [1.35, 22], [0, 22]], 10), tm, "#26303a");
    for (const y of [5, 10, 15]) kit.add(cyl(2.25 - y * 0.05, 2.3 - y * 0.05, 0.9, 10), mul(tm, T(0, y, 0)), "#3a3236", 0);
    for (let i = 0; i < 4; i++) kit.win(tm, 0.4 + i * 1.7, 1.95 - i * 0.18, 0, 3 + i * 4.5, 0.35, 0.9, i % 2 === 0);
    // A bulging gallery on brackets, then the oversized lantern room.
    kit.add(lathe([[1.2, 0], [2.6, 0.9], [2.7, 1.2], [0, 1.2]], 12), mul(tm, T(0, 21.6, 0)), P.trim, 0);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2.6, 23.3, Math.cos(a) * 2.6)), 0.06, 1, 0.06, P.iron, 0);
    }
    kit.add(new TorusGeometry(2.6, 0.05, 3, 16).rotateX(Math.PI / 2), mul(tm, T(0, 23.8, 0)), P.iron, 0);
    kit.addLit(cyl(1.85, 1.85, 3.6, 10), mul(tm, T(0, 22.8, 0)), warm(2.3));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 1.9, 24.6, Math.cos(a) * 1.9)), 0.16, 3.6, 0.16, P.iron, 0);
    }
    kit.add(lathe([[2.3, 0], [1.6, 0.9], [0.5, 2.3], [0.12, 3.6], [0, 3.8]], 10), mul(tm, T(0, 26.4, 0)), P.roofs[0], 0);
    kit.add(new SphereGeometry(0.32, 6, 4), mul(tm, T(0, 30.4, 0)), P.iron, 0);
    vane(kit, mul(tm, T(0, 30.6, 0)), 0.8);
    // The keeper's hut huddled at the foot.
    kit.box(mul(m, T(-3.4, 2.2, -1.2), RY(0.3)), 2.8, 2.4, 2.4, P.walls[3] ?? DARK);
    kit.add(gable(2.8, 2.4, 1.6), mul(m, T(-3.4, 3.4, -1.2), RY(0.3)), P.roofs[2], 0);
    kit.win(mul(m, T(-3.4, 0, -1.2), RY(0.3)), 0, 1.2, 0, 2.6, 0.6, 0.7, true);
    kit.glow(...at(tm, 0, 24.6, 0), P.gaslight, 10, 2.4, 0.3);
    return { top: 32, beacon: new Vector3(0, 25, 0) };
  },
  // A squat drum under a dome far too big for it, its shutter open and a
  // telescope so long it pokes out like a cannon toward the moon.
  observatory(kit, m) {
    kit.add(cyl(5.6, 6.0, 1.0, 12), m, P.stone, 0);
    kit.add(cyl(4.8, 5.0, 4.6, 12), mul(m, T(0, 1, 0)), "#262b2a");
    for (let i = 0; i < 8; i++) kit.win(m, (i / 8) * Math.PI * 2, 4.75, 0, 3.2, 0.5, 1.6, kit.r() < 0.6);
    kit.add(cyl(5.4, 5.3, 0.4, 16), mul(m, T(0, 5.6, 0)), P.trim, 0);
    const dm = mul(m, T(0, 6, 0));
    kit.add(dome(5.6, 6.2, 16), dm, "#34403f", 0);
    // The open shutter: a lit slit running up the dome.
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * (Math.PI / 2);
      kit.addLit(BOX, mul(dm, RY(-0.35), T(0, Math.sin(a) * 6.1, Math.cos(a) * 5.55), RX(-a), S(0.95, 1.25, 0.05)), warm(1.6));
    }
    const tel = mul(dm, RY(-0.35), T(0, 4.6, 2.4), RX(-0.82));
    kit.add(cyl(0.55, 0.75, 13, 8), mul(tel, T(0, -2, 0)), P.iron, 0);
    kit.add(cyl(0.8, 0.8, 0.6, 8), mul(tel, T(0, 10.4, 0)), P.trim, 0);
    kit.add(cyl(0.18, 0.18, 2.2, 5), mul(tel, T(0.8, 6, 0)), P.iron, 0);
    // A thin weather mast with cups, off to one side.
    kit.box(mul(m, T(5.6, 6, -3)), 1.2, 12, 1.2, DARK);
    kit.add(cone(1.0, 2.4, 4), mul(m, T(5.6, 12, -3), RY(Math.PI / 4)), P.roofs[0], 0);
    kit.box(mul(m, T(5.6, 16, -3)), 0.08, 4, 0.08, P.iron, 0);
    for (let i = 0; i < 4; i++) kit.box(mul(m, T(5.6, 17.6, -3), RY((i * Math.PI) / 2), T(0.6, 0, 0)), 1.2, 0.05, 0.05, P.iron, 0);
    kit.glow(...at(tel, 0, 10.6, 0), P.win[3], 3.5, 2.2, 0.2);
    return { top: 22, beacon: new Vector3(0, 10, 2) };
  },
  // A long shed with a sawtooth roof and three chimneys of absurd height,
  // each bent its own way; the furnace door glows.
  foundry(kit, m) {
    kit.box(mul(m, T(0, 3, 0)), 15, 6, 8, "#231f22");
    const tooth = new Shape();
    tooth.moveTo(-4.2, 0);
    tooth.lineTo(4.2, 0);
    tooth.lineTo(4.2, 2.6);
    tooth.closePath();
    const tg = new ExtrudeGeometry(tooth, { depth: 3.6, bevelEnabled: false });
    for (let i = 0; i < 4; i++) kit.add(tg, mul(m, T(-7.2 + i * 3.6, 6, 0), RY(-Math.PI / 2)), P.roofs[3], 0);
    tg.dispose();
    for (let i = 0; i < 4; i++) kit.addLit(BOX, mul(m, T(-5.4 + i * 3.6, 7.3, 0), RY(Math.PI / 2), S(7.6, 2.1, 0.05)), new Color(P.furnace).multiplyScalar(0.7));
    for (const [x, z, h, kx, rb] of [[-5.5, -2.6, 25, 0.02, 1.3], [0.5, -2.8, 33, -0.012, 1.5], [5.8, -2.4, 20, 0.035, 1.1]] as const) {
      const cm = mul(m, T(x, 0, z), shearXY(kx, 0.006));
      kit.add(cyl(rb * 0.55, rb, h, 8), cm, "#1a2024", 0);
      for (const y of [h * 0.55, h - 0.6]) kit.add(cyl(rb * 0.72, rb * 0.72, 0.6, 8), mul(cm, T(0, y, 0)), P.trim, 0);
      kit.smokes.push(at(cm, 0, h + 0.5, 0, true), at(cm, 0, h + 0.5, 0, true));
    }
    const door = new Shape();
    door.moveTo(-1.8, 0);
    door.lineTo(1.8, 0);
    door.lineTo(1.8, 2.6);
    door.quadraticCurveTo(0, 4.4, -1.8, 2.6);
    door.closePath();
    kit.addLit(new ShapeGeometry(door, 6), mul(m, T(0, 0, 4.03)), new Color(P.furnace).multiplyScalar(2.6));
    windows(kit, m, 4.01, 12, 6, 4.4, 0.7, 1.4, 0.8);
    kit.glow(...at(m, 0, 1.8, 4.8), P.furnace, 8, 1.8, 0.6);
    kit.pool(...xz(m, 0, 6.5), 7, P.furnace, 0.45);
    return { top: 33, beacon: new Vector3(0, 2, 4.4) };
  },
  // A gasholder: a lattice of crooked columns around a bell, pure silhouette.
  gasworks(kit, m) {
    const R = 7.5;
    const N = 14;
    const H = 17;
    kit.add(cyl(R - 0.6, R - 0.6, 8, 24), m, "#1a2226");
    kit.add(dome(R - 0.6, 1.4, 24), mul(m, T(0, 8, 0)), "#222b2e", 0);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      kit.add(cyl(0.16, 0.26, H, 5), mul(m, T(Math.cos(a) * R, 0, Math.sin(a) * R), shearXY(kit.rr(-0.012, 0.012), kit.rr(-0.012, 0.012))), P.iron, 0);
      const b = ((i + 1) / N) * Math.PI * 2;
      for (const [y0, y1] of [[5.6, 11.2], [11.2, 5.6]] as const) kit.twigs.push(...lineTo(m, [Math.cos(a) * R, y0, Math.sin(a) * R], [Math.cos(b) * R, y1, Math.sin(b) * R]));
    }
    for (const y of [5.6, 11.2, H]) kit.add(new TorusGeometry(R, 0.14, 3, N).rotateX(Math.PI / 2), mul(m, T(0, y, 0)), P.iron, 0);
    kit.glow(...at(m, R, H + 0.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    kit.glow(...at(m, -R, H + 0.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    return { top: H + 0.5, beacon: new Vector3(0, 9, 0) };
  },
  // The crooked bookshop: six jettied storeys, each wider and leaning further
  // than the one below, top-heavy, with a chimney that curls.
  bookshop(kit, m) {
    let y = 0;
    let x = 0;
    for (let f = 0; f < 6; f++) {
      const w = 4.2 + f * 0.45;
      const fm = mul(m, T(x, y, f * 0.15), RZ(-0.035 * f));
      kit.box(mul(fm, T(0, FH * 0.6, 0)), w, FH * 1.2, 4.6 + f * 0.3, P.walls[(f * 3) % 7] ?? DARK);
      kit.box(mul(fm, T(0, FH * 1.2, 0)), w + 0.3, 0.12, 4.9 + f * 0.3, P.trim, 0);
      windows(kit, fm, 2.32 + f * 0.15, w - 1, 2, FH * 0.65, 0.6, 0.9, 0.75);
      y += FH * 1.2;
      x += 0.32 + f * 0.06;
    }
    const roof = mul(m, T(x, y, 0.9), RZ(-0.24));
    kit.add(gable(7, 6.6, 4.6), roof, P.roofs[1], 0);
    curl(kit, mul(roof, T(-2.2, 1.2, -1)), 0.5, 6, -1.1, P.walls[4] ?? DARK, 5);
    kit.addLit(BOX, mul(m, T(0, 1, 2.45), S(3, 1.5, 0.5)), warm(2.6));
    kit.box(mul(m, T(2.4, 3, 2.7)), 0.1, 0.1, 1.4, P.iron, 0);
    kit.addLit(BOX, mul(m, T(2.4, 2.5, 3.3), S(1.1, 0.7, 0.06)), warm(1.4));
    kit.pool(...xz(m, 0, 4), 4, P.win[0], 0.5);
    return { top: y + 4.6, beacon: new Vector3(0, 1.2, 2.7) };
  },
  // A tall narrow press with a stepped gable to the river, a round lit
  // window in the gable and a water tank on stilts above the roof.
  printingHouse(kit, m) {
    kit.box(mul(m, T(0, 6.5, 0)), 8, 13, 7, "#262b2a");
    const g = new Shape();
    const steps = [[-4, 0], [-4, 1.6], [-3.1, 1.6], [-3.1, 3.2], [-2.1, 3.2], [-2.1, 4.8], [-1.1, 4.8], [-1.1, 6.6], [1.1, 6.6], [1.1, 4.8], [2.1, 4.8], [2.1, 3.2], [3.1, 3.2], [3.1, 1.6], [4, 1.6], [4, 0]] as const;
    g.moveTo(steps[0][0], steps[0][1]);
    for (const [px, py] of steps.slice(1)) g.lineTo(px, py);
    g.closePath();
    const gg = new ExtrudeGeometry(g, { depth: 0.6, bevelEnabled: false });
    kit.add(gg, mul(m, T(0, 13, 2.9)), "#2b2d30", 0);
    kit.add(gg, mul(m, T(0, 13, -3.5)), "#2b2d30", 0);
    gg.dispose();
    kit.add(gable(6.4, 7.6, 6.2, 0.1), mul(m, T(0, 13, -0.3), RY(Math.PI / 2)), P.roofs[2], 0);
    kit.add(cyl(1.5, 1.5, 0.2, 16).rotateX(Math.PI / 2), mul(m, T(0, 15.6, 3.55)), P.trim, 0);
    kit.addLit(new CircleGeometry(1.3, 16), mul(m, T(0, 15.6, 3.66)), warm(2));
    for (let f = 0; f < 4; f++) windows(kit, m, 3.51, 7, 4, 1.8 + f * 2.9, 0.8, 1.7, 0.7);
    kit.addLit(BOX, mul(m, T(0, 0.9, 3.55), S(5, 1.6, 0.1)), warm(2.4));
    // Water tank on stilts.
    const wt = mul(m, T(-1.6, 17.5, -1.8));
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) kit.box(mul(wt, T(sx * 1.1, 1.4, sz * 1.1)), 0.14, 2.8, 0.14, P.iron, 0);
    kit.add(cyl(1.5, 1.5, 2.6, 10), mul(wt, T(0, 2.8, 0)), "#1d2427", 0);
    kit.add(cone(1.7, 1.3, 10), mul(wt, T(0, 5.4, 0)), P.roofs[0], 0);
    kit.smokes.push(at(m, 2.4, 20.5, -2, true));
    kit.add(cyl(0.5, 0.6, 5, 6), mul(m, T(2.4, 15.5, -2)), "#1a2024", 0);
    return { top: 24, beacon: new Vector3(0, 15.6, 3.8) };
  },
  // A small office under a mansard with a lattice mast twice its height,
  // crossarms of insulators, and wires slung off across the rooftops.
  telegraphOffice(kit, m) {
    kit.box(mul(m, T(0, 4, 0)), 8, 8, 6, "#232831");
    kit.add(frustum(8.4, 6.4, 3, 0.55), mul(m, T(0, 8, 0)), P.roofs[0], 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 3.01, 7, 4, 1.8 + f * 3, 0.7, 1.7, 0.6);
    kit.addLit(BOX, mul(m, T(0, 1.2, 3.05), S(2, 2, 0.06)), warm(2.2));
    const mm = mul(m, T(0, 11, 0));
    const H = 22;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const p0 = [Math.sin(a) * 1.4, 0, Math.cos(a) * 1.4] as [number, number, number];
      const p1 = [Math.sin(a) * 0.25, H, Math.cos(a) * 0.25] as [number, number, number];
      const len = Math.hypot(p1[0] - p0[0], H, p1[2] - p0[2]);
      const dir = new Vector3(p1[0] - p0[0], H, p1[2] - p0[2]).normalize();
      const rot = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir));
      kit.add(new BoxGeometry(0.16, len, 0.16).translate(0, len / 2, 0), mul(mm, T(...p0), rot), P.iron, 0);
    }
    for (let y = 1.5; y < H - 1; y += 2.4) {
      const half = 1.4 - (1.15 * y) / H;
      kit.twigs.push(...lineTo(mm, [-half, y, half], [half, y + 2.4, half]), ...lineTo(mm, [half, y, -half], [-half, y + 2.4, -half]));
    }
    for (const [y, span] of [[H - 2, 5], [H - 5, 4], [H - 8, 3]] as const) {
      kit.box(mul(mm, T(0, y, 0)), span, 0.16, 0.16, P.iron, 0);
      for (const x of [-span / 2, span / 2]) {
        kit.box(mul(mm, T(x, y + 0.25, 0)), 0.12, 0.4, 0.12, "#3b4a4c", 0);
        for (let w = 0; w < 2; w++) kit.twigs.push(...lineTo(mm, [x, y + 0.4, 0], [x * 6 + kit.rr(-8, 8), -6 - w * 2, kit.rr(-30, -10) * (w ? 1 : -0.6)]));
      }
    }
    kit.add(new SphereGeometry(0.35, 6, 4), mul(mm, T(0, H, 0)), P.iron, 0);
    kit.glow(...at(mm, 0, H + 0.4, 0), "#ff4a3a", 1.3, 2.6, 0.8);
    return { top: H + 11.5, beacon: new Vector3(0, H + 11, 0) };
  },
  // The counting house: a temple front of six columns, and behind it a
  // ribbed dome far too big for the building, with a lantern and a ball.
  bank(kit, m) {
    kit.box(mul(m, T(0, 0.7, 0.5)), 13, 1.4, 11, P.stone, 0);
    kit.box(mul(m, T(0, 5, -1)), 12, 7.2, 7.5, "#2b2d30");
    for (let i = 0; i < 6; i++) kit.add(cyl(0.42, 0.5, 6.6, 8), mul(m, T(-5 + i * 2, 1.4, 4.2)), "#3a4446", 0);
    kit.box(mul(m, T(0, 8.4, 3.2)), 12.4, 0.9, 2.6, P.trim, 0);
    kit.add(gable(12.4, 3.4, 2.4, 0.1), mul(m, T(0, 8.85, 3.2)), P.stone, 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 2.76, 8, 4, 3.2 + f * 2.8, 0.7, 1.8, 0.5);
    kit.addLit(BOX, mul(m, T(0, 2.6, 2.8), S(2, 2.4, 0.1)), warm(2));
    kit.add(cyl(4.3, 4.5, 3.4, 16), mul(m, T(0, 8.6, -1.4)), "#2c3236", 0);
    for (let i = 0; i < 12; i++) kit.win(mul(m, T(0, 0, -1.4)), (i / 12) * Math.PI * 2, 4.35, 0, 10.3, 0.5, 1.6, kit.r() < 0.5);
    kit.add(cyl(4.7, 4.7, 0.4, 16), mul(m, T(0, 12, -1.4)), P.trim, 0);
    kit.add(dome(4.6, 6.2, 16), mul(m, T(0, 12.4, -1.4)), "#34403f", 0);
    for (let i = 0; i < 8; i++) kit.add(dome(0.16, 6.1, 4), mul(m, T(0, 12.4, -1.4), RY((i / 8) * Math.PI * 2), T(4.45, 0, 0), S(1, 1, 1)), P.trim, 0);
    kit.addLit(cyl(0.9, 0.9, 1.6, 8), mul(m, T(0, 18.5, -1.4)), warm(1.8));
    kit.add(cone(1.1, 1.8, 8), mul(m, T(0, 20.1, -1.4)), P.roofs[0], 0);
    kit.add(new SphereGeometry(0.45, 8, 5), mul(m, T(0, 22.2, -1.4)), "#6a5a3a", 0);
    kit.glow(...at(m, 0, 19.3, -1.4), P.win[3], 4, 1.8, 0.4);
    kit.glow(...at(m, -3, 3, 5), P.gaslight, 3, 1.9, 1);
    kit.glow(...at(m, 3, 3, 5), P.gaslight, 3, 1.9, 1);
    return { top: 23, beacon: new Vector3(0, 19.3, -1.4) };
  },
  // A thin leaning shop with a witch's-hat turret on its corner and a clock
  // hung out over the street on a bracket, too big for its arm.
  clockmaker(kit, m) {
    house(kit, 0, 0, 0, 5, 5, 5, { shop: true, lean: 0.06, smoke: 0.6 });
    const tm = mul(m, T(2.6, 0, 2.2), shearXY(0.05, 0));
    kit.add(cyl(1.35, 1.35, 10.5, 10), tm, P.walls[5] ?? DARK, 0);
    for (let i = 0; i < 3; i++) kit.win(tm, 0.6, 1.36, 0, 3 + i * 2.8, 0.5, 1.2, kit.r() < 0.8);
    kit.add(cyl(1.7, 1.5, 0.4, 10), mul(tm, T(0, 10.5, 0)), P.trim, 0);
    const tip = curl(kit, mul(tm, T(0, 10.9, 0)), 1.75, 8.5, 1.0, P.roofs[1], 7, 10);
    kit.add(new SphereGeometry(0.2, 5, 4), mul(tm, T(tip.x, 10.9 + tip.y, 0)), P.iron, 0);
    const bm = mul(m, T(-1.1, 6.2, 2.6));
    kit.box(mul(bm, T(0, 0, 0.9)), 0.12, 0.12, 1.8, P.iron, 0);
    kit.box(mul(bm, T(0, -0.5, 0.45), RX(0.8)), 0.08, 0.08, 1.2, P.iron, 0);
    kit.add(cyl(1.6, 1.6, 0.35, 20).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), mul(bm, T(0, -1.8, 1.8), RY(Math.PI / 2)), P.iron, 0);
    kit.addLit(new CircleGeometry(1.4, 20), mul(bm, T(0.19, -1.8, 1.8), RY(Math.PI / 2)), new Color(1.5, 1.35, 1));
    kit.addLit(new CircleGeometry(1.4, 20), mul(bm, T(-0.19, -1.8, 1.8), RY(-Math.PI / 2)), new Color(1.5, 1.35, 1));
    return { top: 20, beacon: new Vector3(-1.1, 4.4, 4.4) };
  },
  // The lamplighters' guildhall: a hall under a roof far too steep, and on
  // its ridge a crown of lit lamps.
  guildhall(kit, m) {
    kit.box(mul(m, T(0, 3.8, 0)), 7.5, 7.6, 13, "#2b262c");
    kit.add(gable(13, 7.5, 11, 0.4), mul(m, T(0, 7.6, 0), RY(Math.PI / 2)), P.roofs[1], 0);
    for (let i = 0; i < 4; i++)
      for (const s of [-1, 1]) {
        const wm = mul(m, RY((s * Math.PI) / 2));
        kit.win(wm, 0, 3.76, -4.5 + i * 3, 3.8, 1.1, 4.2, true);
      }
    kit.add(cyl(1.9, 1.9, 0.2, 20).rotateX(Math.PI / 2), mul(m, T(0, 9.2, 6.55)), P.trim, 0);
    kit.addLit(new CircleGeometry(1.7, 20), mul(m, T(0, 9.2, 6.67)), warm(2.2));
    kit.addLit(BOX, mul(m, T(0, 1.6, 6.52), S(2.4, 3.2, 0.06)), warm(2.4));
    // The crown: a drum on the ridge, a ring of arched posts, a lamp on each.
    const cm = mul(m, T(0, 16.6, 0));
    kit.add(cyl(1.6, 1.9, 2.2, 8), cm, DARK, 0);
    kit.add(cyl(2.4, 2.2, 0.3, 12), mul(cm, T(0, 2.2, 0)), P.trim, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pm = mul(cm, T(Math.sin(a) * 2.1, 2.5, Math.cos(a) * 2.1), RY(a), RX(0.16));
      kit.add(curlGeo(0.13, 3.6), pm, P.iron, 0);
      kit.glow(...at(pm, 0, 3.7, 0.3), P.gaslight, 2.6, 2.2, 0.8);
      kit.addLit(BOX, mul(pm, T(0, 3.7, 0.35), S(0.35, 0.45, 0.35)), new Color(P.gaslight).multiplyScalar(2.4));
    }
    kit.addLit(cyl(1.0, 1.0, 1.8, 8), mul(cm, T(0, 2.5, 0)), new Color(P.gaslight).multiplyScalar(2));
    kit.add(cone(1.2, 4, 8), mul(cm, T(0, 4.3, 0)), P.roofs[0], 0);
    vane(kit, mul(cm, T(0, 8.3, 0)), 0.9);
    kit.glow(...at(cm, 0, 3.3, 0), P.gaslight, 8, 1.8, 0.6);
    return { top: 26, beacon: new Vector3(0, 19.6, 0) };
  },
  // A long riverside range with a colonnade, a tower at its centre carrying
  // a cupola and a flag; low and wide where everything else is tall.
  customsHouse(kit, m) {
    kit.box(mul(m, T(0, 3.5, 0)), 22, 7, 7, "#262b2a");
    kit.add(frustum(22.4, 7.4, 2.4, 0.55), mul(m, T(0, 7, 0)), P.roofs[2], 0);
    for (let i = 0; i < 12; i++) kit.add(cyl(0.3, 0.35, 4.5, 6), mul(m, T(-10 + i * 1.82, 0, 3.9)), "#3a4446", 0);
    kit.box(mul(m, T(0, 4.7, 4)), 22, 0.5, 1.3, P.trim, 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 3.51, 20, 11, 1.8 + f * 3, 0.7, 1.5, 0.55);
    const tm = mul(m, T(0, 0, 0.5));
    kit.box(mul(tm, T(0, 8, 0)), 4.6, 16, 4.6, "#2a3034");
    for (let f = 0; f < 3; f++) for (let a = 0; a < 4; a++) kit.win(tm, (a * Math.PI) / 2, 2.31, 0, 8.5 + f * 2.6, 0.7, 1.6, kit.r() < 0.6);
    kit.box(mul(tm, T(0, 16.2, 0)), 5.2, 0.5, 5.2, P.trim, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 1.7, 17.6, Math.cos(a) * 1.7)), 0.3, 2.4, 0.3, DARK, 0);
    }
    kit.addLit(cyl(1.3, 1.3, 2.4, 8), mul(tm, T(0, 16.4, 0)), warm(1.6));
    kit.add(onion(2.2, 3.4, 10), mul(tm, T(0, 18.8, 0)), "#3b4a4c", 0);
    flag(kit, mul(tm, T(0, 22, 0)), 5);
    kit.glow(...at(tm, 0, 17.6, 0), P.win[2], 5, 1.6, 0.3);
    return { top: 27, beacon: new Vector3(0, 17.6, 0.5) };
  },
  // An iron-and-glass palm house: a tall bell-shaped glass dome with a
  // finial, long low vaulted wings, lit sea-glass from within.
  glasshouse(kit, m) {
    const glass = new Color(P.seaGlass).multiplyScalar(0.32);
    kit.box(mul(m, T(0, 0.4, 0)), 22, 0.8, 7, P.stone, 0);
    for (const s of [-1, 1]) {
      const vault = new CylinderGeometry(2.8, 2.8, 7.5, 12, 1, true, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).scale(1, 1.3, 1);
      kit.add(vault, mul(m, T(s * 6.8, 0.8, 0)), P.darkGlass, 0);
      for (let i = 0; i < 6; i++) kit.add(new TorusGeometry(2.82, 0.07, 3, 10, Math.PI).rotateY(Math.PI / 2).scale(1, 1.3, 1), mul(m, T(s * (3.6 + i * 1.3), 0.8, 0)), P.iron, 0);
      for (let i = 0; i < 5; i++) if (kit.r() < 0.7) kit.addLit(BOX, mul(m, T(s * (4 + i * 1.3), 2.9, 2.3), RX(0.5), S(1.1, 1.4, 0.05)), glass);
    }
    const bell = lathe([[4.6, 0], [4.6, 2.4], [4.2, 5], [3.2, 7.4], [1.8, 9.2], [0.7, 10.4], [0.4, 11.6], [0, 11.8]], 14);
    kit.add(bell, mul(m, T(0, 0.8, 0)), P.darkGlass, 0);
    for (let i = 0; i < 8; i++) kit.add(lathe([[4.68, 0], [4.68, 2.4], [4.28, 5], [3.28, 7.4], [1.86, 9.2], [0.76, 10.4], [0.46, 11.6]], 3).scale(1, 1, 0.03), mul(m, T(0, 0.8, 0), RY((i / 8) * Math.PI)), P.iron, 0);
    kit.addLit(bell.clone().scale(0.9, 0.9, 0.9), mul(m, T(0, 0.9, 0)), glass);
    kit.box(mul(m, T(0, 13.6, 0)), 0.08, 3.6, 0.08, P.iron, 0);
    kit.add(new SphereGeometry(0.3, 6, 4), mul(m, T(0, 13.2, 0)), P.iron, 0);
    kit.glow(...at(m, 0, 5, 0), P.seaGlass, 9, 0.45, 0.1);
    kit.pool(...xz(m, 0, 0), 9, P.seaGlass, 0.3);
    return { top: 15.5, beacon: new Vector3(0, 9, 0) };
  },
  // A theatre front with a great arched gable, two onion-domed turrets
  // leaning apart, and a canopy of bulbs over the doors.
  theatre(kit, m) {
    kit.box(mul(m, T(0, 5.5, -2)), 11, 11, 9, "#30282a");
    kit.add(gable(11.2, 9, 3), mul(m, T(0, 11, -2)), P.roofs[3], 0);
    kit.box(mul(m, T(0, 6.5, 2.9)), 12, 13, 0.8, "#352b28");
    const arch = new Shape();
    arch.moveTo(-6, 0);
    arch.lineTo(6, 0);
    arch.lineTo(6, 1.5);
    arch.quadraticCurveTo(0, 9, -6, 1.5);
    arch.closePath();
    const ag = new ExtrudeGeometry(arch, { depth: 0.8, bevelEnabled: false, curveSegments: 10 });
    kit.add(ag, mul(m, T(0, 13, 2.5)), "#352b28", 0);
    ag.dispose();
    kit.add(cyl(1.6, 1.6, 0.2, 20).rotateX(Math.PI / 2), mul(m, T(0, 15, 3.35)), P.trim, 0);
    kit.addLit(new CircleGeometry(1.4, 20), mul(m, T(0, 15, 3.47)), new Color(P.win[3]).multiplyScalar(1.8));
    for (const s of [-1, 1]) {
      const tm = mul(m, T(s * 6.6, 0, 2.6), shearXY(s * 0.03, 0));
      kit.add(cyl(1.25, 1.35, 15, 10), tm, "#2e2629", 0);
      for (let i = 0; i < 3; i++) kit.win(tm, 0, 1.3, 0, 5 + i * 3.4, 0.45, 1.3, true);
      kit.add(cyl(1.6, 1.5, 0.35, 10), mul(tm, T(0, 15, 0)), P.trim, 0);
      kit.add(onion(1.7, 4.6, 10), mul(tm, T(0, 15.3, 0)), "#3b3a3a", 0);
      kit.add(cyl(0.04, 0.06, 2.2, 4), mul(tm, T(0, 19.8, 0)), P.iron, 0);
    }
    kit.box(mul(m, T(0, 3.6, 4.4)), 9, 0.4, 2.8, P.trim, 0);
    for (let i = 0; i < 12; i++) kit.addLit(BOX, mul(m, T(-4.2 + i * 0.76, 3.3, 5.82), S(0.2, 0.2, 0.2)), new Color(P.win[3]).multiplyScalar(3));
    kit.glow(...at(m, 0, 3.4, 5.9), P.win[3], 6, 1.2, 0.5);
    for (let i = 0; i < 3; i++) kit.win(m, 0, 3.32, -3 + i * 3, 1.6, 1.6, 2.6, true, true);
    for (let i = 0; i < 3; i++) kit.win(m, 0, 3.32, -3 + i * 3, 7.8, 1.1, 3, kit.r() < 0.7);
    kit.pool(...xz(m, 0, 7), 6, P.win[3], 0.5);
    return { top: 22, beacon: new Vector3(0, 4, 5.4) };
  },
  townhouse(kit) {
    house(kit, 0, 0, 0, 6, 6, 5, { shop: true });
    return { top: 13, beacon: new Vector3(0, 6, 3) };
  },
};

/** A post that arches over at the top, like a crown's point (base at 0, rising along +y, bending toward +z). */
function curlGeo(r: number, h: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const segs = 4;
  const L = h / segs;
  let y = 0;
  let z = 0;
  let a = 0;
  for (let i = 0; i < segs; i++) {
    const g = new CylinderGeometry(r * 0.8, r, L * 1.05, 4).translate(0, L / 2, 0).toNonIndexed();
    g.applyMatrix4(new Matrix4().makeRotationX(a));
    g.translate(0, y, z);
    parts.push(g);
    y += Math.cos(a) * L;
    z += Math.sin(a) * L;
    a += 0.28;
  }
  return mergeGeometries(parts) ?? new BufferGeometry();
}

function at(m: Matrix4, x: number, y: number, z: number): [number, number, number];
function at(m: Matrix4, x: number, y: number, z: number, vec: true): Vector3;
function at(m: Matrix4, x: number, y: number, z: number, vec?: true): [number, number, number] | Vector3 {
  const v = new Vector3(x, y, z).applyMatrix4(m);
  return vec ? v : [v.x, v.y, v.z];
}

function xz(m: Matrix4, x: number, z: number): [number, number] {
  const v = new Vector3(x, 0, z).applyMatrix4(m);
  return [v.x, v.z];
}

function lineTo(m: Matrix4, a: [number, number, number], b: [number, number, number]): number[] {
  const p = new Vector3(...a).applyMatrix4(m);
  const q = new Vector3(...b).applyMatrix4(m);
  return [p.x, p.y, p.z, q.x, q.y, q.z];
}

/**
 * Builds a landmark at `m` (its foot, local +z toward the river). Helpers that
 * place houses do so in the kit's world space, so the house-based builders get
 * a kit view whose house() calls land at the landmark.
 */
export function buildLandmark(kit: Kit, kind: Archetype, m: Matrix4): LandmarkInfo {
  const b = BUILDERS[kind];
  const res = withOrigin(kit, m, () => b(kit, m));
  return { top: new Vector3(0, res.top, 0).applyMatrix4(m), beacon: res.beacon.clone().applyMatrix4(m) };
}

/** Runs f while house() places relative to m: houses are built at (x, z) in world space, so shift them. */
function withOrigin<T>(kit: Kit, m: Matrix4, f: () => T): T {
  kit.origin = m;
  try {
    return f();
  } finally {
    kit.origin = null;
  }
}
