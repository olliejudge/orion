// The landmarks: one per project, about fifteen silhouettes that should read
// from across the river as remembered rather than real (too tall, crooked,
// details exaggerated). Built from the kit's primitives into the merged
// city; their lights are painted glows. Local +z faces the river.

import { Color, ConeGeometry, CylinderGeometry, CircleGeometry, ExtrudeGeometry, Shape, SphereGeometry, TorusGeometry, Vector3, type Matrix4 } from "three";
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

const BUILDERS: Record<Archetype, Builder> = {
  // Provisional: an octagonal shaft, a drum with one huge clock face per side,
  // an open lantern and a needle spire with four finials. Redesign pending.
  clockTower(kit, m) {
    const tm = mul(m, shearXY(0.02, -0.01));
    kit.add(frustum(7, 7, 2.5, 0.86), tm, P.stone, 0);
    kit.add(cyl(2.6, 3.0, 20, 8), mul(tm, T(0, 2.5, 0)), DARK);
    for (const y of [8, 14, 20]) kit.add(cyl(3.05 - y * 0.02, 3.05 - y * 0.02, 0.3, 8), mul(tm, T(0, y, 0)), P.trim, 0);
    kit.add(cyl(3.6, 3.2, 6, 8), mul(tm, T(0, 22.5, 0)), "#303a3c", 0);
    kit.add(cyl(3.9, 3.9, 0.4, 8), mul(tm, T(0, 28.5, 0)), P.trim, 0);
    for (let a = 0; a < 4; a++) {
      const fm = mul(tm, RY((a * Math.PI) / 2), T(0, 25.5, 3.42));
      kit.addLit(new CircleGeometry(2.5, 20), fm, new Color(1.55, 1.38, 1.0));
      kit.box(mul(fm, T(0, 0, 0.05), RZ(0.9)), 0.18, 2.1, 0.06, P.iron, 0);
      kit.box(mul(fm, T(0, 0, 0.08), RZ(-0.35)), 0.14, 3.6, 0.06, P.iron, 0);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 2.2, 30.4, Math.cos(a) * 2.2)), 0.3, 3.4, 0.3, DARK, 0);
    }
    kit.addLit(cyl(1.6, 1.6, 2.6, 8), mul(tm, T(0, 29, 0)), warm(1.6));
    kit.add(cyl(2.6, 2.7, 0.4, 8), mul(tm, T(0, 32.1, 0)), P.trim, 0);
    kit.add(cone(2.4, 13, 8), mul(tm, T(0, 32.5, 0), shearXY(0.06, 0.02)), P.roofs[1], 0);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      kit.add(cone(0.4, 4), mul(tm, T(Math.sin(a) * 3.6, 28.7, Math.cos(a) * 3.6)), P.roofs[2], 0);
    }
    for (let f = 0; f < 3; f++) for (let a = 0; a < 4; a++) kit.win(tm, (a * Math.PI) / 2, 2.75, 0, 6 + f * 5.5, 0.55, 1.3, kit.r() < 0.55);
    return { top: 46, beacon: new Vector3(0, 25.5, 3.6) };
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
  // A striped tower would be a lighthouse anywhere; this one is tall, thin
  // and leaning, with an oversized lantern room. No beam: it pulses.
  lighthouse(kit, m) {
    const tm = mul(m, shearXY(-0.025, 0));
    kit.add(cyl(3.4, 3.8, 1.6, 10), tm, P.stone, 0);
    for (let i = 0; i < 4; i++) kit.add(cyl(1.9 - i * 0.2, 2.1 - i * 0.2, 5, 10), mul(tm, T(0, 1.6 + i * 5, 0)), i % 2 ? "#3a3236" : "#26303a", 0);
    kit.add(cyl(2.7, 2.4, 0.4, 10), mul(tm, T(0, 21.6, 0)), P.trim, 0);
    kit.addLit(cyl(1.5, 1.5, 2.8, 10), mul(tm, T(0, 22, 0)), warm(2.2));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      kit.box(mul(tm, T(Math.sin(a) * 1.55, 23.4, Math.cos(a) * 1.55)), 0.15, 2.8, 0.15, P.iron, 0);
    }
    kit.add(new SphereGeometry(1.8, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2), mul(tm, T(0, 24.8, 0)), P.roofs[0], 0);
    kit.add(cyl(0.05, 0.25, 2.4, 4), mul(tm, T(0, 26.4, 0)), P.iron, 0);
    for (let i = 0; i < 4; i++) kit.win(tm, kit.rr(0, 6.28), 1.95 - i * 0.2, 0, 4 + i * 5, 0.4, 0.8, true);
    kit.glow(...at(tm, 0, 23.4, 0), P.gaslight, 9, 2.6, 0.3);
    return { top: 27, beacon: new Vector3(0, 23.4, 0) };
  },
  observatory(kit, m) {
    house(kit, 0, -1, 0, 7, 6, 2, { shop: false, smoke: 0 });
    kit.add(cyl(3.2, 3.4, 4, 14), mul(m, T(0, 3.4, -1)), DARK, 0);
    kit.add(new SphereGeometry(3.3, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), mul(m, T(0, 7.4, -1)), "#3b4a4c", 0);
    kit.box(mul(m, T(0, 9.8, 0.4), RX(-0.35)), 0.8, 4.8, 0.4, P.iron, 0);
    kit.addLit(BOX, mul(m, T(0, 9.6, 0.62), RX(-0.35), S(0.5, 4.2, 0.1)), warm(1.4));
    kit.add(cyl(0.45, 0.55, 5.5, 8), mul(m, T(0.4, 9.5, 0.6), RX(-0.9), RZ(0.2)), P.iron, 0);
    return { top: 12, beacon: new Vector3(0, 11, 0.6) };
  },
  foundry(kit, m) {
    kit.box(mul(m, T(0, 3.2, 0)), 12, 6.4, 8, "#231f22");
    for (let i = 0; i < 4; i++) kit.add(gable(2.9, 8, 2.2), mul(m, T(-4.5 + i * 3, 6.4, 0), RY(Math.PI / 2)), P.roofs[3], 0);
    for (const [x, h] of [[-4, 20], [3.5, 24]] as const) {
      kit.add(cyl(0.7, 1.2, h, 8), mul(m, T(x, 0, -2.5), shearXY(0.015, 0)), "#1a2024", 0);
      kit.smokes.push(at(m, x, h + 0.5, -2.5, true), at(m, x, h + 0.5, -2.5, true));
    }
    kit.addLit(BOX, mul(m, T(0, 1.6, 4.02), S(3, 3.2, 0.05)), new Color(P.furnace).multiplyScalar(2.4));
    windows(kit, m, 4.01, 10, 5, 4.6, 0.7, 1.4, 0.8);
    kit.glow(...at(m, 0, 1.8, 4.6), P.furnace, 7, 1.8, 0.6);
    kit.pool(...xz(m, 0, 6), 6, P.furnace, 0.5);
    return { top: 24, beacon: new Vector3(0, 2, 4.4) };
  },
  gasworks(kit, m) {
    const R = 7;
    const N = 12;
    kit.add(cyl(R - 0.6, R - 0.6, 5, 20), m, "#1a2226");
    kit.add(new SphereGeometry(R - 0.6, 20, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.16, 1), mul(m, T(0, 5, 0)), "#222b2e", 0);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      kit.add(cyl(0.14, 0.22, 13, 5), mul(m, T(Math.cos(a) * R, 0, Math.sin(a) * R)), P.iron, 0);
    }
    for (const y of [4.4, 8.6, 12.8]) kit.add(new TorusGeometry(R, 0.12, 3, N).rotateX(Math.PI / 2), mul(m, T(0, y, 0)), P.iron, 0);
    kit.glow(...at(m, R, 13.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    kit.glow(...at(m, -R, 13.3, 0), "#ff5a3a", 1.4, 2.4, 0.5);
    return { top: 13.5, beacon: new Vector3(0, 6, 0) };
  },
  // The crooked bookshop: jettied storeys leaning hard, a lit bay of books.
  bookshop(kit, m) {
    let y = 0;
    for (let f = 0; f < 5; f++) {
      const w = 4.2 + f * 0.35;
      const fm = mul(m, T(f * 0.22, y, f * 0.18), RZ(-0.03 * f));
      kit.box(mul(fm, T(0, FH * 0.55, 0)), w, FH * 1.1, 4.4 + f * 0.25, P.walls[(f * 3) % 7] ?? DARK);
      windows(kit, fm, 2.2 + f * 0.13, w - 1, 2, FH * 0.6, 0.6, 0.85, 0.75);
      y += FH * 1.1;
    }
    kit.add(gable(5.6, 5.8, 3.6), mul(m, T(1.1, y, 0.9), RZ(-0.15)), P.roofs[1], 0);
    kit.addLit(BOX, mul(m, T(0, 1, 2.45), S(3, 1.5, 0.5)), warm(2.6));
    kit.box(mul(m, T(1.9, 2.8, 2.7)), 0.12, 0.12, 1.2, P.iron, 0);
    kit.addLit(BOX, mul(m, T(1.9, 2.4, 3.2), S(0.9, 0.6, 0.06)), warm(1.4));
    kit.pool(...xz(m, 0, 4), 4, P.win[0], 0.5);
    return { top: y + 3.6, beacon: new Vector3(0, 1.2, 2.7) };
  },
  printingHouse(kit, m) {
    kit.box(mul(m, T(0, 6, 0)), 9, 12, 7, "#262b2a");
    kit.add(frustum(9.4, 7.4, 3.5, 0.6), mul(m, T(0, 12, 0)), P.roofs[2], 0);
    for (let f = 0; f < 4; f++) windows(kit, m, 3.51, 8, 5, 1.6 + f * 2.8, 0.8, 1.6, 0.7);
    kit.addLit(BOX, mul(m, T(0, 10.6, 3.6), S(6, 1, 0.1)), warm(1.8));
    kit.add(cyl(0.6, 0.8, 6, 6), mul(m, T(3, 13, -1.5)), "#1a2024", 0);
    kit.smokes.push(at(m, 3, 19.4, -1.5, true));
    return { top: 19, beacon: new Vector3(0, 10.6, 3.8) };
  },
  telegraphOffice(kit, m) {
    kit.box(mul(m, T(0, 4.5, 0)), 8, 9, 6, "#232831");
    kit.add(gable(8, 6, 3), mul(m, T(0, 9, 0)), P.roofs[0], 0);
    for (let f = 0; f < 3; f++) windows(kit, m, 3.01, 7, 4, 1.6 + f * 2.6, 0.7, 1.5, 0.6);
    const mm = mul(m, T(0, 12, 0));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      kit.box(mul(mm, T(Math.sin(a) * 0.9, 6, Math.cos(a) * 0.9), RX(Math.cos(a) * 0.08), RZ(-Math.sin(a) * 0.08)), 0.14, 12, 0.14, P.iron, 0);
    }
    for (let y = 2; y < 12; y += 2.2) kit.box(mul(mm, T(0, y, 0)), 3.2 - y * 0.18, 0.1, 0.1, P.iron, 0);
    for (let i = 0; i < 5; i++) kit.twigs.push(...lineTo(mm, [0, 6 + i * 1.2, 0], [kit.rr(-26, 26), -4 - i, kit.rr(-26, -8)]));
    kit.glow(...at(mm, 0, 12.4, 0), "#ff4a3a", 1.2, 2.6, 0.8);
    return { top: 24.5, beacon: new Vector3(0, 24, 0) };
  },
  bank(kit, m) {
    kit.box(mul(m, T(0, 0.6, 0.5)), 11, 1.2, 9, P.stone, 0);
    kit.box(mul(m, T(0, 5.2, -0.8)), 10, 8, 6.5, "#2b2d30");
    for (let i = 0; i < 6; i++) kit.add(cyl(0.38, 0.45, 6.8, 8), mul(m, T(-4.2 + i * 1.68, 1.2, 3.6)), "#3a4446", 0);
    kit.box(mul(m, T(0, 8.3, 3)), 10.4, 0.8, 2, P.trim, 0);
    kit.add(gable(10.4, 3.2, 2.2, 0.1), mul(m, T(0, 8.7, 3)), P.stone, 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 2.45, 7, 4, 3.4 + f * 3, 0.7, 1.8, 0.5);
    kit.add(frustum(10.2, 6.7, 2, 0.5), mul(m, T(0, 9.2, -0.8)), P.roofs[3], 0);
    kit.glow(...at(m, -2.8, 3, 4.4), P.gaslight, 3, 1.9, 1);
    kit.glow(...at(m, 2.8, 3, 4.4), P.gaslight, 3, 1.9, 1);
    return { top: 11.5, beacon: new Vector3(0, 9.2, 3.5) };
  },
  clockmaker(kit, m) {
    house(kit, 0, 0, 0, 4.4, 5, 4, { shop: true, lean: 0.06, smoke: 0.6 });
    const bm = mul(m, T(1.4, 4.4, 2.6));
    kit.box(mul(bm, T(0, 0, 0.6)), 0.12, 0.12, 1.4, P.iron, 0);
    kit.add(cyl(0.95, 0.95, 0.25, 16).rotateX(Math.PI / 2), mul(bm, T(0, -1.1, 1.3)), P.iron, 0);
    kit.addLit(new CircleGeometry(0.8, 16), mul(bm, T(0, -1.1, 1.45)), new Color(1.5, 1.35, 1));
    kit.addLit(new CircleGeometry(0.8, 16), mul(bm, T(0, -1.1, 1.15), RY(Math.PI)), new Color(1.5, 1.35, 1));
    return { top: 11, beacon: new Vector3(1.4, 3.3, 3.9) };
  },
  guildhall(kit, m) {
    kit.box(mul(m, T(0, 4.5, 0)), 7, 9, 12, "#2b262c");
    kit.add(gable(12, 7, 6), mul(m, T(0, 9, 0), RY(Math.PI / 2)), P.roofs[1], 0);
    for (let i = 0; i < 4; i++)
      for (const s of [-1, 1]) {
        const wm = mul(m, RY((s * Math.PI) / 2));
        kit.win(wm, 0, 3.5, -4.5 + i * 3, 4.5, 1.1, 4.2, true);
      }
    kit.win(m, 0, 6, 0, 5, 2.2, 5, true);
    kit.box(mul(m, T(0, 15.5, 0)), 1.6, 2.4, 1.6, DARK, 0);
    kit.addLit(BOX, mul(m, T(0, 15.6, 0), S(1.2, 1.4, 1.7)), new Color(P.gaslight).multiplyScalar(2));
    kit.add(cone(1.3, 6, 4).rotateY(Math.PI / 4), mul(m, T(0, 16.7, 0), shearXY(0.05, 0)), P.roofs[0], 0);
    kit.glow(...at(m, 0, 15.6, 0), P.gaslight, 6, 2.2, 0.6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      kit.glow(...at(m, Math.cos(a) * 6.5, 2.4, 8 + Math.sin(a) * 2), P.gaslight, 2.6, 1.9, 1);
    }
    return { top: 22.7, beacon: new Vector3(0, 15.6, 0) };
  },
  customsHouse(kit, m) {
    kit.box(mul(m, T(0, 3.5, 0)), 18, 7, 7, "#262b2a");
    kit.add(frustum(18.4, 7.4, 2.4, 0.55), mul(m, T(0, 7, 0)), P.roofs[2], 0);
    for (let i = 0; i < 10; i++) kit.add(cyl(0.3, 0.35, 4.5, 6), mul(m, T(-8 + i * 1.78, 0, 3.9)), "#3a4446", 0);
    kit.box(mul(m, T(0, 4.7, 4)), 18, 0.5, 1.3, P.trim, 0);
    for (let f = 0; f < 2; f++) windows(kit, m, 3.51, 16, 9, 1.8 + f * 3, 0.7, 1.5, 0.55);
    kit.add(cyl(1.8, 2, 3, 8), mul(m, T(0, 8.8, 0)), DARK, 0);
    kit.add(new SphereGeometry(1.9, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), mul(m, T(0, 11.8, 0)), "#3b4a4c", 0);
    kit.add(cyl(0.05, 0.12, 2.5, 4), mul(m, T(0, 13.6, 0)), P.iron, 0);
    windows(kit, mul(m, T(0, 8.8, 0)), 1.95, 2.5, 2, 1.5, 0.5, 1.4, 0.9);
    return { top: 16, beacon: new Vector3(0, 11, 0) };
  },
  glasshouse(kit, m) {
    const glass = new Color(P.seaGlass).multiplyScalar(0.3);
    kit.box(mul(m, T(0, 0.4, 0)), 12, 0.8, 7, P.stone, 0);
    // Dark glass, lit from within in a few panes.
    const vault = new CylinderGeometry(3.4, 3.4, 11.4, 14, 1, true, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).scale(1, 1.4, 1);
    kit.add(vault, mul(m, T(0, 0.8, 0)), P.darkGlass, 0);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) if (kit.r() < 0.6) kit.addLit(BOX, mul(m, T(-4.8 + i * 1.6, 3.2, s * 2.9), RX(s * 0.55), S(1.3, 1.6, 0.05)), glass);
    for (let i = 0; i < 8; i++) kit.add(new TorusGeometry(3.42, 0.08, 3, 12, Math.PI).rotateY(Math.PI / 2).scale(1, 1.4, 1), mul(m, T(-5.6 + i * 1.6, 0.8, 0)), P.iron, 0);
    kit.add(cyl(1.4, 1.6, 2, 8), mul(m, T(0, 5.3, 0)), P.iron, 0);
    kit.addLit(new SphereGeometry(1.6, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), mul(m, T(0, 7.3, 0)), glass);
    kit.glow(...at(m, 0, 3.5, 0), P.seaGlass, 7, 0.45, 0.1);
    kit.pool(...xz(m, 0, 0), 9, P.seaGlass, 0.35);
    return { top: 9, beacon: new Vector3(0, 7.5, 0) };
  },
  theatre(kit, m) {
    kit.box(mul(m, T(0, 5.5, -1)), 10, 11, 9, "#30282a");
    kit.add(gable(10.2, 9, 3), mul(m, T(0, 11, -1)), P.roofs[3], 0);
    kit.box(mul(m, T(0, 7, 3.7)), 11, 14, 0.8, "#352b28");
    const arch = new Shape();
    arch.moveTo(-5.5, 0);
    arch.lineTo(5.5, 0);
    arch.lineTo(5.5, 3);
    arch.quadraticCurveTo(0, 6.5, -5.5, 3);
    arch.closePath();
    const ag = new ExtrudeGeometry(arch, { depth: 0.8, bevelEnabled: false, curveSegments: 8 });
    kit.add(ag, mul(m, T(0, 14, 3.3)), "#352b28", 0);
    ag.dispose();
    kit.box(mul(m, T(0, 3.6, 5)), 9, 0.4, 2.6, P.trim, 0);
    kit.addLit(BOX, mul(m, T(0, 3.95, 5)), new Color(P.win[3]).multiplyScalar(2.6));
    kit.addLit(BOX, mul(m, T(0, 3.95, 5), S(8.6, 0.25, 0.08)), new Color(P.win[3]).multiplyScalar(2.6));
    for (let i = 0; i < 3; i++) kit.win(m, 0, 4.15, -3 + i * 3, 1.6, 1.6, 2.8, true, true);
    for (let i = 0; i < 3; i++) kit.win(m, 0, 4.15, -3 + i * 3, 7.5, 1.1, 3.2, kit.r() < 0.7);
    for (const x of [-5, 5]) {
      kit.add(cyl(0.05, 0.07, 4.5, 4), mul(m, T(x, 14, 3.6)), P.iron, 0);
      kit.box(mul(m, T(x + 0.7, 17.8, 3.6), RZ(-0.15)), 1.4, 0.8, 0.04, "#5a2a2c", 0);
    }
    kit.pool(...xz(m, 0, 7), 6, P.win[3], 0.55);
    return { top: 20, beacon: new Vector3(0, 4, 5.4) };
  },
  townhouse(kit) {
    house(kit, 0, 0, 0, 6, 6, 5, { shop: true });
    return { top: 13, beacon: new Vector3(0, 6, 3) };
  },
};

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
