// The landmarks: one per project, about fifteen silhouettes that should read
// from across the river as remembered rather than real (too tall, crooked,
// details exaggerated). Built from the kit's primitives into the merged
// city; their lights are painted glows. Local +z faces the river.

import { CircleGeometry, Color, ConeGeometry, CylinderGeometry, ExtrudeGeometry, Matrix4, PlaneGeometry, RingGeometry, Shape, ShapeGeometry, TorusGeometry, Vector3 } from "three";
import type { Archetype } from "../../plan/landmarks";
import { RIVER } from "../../plan/layout";
import { house } from "./houses";
import { BOX, curlGeo, FH, frustum, gable, hatGeo, Kit, mul, noise, type Profile, RX, RY, RZ, S, seg, shearXY, SMOOTH, squared, sweep, T, turned } from "./kit";
import { P, pickOf, tone } from "./style";

export interface LandmarkInfo {
  /** Highest point, for bursts and the label anchor (world). */
  top: Vector3;
  /** Where the landmark flares on events (world). */
  beacon: Vector3;
}

const warm = (k: number): Color => new Color(P.win[0]).multiplyScalar(k);
const ghost = (k: number): Color => new Color(P.ghost).multiplyScalar(k);

/** The layer the landmark being built is coloured from (one paler than its street). */
let LL = 2;
const c = (k: number): Color => tone(LL, k);

type Builder = (kit: Kit, m: Matrix4) => { top: number; beacon: Vector3 };

const cyl = (rt: number, rb: number, h: number, seg = 8): CylinderGeometry => new CylinderGeometry(rt, rb, h, seg).translate(0, h / 2, 0) as CylinderGeometry;
/** A flat round plate facing +z, centred on its anchor (so a lit face just in front of it shows). */
const disc = (r: number, h: number, seg = 16): CylinderGeometry => new CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2) as CylinderGeometry;
const cone = (r: number, h: number, seg = 4): ConeGeometry => new ConeGeometry(r, h, seg).translate(0, h / 2, 0) as ConeGeometry;
/** An eight-sided section, radius r0 at the foot and r1 at the top. */
const oct = (r0: number, r1: number, h: number): CylinderGeometry => new CylinderGeometry(r1, r0, h, 8).rotateY(Math.PI / 8).translate(0, h / 2, 0) as CylinderGeometry;
const AP = Math.cos(Math.PI / 8);

/** A row of tall lit windows on a face. */
function windows(kit: Kit, m: Matrix4, half: number, span: number, n: number, y: number, ww: number, wh: number, lit = 0.7, angle = 0): void {
  for (let i = 0; i < n; i++) kit.win(m, angle, half, -span / 2 + (span * (i + 0.5)) / n, y, ww, wh, kit.r() < lit);
}

/** A steep four-sided hat: flared eaves, a concave sweep, and a point that leans off true. */
function hat(kit: Kit, m: Matrix4, w: number, d: number, h: number, bend: number, k = 1.5): void {
  kit.add(hatGeo(w, d, h * 1.15, bend, kit.byTier(3, 5, 7)), m, c(k), 0, SMOOTH);
}

/** A flagpole with a flag streaming toward +x. */
function flag(kit: Kit, m: Matrix4, h: number): void {
  kit.add(cyl(0.05, 0.08, h, 4), m, P.iron, 0, SMOOTH);
  const f = new Shape();
  f.moveTo(0, 0);
  f.quadraticCurveTo(1.1, 0.35, 2.2, -0.1);
  f.lineTo(2.0, -1.1);
  f.quadraticCurveTo(1.0, -0.7, 0, -1.2);
  f.closePath();
  const g = new ExtrudeGeometry(f, { depth: 0.04, bevelEnabled: false, curveSegments: 3 });
  kit.add(g, mul(m, T(0.05, h - 0.1, 0)), c(1.3), 0);
  g.dispose();
}

/**
 * A beam of light from a source towards a point: the shaft's bright end
 * (radius r) sits at the source and it widens `flare` times as it fades out
 * along the way, reaching `to` about `reach` of the way through its fade
 * (past 1 it runs on and fades out beyond it, under the ground or into the sky).
 */
function beam(kit: Kit, from: Vector3, to: Vector3, r: number, hex: string, k: number, reach = 0.7, flare = 2.4): void {
  const d = new Vector3().subVectors(to, from);
  const len = d.length();
  d.divideScalar(len);
  // The shaft stands on +y and is turned by Euler(tiltX, 0, tiltZ): that takes +y to (−sin z, cos z·cos x, cos z·sin x).
  const tiltZ = -Math.asin(Math.max(-1, Math.min(1, d.x)));
  const tiltX = Math.atan2(d.z, d.y);
  kit.shaft(from.x, from.y, from.z, len / reach, r, hex, k, tiltX, tiltZ, flare);
}

/**
 * A pair of cold ghost-light uplights in front of a landmark, crossing on
 * its face: each a small lamp on the ground (a glow, so the source shows)
 * aimed across at the far side of the landmark, in the landmark's own frame.
 */
function coldSpots(kit: Kit, m: Matrix4, h: number, spread: number): void {
  for (const [side, k] of [[-1, 0.13], [1, 0.11]] as const) {
    const lamp = at(m, side * spread, 0.25, spread * 0.6 + 1.5, true);
    const aim = at(m, -side * spread * 0.35, h * 0.75, 0, true);
    beam(kit, lamp, aim, h * 0.06, P.ghost, k, 0.8);
    kit.glow(lamp.x, lamp.y + 0.2, lamp.z, P.ghost, 1.6, 0.9);
  }
}

// Every landmark is drawn silhouette-first: it must read as a flat shape 64
// px high against the sky, no two alike, built from sections that disagree
// about which way is up, with one proportion plainly wrong and one light of
// its own (the neighbourhood's status light). No domes, nothing nameable,
// and no curls: that ornament belongs to the Crooked Hour alone (art
// direction, "Restraint").
const BUILDERS: Record<Archetype, Builder> = {
  // The regulator: a crooked iron trestle twice as tall as it needs to be,
  // with a pendulum longer than the trestle swinging in it, and on top a
  // narrow head carrying a thirteen-sided dial, lit, under a steep hat.
  clockTower(kit, m) {
    kit.box(mul(m, T(0, 0.6, 0)), 7.5, 1.2, 5.5, c(1.6), 0);
    // Four legs that lean in and kink once, a little differently each.
    const H = 22;
    const legs: [number, number][] = [[-3, -2], [3, -2], [-3, 2], [3, 2]];
    for (const [lx, lz] of legs) {
      const mid = new Vector3(lx * 0.62 + lx * 0.04, H * 0.5, lz * 0.6);
      kit.add(seg(new Vector3(lx, 1.2, lz), mid, 0.32, 0.26, 4), m, P.iron, 0);
      kit.add(seg(mid, new Vector3(lx * 0.38 + 0.5, H, lz * 0.4), 0.26, 0.2, 4), m, P.iron, 0);
    }
    for (let y = 4; y < H - 1; y += 4.5) {
      const k = 1 - (0.6 * y) / H;
      kit.twigs.push(...lineTo(m, [-3 * k, y, 2 * k], [3 * k, y + 4.5, 2 * k]), ...lineTo(m, [3 * k, y, -2 * k], [-3 * k, y + 4.5, -2 * k]));
    }
    // The pendulum: a rod hung from the head, a flat bob far too big, swung to one side.
    const pm = mul(m, T(0.5, H, 0), RZ(0.13));
    kit.add(cyl(0.12, 0.12, 17, 4), mul(pm, T(0, -17, 0)), P.iron, 0, SMOOTH);
    kit.add(disc(2.1, 0.4, 13), mul(pm, T(0, -17.5, 0)), c(1.9), 0, SMOOTH);
    kit.addLit(new CircleGeometry(1.6, 13), mul(pm, T(0, -17.5, 0.22)), warm(1.2));
    // The head: narrow, top-heavy, tipped the other way.
    const hm = mul(m, T(0.5, H, 0), RZ(-0.07));
    kit.add(frustum(4.2, 3.6, 7.5, 1.35), hm, c(1.05));
    kit.slab(mul(hm, T(0, 7.6, 0)), 6.2, 0.35, 5.2, c(1.9), 0);
    kit.add(disc(4.3, 0.5, 13), mul(hm, T(0, 4.6, 2.2)), c(1.9), 0, SMOOTH);
    dialFace(kit, mul(hm, T(0, 4.6, 2.45)), 3.3, 0.9, 5.98, c(1.9), 0.3);
    hat(kit, mul(hm, T(0, 7.8, 0)), 5, 4.2, 10, 0.32);
    kit.glow(...at(hm, 0, 4.6, 3.4), P.win[3], 5, 0.3, 0.1);
    coldSpots(kit, m, 40, 6);
    return { top: H + 17, beacon: new Vector3(0.5, H + 4.6, 3) };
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
    hull.lineTo(-8.5, 4.6);
    hull.lineTo(-12, 5.2);
    hull.closePath();
    const hg = new ExtrudeGeometry(hull, { depth: 4.6, bevelEnabled: false, curveSegments: 6 });
    hg.translate(0, 0, -2.3);
    kit.add(hg, sm, P.iron, 0);
    hg.dispose();
    for (const [x, h, lean] of [[-5, 17, -0.05], [1.5, 21, 0.03], [7.5, 15, 0.08]] as const) {
      const mm = mul(sm, T(x, 2.4, 0), RZ(lean));
      kit.add(cyl(0.12, 0.2, h, 5), mm, P.iron, 0, SMOOTH);
      for (let y = 0; y < 3; y++) {
        const yy = h * (0.42 + y * 0.22);
        const span = 7.5 - y * 1.8;
        kit.box(mul(mm, T(0, yy, 0)), 0.14, 0.14, span, P.iron, 0);
        kit.box(mul(mm, T(0.15, yy - h * 0.1, 0)), 0.06, h * 0.19, span * 0.92, P.sail[y % 3] ?? P.sail[0], 0);
      }
      kit.twigs.push(...lineTo(sm, [x, 2.4 + h, 0], [x + (x < 0 ? -6 : 5.5), 2.6, 0]));
    }
    windows(kit, mul(sm, RY(Math.PI / 2)), 2.32, 12, 6, 1.6, 0.35, 0.35, 0.8);
    kit.glow(...at(sm, -10.8, 5.6, 0), P.win[0], 4.5, 2.6, 0.4);
    kit.glow(...at(sm, 1.5, 23.4, 0), P.ghost, 2, 2, 0.2);
    return { top: 24, beacon: new Vector3(0, RIVER.waterY + 22, 1.5) };
  },
  // On its own pier at the river's edge: a shaft that corkscrews as it rises,
  // carrying a lantern room far too big for it. No beam; the lantern pulses.
  lighthouse(kit, m) {
    kit.add(cyl(3.6, 4.2, 1.2 - RIVER.waterY, kit.segs(10)), mul(m, T(0, RIVER.waterY - 0.5, 0)), P.quay, 0, SMOOTH);
    kit.add(cyl(3.7, 3.7, 0.3, kit.segs(10)), mul(m, T(0, 0.7, 0)), c(1.9), 0, SMOOTH);
    let tm = mul(m, T(0, 1, 0));
    const n = 8;
    for (let i = 0; i < n; i++) {
      const r0 = 2.2 - i * 0.12;
      const sh = 2.7;
      kit.add(new CylinderGeometry(r0 - 0.12, r0, sh, kit.segs(8)).translate(0, sh / 2, 0), tm, c(i % 2 ? 1.1 : 0.9), 0, SMOOTH);
      if (i % 2 === 0) kit.win(tm, i * 0.8, r0 - 0.03, 0, 1.3, 0.35, 0.9, kit.r() < 0.6);
      tm = mul(tm, T(Math.sin(i * 1.1) * 0.25, sh, 0), RY(0.3), RZ(0.025 * Math.cos(i * 0.9)));
    }
    kit.add(cyl(2.8, 1.2, 1.2, kit.segs(12)), tm, c(1.9), 0, SMOOTH);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2.7, 1.7, Math.cos(a) * 2.7)), 0.06, 1, 0.06, P.iron, 0);
    }
    kit.addLit(cyl(2.1, 2.1, 4, kit.segs(10)), mul(tm, T(0, 1.2, 0)), warm(2.3));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2.15, 3.2, Math.cos(a) * 2.15)), 0.16, 4, 0.16, P.iron, 0);
    }
    hat(kit, mul(tm, T(0, 5.2, 0)), 3.6, 3.6, 5.5, -0.35, 1.5);
    kit.box(mul(m, T(-3.4, 2.2, -1.2), RY(0.3)), 2.8, 2.4, 2.4, c(0.9));
    kit.add(gable(2.8, 2.4, 1.6), mul(m, T(-3.4, 3.4, -1.2), RY(0.3)), c(1.5), 0);
    kit.win(mul(m, T(-3.4, 0, -1.2), RY(0.3)), 0, 1.2, 0, 2.6, 0.6, 0.7, true);
    const lamp = at(tm, 0, 3.2, 0, true);
    kit.glow(lamp.x, lamp.y, lamp.z, P.gaslight, 10, 2.4, 0.3);
    return { top: lamp.y - new Vector3().setFromMatrixPosition(m).y + 7, beacon: lamp.sub(new Vector3().setFromMatrixPosition(m)) };
  },
  // A squat drum under a steep hat that has split open down its front, and
  // a telescope longer than the building, poking out at the moon.
  observatory(kit, m) {
    kit.add(oct(6, 5.6, 1), m, c(1.3), 0, SMOOTH);
    kit.add(oct(5, 5.4, 5), mul(m, T(0, 1, 0)), c(1), 1, SMOOTH);
    for (let i = 0; i < 8; i++) kit.win(m, (i / 8) * Math.PI * 2 + Math.PI / 8, 5.1 * AP, 0, 3.4, 0.5, 1.6, kit.r() < 0.6);
    kit.add(oct(5.8, 5.6, 0.4), mul(m, T(0, 6, 0)), c(1.9), 0, SMOOTH);
    // The hat in two halves leaning apart, lit between.
    for (const s of [-1, 1]) {
      const hm = mul(m, T(s * 0.9, 6.4, 0), RZ(-s * 0.12));
      kit.add(new CylinderGeometry(0.05, 5.4, 9, 8, 1, false, s > 0 ? 0 : Math.PI, Math.PI).translate(0, 4.5, 0), hm, c(1.45), 0, SMOOTH);
    }
    kit.addLit(BOX, mul(m, T(0, 9.5, 0), S(1.6, 6, 0.4)), warm(1.4));
    const tel = mul(m, T(0, 9, 1.4), RX(-0.95), RZ(0.12));
    kit.add(cyl(0.55, 0.8, 16, kit.segs(8)), mul(tel, T(0, -3, 0)), P.iron, 0, SMOOTH);
    kit.add(cyl(0.85, 0.85, 0.6, kit.segs(8)), mul(tel, T(0, 12.4, 0)), c(1.9), 0, SMOOTH);
    kit.add(cyl(0.18, 0.18, 2.2, 5), mul(tel, T(0.8, 7, 0)), P.iron, 0, SMOOTH);
    kit.glow(...at(tel, 0, 12.8, 0), P.win[3], 3.5, 2.2, 0.2);
    coldSpots(kit, m, 34, 5);
    return { top: 20, beacon: new Vector3(0, 10, 2) };
  },
  // A long shed with a sawtooth roof and three chimneys of absurd height,
  // each kinked its own way; the furnace door glows.
  foundry(kit, m) {
    kit.box(mul(m, T(0, 3, 0)), 15, 6, 8, c(0.9));
    kit.slab(mul(m, T(0, 6.05, 0)), 15.4, 0.36, 8.16, c(1.9));
    // The sawtooth: four north-lights across the shed, slate on the long
    // slope and glazing in an iron frame on the steep one, the furnace's
    // light coming up through the glass.
    const tw = 3.75;
    const th = 2.7;
    const lean = 0.6;
    const len = 8.1;
    const tooth = new Shape();
    tooth.moveTo(0, 0);
    tooth.lineTo(tw, 0);
    tooth.lineTo(tw - lean, th);
    tooth.closePath();
    const tg = new ExtrudeGeometry(tooth, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2);
    const tilt = Math.atan(lean / th);
    const run = Math.hypot(lean, th);
    const cols = 9;
    const span = len - 0.5;
    const rows: [number, number, number][] = [[0.13, 0.58, 1], [0.66, 0.9, 0.7]];
    for (let i = 0; i < 4; i++) {
      const x0 = -7.5 + i * tw;
      kit.add(tg, mul(m, T(x0, 6.2, 0)), c(1.5), 0);
      kit.box(mul(m, T(x0 + tw - lean, 6.2 + th, 0)), 0.26, 0.16, len + 0.06, c(1.9), 0);
      // The glazed face: local x along the ridge, y up the glass, z out of it.
      const gm = mul(m, T(x0 + tw, 6.2, 0), RZ(tilt), RY(Math.PI / 2));
      for (let j = 0; j < cols; j++)
        for (const [v0, v1, k] of rows) {
          const u = noise(i * 31 + j * 7 + v0 * 13);
          const glass = u < 0.16 ? new Color(P.darkGlass).multiplyScalar(1.6) : new Color(pickOf(P.win, noise(u * 91))).lerp(new Color(P.gaslight), 0.45).lerp(new Color(P.win[3]), 0.2).multiplyScalar((0.3 + 0.4 * u) * k);
          kit.addLit(QUAD, mul(gm, T(-span / 2 + ((j + 0.5) * span) / cols, ((v0 + v1) / 2) * run, 0.03), S(span / cols, (v1 - v0 + 0.08) * run, 1)), glass);
        }
      for (const v of [0.08, 0.62, 0.95]) kit.box(mul(gm, T(0, v * run, 0.07)), span + 0.2, v === 0.62 ? 0.1 : 0.16, 0.14, c(1.9), 0);
      for (let j = 0; j <= cols; j++) kit.box(mul(gm, T(-span / 2 + (j * span) / cols, 0.515 * run, 0.07)), 0.1, 0.87 * run, 0.14, c(1.9), 0);
    }
    tg.dispose();
    for (const [x, z, h, a, rb] of [[-5.5, -2.6, 25, 0.1, 1.3], [0.5, -2.8, 34, -0.07, 1.5], [5.8, -2.4, 21, 0.16, 1.1]] as const) {
      const cm = mul(m, T(x, 0, z));
      kit.add(cyl(rb * 0.8, rb, h * 0.55, kit.segs(8)), cm, c(1.05), 0, SMOOTH);
      const k = mul(cm, T(0, h * 0.55, 0), RZ(a));
      kit.add(cyl(rb * 0.55, rb * 0.8, h * 0.45, kit.segs(8)), k, c(1.05), 0, SMOOTH);
      kit.add(cyl(rb * 0.72, rb * 0.72, 0.6, kit.segs(8)), mul(k, T(0, h * 0.45 - 0.6, 0)), c(1.9), 0, SMOOTH);
      const top = at(k, 0, h * 0.45 + 0.5, 0, true);
      kit.smokes.push(top, top.clone());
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
    kit.pool(...xz(m, 0, 6.5), 7, P.furnace, 0.35);
    return { top: 34, beacon: new Vector3(0, 2, 4.4) };
  },
  // A gasholder: a lattice of crooked columns around a bell.
  gasworks(kit, m) {
    const R = 7.5;
    const N = 14;
    const H = 17;
    kit.add(cyl(R - 0.6, R - 0.6, 8, 24), m, c(0.9), 1, SMOOTH);
    kit.add(cyl(0.6, R - 0.6, 1.2, 24), mul(m, T(0, 8, 0)), c(1.3), 0, SMOOTH);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      kit.add(cyl(0.16, 0.26, H, 5), mul(m, T(Math.cos(a) * R, 0, Math.sin(a) * R), shearXY(0.04, 0)), P.iron, 0, SMOOTH);
      const b = ((i + 1) / N) * Math.PI * 2;
      for (const [y0, y1] of [[5.6, 11.2], [11.2, 5.6]] as const) kit.twigs.push(...lineTo(m, [Math.cos(a) * R + y0 * 0.04, y0, Math.sin(a) * R], [Math.cos(b) * R + y1 * 0.04, y1, Math.sin(b) * R]));
    }
    for (const y of [5.6, 11.2, H]) kit.add(new TorusGeometry(R, 0.14, 3, N).rotateX(Math.PI / 2), mul(m, T(y * 0.04, y, 0)), P.iron, 0);
    kit.glow(...at(m, R + 0.7, H + 0.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    kit.glow(...at(m, -R + 0.7, H + 0.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    return { top: H + 0.5, beacon: new Vector3(0, 9, 0) };
  },
  // The crooked bookshop: six jettied storeys, each wider and leaning further
  // than the one below, top-heavy, with a chimney that kinks.
  bookshop(kit, m) {
    let y = 0;
    let x = 0;
    for (let f = 0; f < 6; f++) {
      const w = 4.2 + f * 0.45;
      const fm = mul(m, T(x, y, f * 0.15), RZ(-0.035 * f));
      kit.box(mul(fm, T(0, FH * 0.6, 0)), w, FH * 1.2, 4.6 + f * 0.3, c(0.85 + (f % 3) * 0.15));
      kit.box(mul(fm, T(0, FH * 1.2, 0)), w + 0.3, 0.12, 4.9 + f * 0.3, c(1.9), 0);
      windows(kit, fm, 2.32 + f * 0.15, w - 1, 2, FH * 0.65, 0.6, 0.9, 0.75);
      y += FH * 1.2;
      x += 0.32 + f * 0.06;
    }
    const roof = mul(m, T(x, y, 0.9), RZ(-0.24));
    kit.add(gable(7, 6.6, 5.5), roof, c(1.5), 0);
    const ch = mul(roof, T(-2.2, 1.6, -1), RZ(0.2));
    kit.box(mul(ch, T(0, 1.8, 0)), 0.7, 3.6, 0.6, c(1), 0);
    kit.box(mul(ch, T(0, 3.6, 0), RZ(-0.45), T(0, 1.6, 0)), 0.6, 3.2, 0.5, c(1), 0);
    kit.addLit(BOX, mul(m, T(0, 1, 2.45), S(3, 1.5, 0.5)), warm(2.6));
    kit.box(mul(m, T(2.4, 3, 2.7)), 0.1, 0.1, 1.4, P.iron, 0);
    kit.addLit(BOX, mul(m, T(2.4, 2.5, 3.3), S(1.1, 0.7, 0.06)), warm(1.4));
    kit.pool(...xz(m, 0, 4), 4, P.win[0], 0.35);
    coldSpots(kit, m, 30, 4);
    return { top: y + 5.5, beacon: new Vector3(0, 1.2, 2.7) };
  },
  // A tall narrow press with a stepped gable to the street, a round lit
  // window in the gable and a water tank on stilts above the roof.
  printingHouse(kit, m) {
    kit.add(frustum(8, 7, 13, 1.12), m, c(0.95));
    const g = new Shape();
    const steps = [[-4.4, 0], [-4.4, 1.6], [-3.4, 1.6], [-3.4, 3.2], [-2.3, 3.2], [-2.3, 4.8], [-1.2, 4.8], [-1.2, 7.6], [1.2, 7.6], [1.2, 4.8], [2.3, 4.8], [2.3, 3.2], [3.4, 3.2], [3.4, 1.6], [4.4, 1.6], [4.4, 0]] as const;
    g.moveTo(steps[0][0], steps[0][1]);
    for (const [px, py] of steps.slice(1)) g.lineTo(px, py);
    g.closePath();
    const gg = new ExtrudeGeometry(g, { depth: 0.6, bevelEnabled: false });
    kit.add(gg, mul(m, T(0, 13, 3.3), RZ(0.05)), c(1.25), 0);
    gg.dispose();
    kit.add(gable(7, 8, 7, 0.1), mul(m, T(0, 13, -0.4), RY(Math.PI / 2)), c(1.5), 0);
    kit.add(disc(1.5, 0.2, 16), mul(m, T(0.2, 16, 3.95)), c(1.9), 0, SMOOTH);
    kit.addLit(new CircleGeometry(1.3, 16), mul(m, T(0.2, 16, 4.06)), warm(2));
    for (let f = 0; f < 4; f++) windows(kit, m, 3.75 + f * 0.1, 7, 4, 1.8 + f * 2.9, 0.8, 1.7, 0.7);
    kit.addLit(BOX, mul(m, T(0, 0.9, 3.55), S(5, 1.6, 0.1)), warm(2.4));
    const wt = mul(m, T(-1.6, 18.5, -1.8), shearXY(-0.08, 0));
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) kit.box(mul(wt, T(sx * 1.1, 1.8, sz * 1.1)), 0.14, 3.6, 0.14, P.iron, 0);
    kit.add(cyl(1.6, 1.5, 3, kit.segs(10)), mul(wt, T(0, 3.6, 0)), c(0.9), 0, SMOOTH);
    kit.add(cone(1.8, 1.6, kit.segs(10)), mul(wt, T(0, 6.6, 0)), c(1.5), 0, SMOOTH);
    return { top: 27, beacon: new Vector3(0, 16, 4.2) };
  },
  // A small office under a mansard with a lattice mast twice its height,
  // crossarms of insulators, and wires slung off across the rooftops.
  telegraphOffice(kit, m) {
    kit.box(mul(m, T(0, 4, 0)), 8, 8, 6, c(0.9));
    kit.add(frustum(8.4, 6.4, 3, 0.55), mul(m, T(0, 8, 0)), c(1.5), 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 3.01, 7, 4, 1.8 + f * 3, 0.7, 1.7, 0.6);
    kit.addLit(BOX, mul(m, T(0, 1.2, 3.05), S(2, 2, 0.06)), warm(2.2));
    const mm = mul(m, T(0, 11, 0), shearXY(0.05, 0));
    const H = 24;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const p0 = new Vector3(Math.sin(a) * 1.4, 0, Math.cos(a) * 1.4);
      const p1 = new Vector3(Math.sin(a) * 0.25, H, Math.cos(a) * 0.25);
      kit.add(seg(p0, p1, 0.1, 0.06, 4), mm, P.iron, 0);
    }
    for (let y = 1.5; y < H - 1; y += 2.4) {
      const half = 1.4 - (1.15 * y) / H;
      kit.twigs.push(...lineTo(mm, [-half, y, half], [half, y + 2.4, half]), ...lineTo(mm, [half, y, -half], [-half, y + 2.4, -half]));
    }
    for (const [y, span] of [[H - 2, 5], [H - 5, 4], [H - 8, 3]] as const) {
      kit.box(mul(mm, T(0, y, 0), RZ(0.06)), span, 0.16, 0.16, P.iron, 0);
      for (const x of [-span / 2, span / 2]) {
        kit.box(mul(mm, T(x, y + 0.25, 0)), 0.12, 0.4, 0.12, c(1.9), 0);
        for (let w = 0; w < 2; w++) kit.twigs.push(...lineTo(mm, [x, y + 0.4, 0], [x * 6 + kit.rr(-8, 8), -6 - w * 2, kit.rr(-30, -10) * (w ? 1 : -0.6)]));
      }
    }
    kit.glow(...at(mm, 0, H + 0.4, 0), "#ff4a3a", 1.3, 2.6, 0.8);
    return { top: H + 11.5, beacon: new Vector3(0, H + 11, 0) };
  },
  // The counting house: a strongroom far wider than the narrow hall it
  // stands on, held up by a row of spindly columns, under a steep hat.
  bank(kit, m) {
    kit.slab(mul(m, T(0, 0.7, 0)), 9, 1.4, 8, c(1.9), 0);
    kit.box(mul(m, T(0, 4.2, -0.5)), 6, 5.6, 5.5, c(0.9));
    for (let i = 0; i < 7; i++) kit.add(cyl(0.2, 0.26, 5.6, kit.byTier(6, 8, 10)), mul(m, T(-5.4 + i * 1.8, 1.4, 3.4)), c(1.3), 0, SMOOTH);
    kit.addLit(BOX, mul(m, T(0, 2.6, 2.3), S(1.6, 2.4, 0.1)), warm(2));
    // The strongroom, top-heavy and tipped.
    const sr = mul(m, T(0, 7, 0), RZ(0.05));
    kit.add(frustum(12, 9, 7, 1.08), sr, c(1.05));
    kit.slab(mul(sr, T(0, 7.2, 0)), 13.4, 0.5, 10.2, c(1.9), 0);
    for (let i = 0; i < 6; i++) kit.win(sr, 0, 4.72, -5 + i * 2, 3.6, 0.5, 2.4, kit.r() < 0.75);
    for (let i = 0; i < 6; i++) kit.win(sr, Math.PI, 4.72, -5 + i * 2, 3.6, 0.5, 2.4, kit.r() < 0.5);
    hat(kit, mul(sr, T(0, 7.4, 0)), 12, 9, 11, 0.25);
    kit.glow(...at(sr, 0, 3.6, 5), P.win[3], 6, 0.9, 0.4);
    coldSpots(kit, m, 32, 6);
    return { top: 26, beacon: new Vector3(0, 10.6, 4.6) };
  },
  // A thin leaning shop with a witch's-hat turret on its corner and a clock
  // hung out over the street on a bracket, too big for its arm.
  clockmaker(kit, m) {
    house(kit, 0, 0, 0, 5, 5, 5, { shop: true, lean: [0.06, 0], layer: LL, noBack: true, exact: true });
    const tm = mul(m, T(2.6, 0, 2.2), shearXY(0.05, 0));
    kit.add(cyl(1.35, 1.35, 10.5, kit.segs(8)), tm, c(1.05), 0, SMOOTH);
    for (let i = 0; i < 3; i++) kit.win(tm, 0.6, 1.36, 0, 3 + i * 2.8, 0.5, 1.2, kit.r() < 0.8);
    kit.add(cyl(1.7, 1.5, 0.4, kit.segs(8)), mul(tm, T(0, 10.5, 0)), c(1.9), 0, SMOOTH);
    hat(kit, mul(tm, T(0, 10.9, 0)), 3.6, 3.6, 9, 0.5);
    const bm = mul(m, T(-1.1, 6.2, 2.6));
    kit.box(mul(bm, T(0, 0, 0.9)), 0.12, 0.12, 1.8, P.iron, 0);
    kit.box(mul(bm, T(0, -0.5, 0.45), RX(0.8)), 0.08, 0.08, 1.2, P.iron, 0);
    kit.add(cyl(1.6, 1.6, 0.35, 20).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), mul(bm, T(0, -1.8, 1.8), RY(Math.PI / 2)), P.iron, 0, SMOOTH);
    kit.addLit(new CircleGeometry(1.4, 20), mul(bm, T(0.19, -1.8, 1.8), RY(Math.PI / 2)), new Color(1.5, 1.35, 1));
    kit.addLit(new CircleGeometry(1.4, 20), mul(bm, T(-0.19, -1.8, 1.8), RY(-Math.PI / 2)), new Color(1.5, 1.35, 1));
    return { top: 21, beacon: new Vector3(-1.1, 4.4, 4.4) };
  },
  // The lamplighters' guildhall: a hall under a roof far too steep, and on
  // its ridge a crown of splayed posts, each with a lit lamp.
  guildhall(kit, m) {
    kit.add(frustum(7.5, 13, 7.6, 1.08), m, c(0.95));
    kit.add(gable(14, 8.1, 13, 0.4), mul(m, T(0, 7.6, 0), RY(Math.PI / 2)), c(1.5), 0);
    for (let i = 0; i < 4; i++)
      for (const s of [-1, 1]) {
        const wm = mul(m, RY((s * Math.PI) / 2));
        kit.win(wm, 0, 3.98, -4.5 + i * 3, 3.8, 1.1, 4.2, true);
      }
    kit.add(disc(1.9, 0.2, 20), mul(m, T(0, 9.6, 6.95)), c(1.9), 0, SMOOTH);
    kit.addLit(new CircleGeometry(1.7, 20), mul(m, T(0, 9.6, 7.07)), warm(2.2));
    kit.addLit(BOX, mul(m, T(0, 1.6, 6.92), S(2.4, 3.2, 0.06)), warm(2.4));
    const cm = mul(m, T(0, 19.2, 0), RZ(-0.06));
    kit.add(oct(1.6, 1.9, 2.2), cm, c(1), 0, SMOOTH);
    kit.add(oct(2.4, 2.2, 0.3), mul(cm, T(0, 2.2, 0)), c(1.9), 0, SMOOTH);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pm = mul(cm, T(Math.sin(a) * 2.1, 2.5, Math.cos(a) * 2.1), RY(a), RX(0.28));
      kit.add(cyl(0.09, 0.13, 3.4, 4), pm, P.iron, 0, SMOOTH);
      kit.glow(...at(pm, 0, 3.6, 0), P.gaslight, 2.6, 2.2, 0.8);
      kit.addLit(BOX, mul(pm, T(0, 3.6, 0), S(0.35, 0.45, 0.35)), new Color(P.gaslight).multiplyScalar(2.4));
    }
    kit.addLit(cyl(1.0, 1.0, 1.8, 8), mul(cm, T(0, 2.5, 0)), new Color(P.gaslight).multiplyScalar(2));
    hat(kit, mul(cm, T(0, 4.3, 0)), 2.4, 2.4, 5, -0.3);
    kit.glow(...at(cm, 0, 3.3, 0), P.gaslight, 8, 1.8, 0.6);
    return { top: 29, beacon: new Vector3(0, 22, 0) };
  },
  // A long riverside range with a colonnade, and a tower at its centre that
  // leans one way while its spire leans the other, flying a flag.
  customsHouse(kit, m) {
    kit.box(mul(m, T(0, 3.5, 0)), 22, 7, 7, c(0.9));
    kit.add(frustum(22.4, 7.4, 2.4, 0.55), mul(m, T(0, 7, 0)), c(1.5), 0);
    for (let i = 0; i < 12; i++) kit.add(cyl(0.2, 0.26, 4.5, kit.byTier(6, 8, 10)), mul(m, T(-10 + i * 1.82, 0, 3.9)), c(1.3), 0, SMOOTH);
    kit.slab(mul(m, T(0, 4.7, 4)), 22, 0.5, 1.3, c(1.9), 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 3.51, 20, 11, 1.8 + f * 3, 0.7, 1.5, 0.55);
    const tm = mul(m, T(0, 0, 0.5), shearXY(0.06, 0));
    kit.add(frustum(4.6, 4.6, 16, 1.12), tm, c(1));
    for (let f = 0; f < 3; f++) for (let a = 0; a < 4; a++) kit.win(tm, (a * Math.PI) / 2, 2.3 * (1 + (0.12 * (8.5 + f * 2.6)) / 16) + 0.03, 0, 8.5 + f * 2.6, 0.7, 1.6, kit.r() < 0.6);
    kit.slab(mul(tm, T(0, 16.2, 0)), 5.8, 0.5, 5.8, c(1.9), 0);
    kit.addLit(cyl(1.6, 1.6, 2.4, 8), mul(tm, T(0, 16.4, 0)), warm(1.6));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2, 17.6, Math.cos(a) * 2)), 0.3, 2.4, 0.3, c(1), 0);
    }
    const sp = mul(tm, T(0, 18.8, 0), shearXY(-0.16, 0));
    hat(kit, sp, 5.2, 5.2, 11, -0.2);
    flag(kit, mul(sp, T(0, 10.5, 0)), 3.5);
    kit.glow(...at(tm, 0, 17.6, 0), P.win[2], 5, 1.6, 0.3);
    return { top: 34, beacon: new Vector3(0, 17.6, 0.5) };
  },
  // A glasshouse shaped like a tall pointed hat of iron and glass, far too
  // tall for the low vaulted wings either side, lit ghost-white from within.
  glasshouse(kit, m) {
    const glass = ghost(0.22);
    kit.slab(mul(m, T(0, 0.4, 0)), 22, 0.8, 7, c(1.9), 0);
    for (const s of [-1, 1]) {
      const vault = new CylinderGeometry(2.8, 2.8, 7.5, 10, 1, true, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).scale(1, 1.3, 1);
      kit.add(vault, mul(m, T(s * 6.8, 0.8, 0)), P.darkGlass, 0);
      for (let i = 0; i < 6; i++) kit.add(new TorusGeometry(2.82, 0.07, 3, 10, Math.PI).rotateY(Math.PI / 2).scale(1, 1.3, 1), mul(m, T(s * (3.6 + i * 1.3), 0.8, 0)), P.iron, 0);
      for (let i = 0; i < 5; i++) if (kit.r() < 0.7) kit.addLit(BOX, mul(m, T(s * (4 + i * 1.3), 2.9, 2.3), RX(0.5), S(1.1, 1.4, 0.05)), glass);
    }
    // The palm house is drawn out along the range, inside the plan's footprint.
    const gm = mul(m, T(0, 0.8, 0), shearXY(-0.05, 0), S(1, 1, 0.82));
    kit.add(oct(4.4, 4.2, 3), gm, P.darkGlass, 0, SMOOTH);
    kit.add(new CylinderGeometry(0.05, 4.2, 15, 8, 1, true).rotateY(Math.PI / 8).translate(0, 10.5, 0), gm, P.darkGlass, 0, SMOOTH);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      kit.add(seg(new Vector3(Math.sin(a) * 4.3, 0, Math.cos(a) * 4.3), new Vector3(Math.sin(a) * 4.3, 3, Math.cos(a) * 4.3), 0.08, 0.08, 3), gm, P.iron, 0);
      kit.add(seg(new Vector3(Math.sin(a) * 4.25, 3, Math.cos(a) * 4.25), new Vector3(0, 18, 0), 0.08, 0.05, 3), gm, P.iron, 0);
    }
    kit.addLit(new CylinderGeometry(0.05, 3.8, 13.5, 8).rotateY(Math.PI / 8).translate(0, 9.8, 0), gm, glass);
    kit.box(mul(gm, T(0, 19.4, 0)), 0.08, 3, 0.08, P.iron, 0);
    kit.glow(...at(m, 0, 6, 0), P.ghost, 10, 0.5, 0.1);
    kit.pool(...xz(m, 0, 0), 9, P.ghost, 0.15);
    coldSpots(kit, m, 30, 7);
    return { top: 21, beacon: new Vector3(0, 9, 0) };
  },
  // A theatre front with a great arched gable, two thin towers in pointed
  // hats leaning apart, and a canopy of bulbs over the doors.
  theatre(kit, m) {
    kit.box(mul(m, T(0, 5.5, -2)), 11, 11, 9, c(0.9));
    kit.add(gable(11.2, 9, 3), mul(m, T(0, 11, -2)), c(1.5), 0);
    kit.box(mul(m, T(0, 6.5, 2.9)), 12, 13, 0.8, c(1.1));
    // A gable like a folded curtain: two zig-zag sides rising to a point
    // that leans off true.
    const arch = new Shape();
    arch.moveTo(-6, 0);
    arch.lineTo(6, 0);
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      arch.lineTo(6 * (1 - t) + 0.9 * t + 0.7, 2.2 * i - 1.1);
      arch.lineTo(6 * (1 - t) + 0.9 * t, 2.2 * i);
    }
    arch.lineTo(0.6, 13.5);
    for (let i = steps; i >= 1; i--) {
      const t = i / steps;
      arch.lineTo(-6 * (1 - t) - 0.2 * t, 2.2 * i);
      arch.lineTo(-6 * (1 - t) - 0.2 * t - 0.7, 2.2 * i - 1.1);
    }
    arch.closePath();
    const ag = new ExtrudeGeometry(arch, { depth: 0.8, bevelEnabled: false, curveSegments: 1 });
    kit.add(ag, mul(m, T(0, 13, 2.5)), c(1.1), 0);
    ag.dispose();
    kit.add(disc(1.6, 0.2, 20), mul(m, T(0, 15, 3.35)), c(1.9), 0, SMOOTH);
    kit.addLit(new CircleGeometry(1.4, 20), mul(m, T(0, 15, 3.47)), new Color(P.win[3]).multiplyScalar(1.8));
    for (const s of [-1, 1]) {
      const tm = mul(m, T(s * 6.6, 0, 2.6), shearXY(s * 0.06, 0));
      kit.add(oct(1.35, 1.6, 16), tm, c(1), 0, SMOOTH);
      for (let i = 0; i < 3; i++) kit.win(tm, 0, 1.4, 0, 5 + i * 3.4, 0.45, 1.3, true);
      kit.add(oct(2, 1.9, 0.35), mul(tm, T(0, 16, 0)), c(1.9), 0, SMOOTH);
      hat(kit, mul(tm, T(0, 16.3, 0)), 3.4, 3.4, 9, s * 0.4);
    }
    kit.slab(mul(m, T(0, 3.6, 4.4)), 9, 0.4, 2.8, c(1.9), 0);
    for (let i = 0; i < 12; i++) kit.addLit(BOX, mul(m, T(-4.2 + i * 0.76, 3.3, 5.82), S(0.2, 0.2, 0.2)), new Color(P.win[3]).multiplyScalar(3));
    kit.glow(...at(m, 0, 3.4, 5.9), P.win[3], 6, 1.2, 0.5);
    for (let i = 0; i < 3; i++) kit.win(m, 0, 3.32, -3 + i * 3, 1.6, 1.6, 2.6, true, true);
    for (let i = 0; i < 3; i++) kit.win(m, 0, 3.32, -3 + i * 3, 7.8, 1.1, 3, kit.r() < 0.7);
    kit.pool(...xz(m, 0, 7), 6, P.win[3], 0.35);
    coldSpots(kit, m, 34, 6);
    return { top: 27, beacon: new Vector3(0, 4, 5.4) };
  },
  townhouse(kit) {
    house(kit, 0, 0, 0, 3.4, 4.2, 7, { shop: true, layer: LL, noBack: true, kind: "leaner", exact: true });
    return { top: 16, beacon: new Vector3(0, 6, 3) };
  },
};

const QUAD = new PlaneGeometry(1, 1);
const INK = new Color(P.iron);
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII"] as const;
const GLYPH: Record<string, number> = { I: 0.3, V: 0.64, X: 0.64 };

/** A drawn stroke from (x0, y0) to (x1, y1), w wide, on the plane of m. */
function stroke(kit: Kit, m: Matrix4, x0: number, y0: number, x1: number, y1: number, w: number): void {
  kit.addLit(QUAD, mul(m, T((x0 + x1) / 2, (y0 + y1) / 2, 0), RZ(Math.atan2(y1 - y0, x1 - x0)), S(Math.hypot(x1 - x0, y1 - y0), w, 1)), INK);
}

/** A Roman numeral one unit high, feet at y = 0, centred on x: thick and thin strokes between two bars, as on a tower dial. */
function numeral(kit: Kit, m: Matrix4, text: string): void {
  const total = [...text].reduce((sum, ch) => sum + (GLYPH[ch] ?? 0), 0);
  let x = -total / 2;
  for (const ch of text) {
    const w = GLYPH[ch] ?? 0;
    const cx = x + w / 2;
    if (ch === "I") stroke(kit, m, cx, 0, cx, 1, 0.14);
    else if (ch === "V") {
      stroke(kit, m, x + 0.09, 1, cx + 0.03, 0, 0.15);
      stroke(kit, m, x + w - 0.09, 1, cx - 0.02, 0, 0.07);
    } else {
      stroke(kit, m, x + 0.09, 1, x + w - 0.09, 0, 0.15);
      stroke(kit, m, x + w - 0.09, 1, x + 0.09, 0, 0.07);
    }
    x += w;
  }
  for (const y of [0, 1]) stroke(kit, m, -total / 2 - 0.03, y, total / 2 + 0.03, y, 0.09);
}

/** A clock hand L long pointing up +y from the arbor: a tapering blade, a spade at the tip and a short tail. */
function handGeo(L: number, w: number): ShapeGeometry {
  const s = new Shape();
  const pts: [number, number][] = [[-w, -0.2 * L], [w, -0.2 * L], [0.5 * w, 0.6 * L], [1.8 * w, 0.74 * L], [0, L], [-1.8 * w, 0.74 * L], [-0.5 * w, 0.6 * L]];
  s.moveTo(pts[0]?.[0] ?? 0, pts[0]?.[1] ?? 0);
  for (const [x, y] of pts.slice(1)) s.lineTo(x, y);
  s.closePath();
  return new ShapeGeometry(s);
}

/**
 * A clock dial set into a wall at m (local +z out of the wall, the wall's
 * face at z = 0): a drum housing let `back` into the wall, a moulded rim
 * standing proud of it, and the lit face recessed inside the rim with a
 * chapter ring of thirteen Roman hours, a minute track and two hands at
 * `hour` and `minute` (radians clockwise from the top). Everything on the
 * face is drawn geometry, so it stays sharp however close the camera comes.
 */
function dialFace(kit: Kit, m: Matrix4, r: number, hour: number, minute: number, col: Color, back = 0.2 * r): void {
  const n = kit.byTier(32, 48, 64);
  const rim: Profile = [[1.22 * r, -back], [1.22 * r, 0.05 * r], [1.19 * r, 0.075 * r], [1.14 * r, 0.075 * r], [1.14 * r, 0.11 * r], [1.11 * r, 0.14 * r], [1.06 * r, 0.14 * r], [1.03 * r, 0.115 * r], [1.0 * r, 0.05 * r]];
  const rg = turned(rim, n).rotateX(Math.PI / 2);
  kit.add(rg, m, col, 0, SMOOTH);
  rg.dispose();
  const e = 0.012 * r;
  const face = (k: number): Matrix4 => mul(m, T(0, 0, 0.05 * r + k * e));
  const cream = new Color("#ffe0a8");
  kit.addLit(new CircleGeometry(0.6 * r, n), face(0), cream.clone().multiplyScalar(1.3));
  kit.addLit(new RingGeometry(0.6 * r, 1.005 * r, n, 1), face(0), cream.clone().multiplyScalar(1.12));
  for (const [r0, r1] of [[0.6, 0.615], [0.895, 0.91], [0.975, 1.005]] as const) kit.addLit(new RingGeometry(r0 * r, r1 * r, n, 1), face(1), INK);
  ROMAN.forEach((text, i) => numeral(kit, mul(face(1), RZ((-(i + 1) / 13) * Math.PI * 2), T(0, 0.655 * r, 0), S(0.2 * r, 0.2 * r, 1)), text));
  const ticks = kit.byTier(13, 39, 65);
  for (let i = 0; i < ticks; i++) stroke(kit, mul(face(1), RZ((-i / ticks) * Math.PI * 2)), 0, 0.91 * r, 0, 0.975 * r, (i * 13) % ticks === 0 ? 0.03 * r : 0.014 * r);
  kit.addLit(handGeo(0.52 * r, 0.05 * r), mul(face(2), RZ(-hour)), INK);
  kit.addLit(handGeo(0.86 * r, 0.034 * r), mul(face(3), RZ(-minute)), INK);
  kit.addLit(new CircleGeometry(0.075 * r, 16), face(4), INK);
  kit.addLit(new CircleGeometry(0.028 * r, 8), face(5), cream);
}

/** A tapering shaft's profile, r0 at the foot to r1 at h: string courses at `bands` and a stepped cornice standing `out` under the top. */
function shaftProfile(r0: number, r1: number, h: number, bands: readonly number[], out: number): [number, number][] {
  const r = (y: number): number => r0 + ((r1 - r0) * y) / h;
  const p: [number, number][] = [[r0, 0]];
  for (const y of bands) p.push([r(y - 0.42), y - 0.42], [r(y) + 0.3, y - 0.24], [r(y) + 0.3, y + 0.24], [r(y + 0.42), y + 0.42]);
  const y0 = h - 1.8;
  p.push([r(y0), y0], [r(y0) + 0.3, y0 + 0.16], [r(y0) + 0.3, y0 + 0.5], [r1 + 0.3 + (out - 0.3) * 0.3, y0 + 0.9], [r1 + out, h - 0.45], [r1 + out, h], [0, h]);
  return p;
}

/**
 * The Crooked Hour: the city's own clock, at the far end of the vanishing
 * street with the moon behind it. A turned foot with a plinth and a collar,
 * three shafts that zig-zag (4°, 11° back, 10° forward), each tapering, with
 * string courses and a cornice, a corbel swelling to a square head with
 * chamfered corners far wider than its neck, a dial in a rimmed housing set
 * flush in each face with thirteen hours, a second small dial that
 * disagrees, a wart of a turret, slit windows climbing in a spiral, and a
 * tall swept hat that curls over with a ghost-light lantern hanging from the
 * tip. It is the one place the curl is used.
 */
/** The warm cream of a lit dial, for the light it throws. */
const DIAL_LIGHT = "#ffe0a8";

export function crookedHour(kit: Kit, foot: Vector3): LandmarkInfo {
  const K = 0.5;
  const t = (k: number): Color => tone(3, k);
  const N = kit.byTier(8, 16, 24);
  const ap = Math.cos(Math.PI / N);
  const steps = kit.byTier(3, 5, 8);
  const round = (prof: Profile, m: Matrix4, col: Color, grad = 0, sides = N): void => {
    const g = turned(prof, sides);
    kit.add(g, m, col, grad, SMOOTH);
    g.dispose();
  };
  const t0 = mul(T(foot.x, 0, foot.z), RY(0.05), S(1.25 * K, 1.25 * K, 1.25 * K));
  round([[12.4, 0], [12.4, 1.1], [11.6, 1.5], ...sweep(11.6, 1.5, 7.9, 5.2, 2, steps), [8.5, 5.2], [8.75, 5.5], [8.5, 5.85], [7.6, 6.05]], t0, t(1.35));
  const t1 = mul(t0, T(0, 6, 0), shearXY(0.075, 0));
  round(shaftProfile(7.3, 5.6, 34, [9.65, 22.05], 0.9), t1, t(1.0), 1);
  const t2 = mul(t1, T(0, 34, 0), shearXY(-0.19, 0.02));
  round(shaftProfile(5.9, 4.3, 30, [15.6], 0.9), t2, t(0.9));
  const t3 = mul(t2, T(0, 30, 0), shearXY(0.18, -0.02));
  // The head: a corbel swelling out of the neck, squaring as it rises, then
  // four broad true faces between chamfered corners under a stepped cornice.
  const SQ = 1.9;
  const corbel: [number, number][] = [];
  for (let i = 0; i <= steps + 1; i++) corbel.push([4.4 + 5.3 * Math.pow(i / (steps + 1), 1.8), (5 * i) / (steps + 1)]);
  const cg0 = squared(turned(corbel, 8), (y) => 1 + ((SQ - 1) * y) / 5);
  kit.add(cg0, t3, t(1.25), 0, SMOOTH);
  cg0.dispose();
  const headR = (y: number): number => 9.8 + (0.8 * (y - 6.2)) / 13;
  for (const [prof, k] of [
    [[[9.7, 5], [10.1, 5.25], [10.1, 5.9], [9.8, 6.2], [10.6, 19.2], [0, 19.2]], 1.05],
    [[[10.6, 19.1], [10.95, 19.4], [10.95, 19.8], [11.6, 20.3], [11.6, 20.9], [0, 20.9]], 1.8],
  ] as [Profile, number][]) {
    const g = squared(turned(prof, 8), () => SQ);
    kit.add(g, t3, t(k), 0);
    g.dispose();
  }
  const t4 = mul(t3, T(0, 20.4, 0), shearXY(-0.1, 0));
  const spire = squared(turned([[12.3, 0], [12.3, 0.4], ...sweep(11.9, 0.4, 1.3, 26, 1.7, kit.byTier(5, 8, 12))], N), (y) => 1 + (SQ - 1) * Math.max(0, 1 - y / 12));
  kit.add(spire, t4, t(1.55), 0, SMOOTH);
  spire.dispose();
  const cg = curlGeo(15, 1.3, 6.2, 1.2, 0.1, kit.byTier(18, 26, 36), kit.byTier(6, 8, 10));
  const tc = mul(t4, T(0, 25.6, 0));
  kit.add(cg, tc, t(1.55), 0, SMOOTH);
  const tip = (cg.userData.tip as Vector3).clone().applyMatrix4(tc);
  kit.box(T(tip.x, tip.y - 1.2, tip.z), 0.12, 1.7, 0.12, P.iron, 0);
  kit.addLit(BOX, mul(T(tip.x, tip.y - 2.3, tip.z), S(0.5, 0.65, 0.5)), ghost(2.2));
  kit.glow(tip.x, tip.y - 2.3, tip.z, P.ghost, 4, 2.0);
  // A wart of a turret on the neck, and slit windows climbing in a spiral.
  const N2 = kit.byTier(8, 12, 16);
  const tw = mul(t2, T(-6.2, 9, 1.5));
  const wart: [number, number][] = [];
  for (let i = 0; i <= steps; i++) wart.push([0.6 + 2.0 * Math.pow(i / steps, 1.6), (3 * i) / steps]);
  round(wart, tw, t(1.2), 0, N2);
  round([[2.6, 3], [2.3, 12.6], [2.75, 12.9], [2.75, 13.3], [0, 13.3]], tw, t(1.0), 0, N2);
  round([[3.2, 13], [3.2, 13.25], ...sweep(3.0, 13.25, 0.3, 21, 1.6, steps), [0, 21]], tw, t(1.55), 0, N2);
  for (const a of [0, Math.PI / 4, -Math.PI / 4]) kit.win(mul(tw, T(0, 3, 0)), a + Math.PI, 2.42 * Math.cos(Math.PI / N2) + 0.02, 0, 6, 0.7, 1.8, true);
  for (let i = 0; i < 9; i++) kit.win(t1, (i * Math.PI) / 4, (7.3 - (1.7 * (5 + i * 3.1)) / 34) * ap + 0.02, 0, 5 + i * 3.1, 0.8, 2.3, kit.r() < 0.7);
  for (let i = 0; i < 7; i++) kit.win(t2, ((i + 1) * Math.PI) / 4, (5.9 - (1.6 * (3 + i * 3.6)) / 30) * ap + 0.02, 0, 3 + i * 3.6, 0.7, 2.1, kit.r() < 0.6);
  // Dials: one in each face of the head, no two telling the same hour, and a
  // small one halfway down the first shaft that disagrees with them all.
  const dialY = 12.3;
  const faceZ = headR(dialY) * Math.cos(Math.PI / 8);
  const lean = Math.atan((0.8 * Math.cos(Math.PI / 8)) / 13);
  const times: [number, number, number][] = [[0, 5.9, 2.2], [Math.PI / 2, 1.3, 4.6], [Math.PI, 3.4, 0.5], [-Math.PI / 2, 4.9, 3.1]];
  for (const [a, hour, minute] of times) dialFace(kit, mul(t3, RY(a), T(0, dialY, faceZ), RX(lean)), 6.6, hour, minute, t(1.8));
  dialFace(kit, mul(t1, T(0.6, 23, 6.15 * ap), RX(-0.05)), 2.4, 2.6, 5.2, t(1.8), 1.3);
  const face = new Vector3(0, 12.5, 11).applyMatrix4(t3);
  kit.glow(face.x, face.y, face.z, "#ffd98a", 18, 0.42);
  kit.glow(foot.x, 1.5, foot.z + 6, P.ghost, 20, 0.5);
  // The lit front dial throws its light out and down the vanishing street:
  // two soft beams in the dial's warm cream, from the dial's face to the
  // square in front and the street beyond, with a faint pool where each lands.
  const dialM = mul(t3, T(0, dialY, faceZ), RX(lean));
  const dial = at(dialM, 0, 0, 1.2, true);
  for (const [dx, dz, k] of [[-6, 34, 0.17], [7, 52, 0.14]] as const) {
    const land = new Vector3(foot.x + dx, 0, foot.z + dz);
    beam(kit, dial, land, 3.8, DIAL_LIGHT, k, 0.62);
    kit.pool(land.x, land.z, 7, DIAL_LIGHT, 0.12);
  }
  return { top: tip.clone(), beacon: face };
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
export function buildLandmark(kit: Kit, kind: Archetype, m: Matrix4, layer = 2): LandmarkInfo {
  const b = BUILDERS[kind];
  LL = layer;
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
