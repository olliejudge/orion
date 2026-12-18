// The filler: instanced terraced houses (bodies, roofs, chimneys) and their
// windows. A neighbourhood's lit-window ratio follows its activity.

import { BoxGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, Euler, Vector3, Object3D } from "three";
import type { House, Neighbourhood } from "../plan/neighbourhood";
import { gableGeometry } from "./kit";
import type { Materials } from "./materials";
import { PALETTE } from "./palette";

const WINDOW_LIT = new Color(PALETTE.window).multiplyScalar(2.4);
const WINDOW_ODD = new Color(PALETTE.seaGlass).multiplyScalar(1.8);
const WINDOW_DARK = new Color(0x0e131d);

export interface HouseLayer {
  root: Object3D;
  /** Chimney tops, for smoke. */
  chimneys: Vector3[];
  /** Sets how many windows are lit in a plot (0..1). */
  setLit(plotIndex: number, ratio: number): void;
  /** A random lit window's position in a plot (for flashes and lanterns). */
  windowIn(plotIndex: number, u: number): Vector3 | null;
}

interface Win {
  plot: number;
  threshold: number;
  odd: boolean;
  at: Vector3;
}

export function buildHouses(hoods: Neighbourhood[], m: Materials, shadows: boolean): HouseLayer {
  const houses: { h: House; plot: number }[] = hoods.flatMap((hood, plot) => hood.houses.map((h) => ({ h, plot })));
  const bodies = houses.length + houses.filter((x) => x.h.jetty).length;
  const body = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), m.instanced, bodies);
  const roof = new InstancedMesh(gableGeometry(1, 1, 1), m.instanced, houses.length);
  const chimneyCount = houses.filter((x) => x.h.chimney).length;
  const chimney = new InstancedMesh(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), m.instanced, chimneyCount);
  for (const mesh of [body, roof, chimney]) {
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
  }
  const wins: Win[] = [];
  const chimneys: Vector3[] = [];
  const base = new Matrix4();
  const local = new Matrix4();
  const out = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const v = new Vector3();
  const s = new Vector3();
  let bi = 0;
  let ci = 0;
  const wall = new Color();
  houses.forEach(({ h, plot }, i) => {
    base.compose(v.set(h.x, 0, h.z), q.setFromEuler(e.set(0, h.rotY, h.lean, "YXZ")), s.set(1, 1, 1));
    const place = (mesh: InstancedMesh, idx: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color): void => {
      local.compose(v.set(x, y, z), q.identity(), s.set(sx, sy, sz));
      out.multiplyMatrices(base, local);
      mesh.setMatrixAt(idx, out);
      mesh.setColorAt(idx, color);
    };
    wall.setHex(PALETTE.walls[h.wall] ?? PALETTE.walls[0]);
    if (h.jetty) {
      const low = h.h * 0.45;
      place(body, bi++, 0, 0, 0, h.w, low, h.d, wall);
      place(body, bi++, 0, low, 0.15, h.w + 0.3, h.h - low, h.d + 0.3, wall);
    } else place(body, bi++, 0, 0, 0, h.w, h.h, h.d, wall);
    const overhang = h.jetty ? 0.5 : 0.3;
    place(roof, i, 0, h.h, h.jetty ? 0.15 : 0, h.w + overhang, h.roofH, h.d + overhang, new Color(PALETTE.roofs[h.roof] ?? PALETTE.roofs[0]));
    if (h.chimney) {
      const cx = h.w * 0.28 * (h.lights.length % 2 ? 1 : -1);
      const ch = h.roofH * 0.75 + 0.9;
      place(chimney, ci++, cx, h.h, -h.d * 0.15, 0.45, ch, 0.45, wall);
      chimneys.push(new Vector3(cx, h.h + ch, -h.d * 0.15).applyMatrix4(base));
    }
    // Windows on the front (facing the landmark) and the back.
    const cols = h.w > 2.8 ? 3 : 2;
    const floors = Math.floor(h.lights.length / cols);
    for (let f = 0; f < floors; f++) {
      const y = 1.0 + f * 1.6;
      if (y + 0.55 > h.h) break;
      for (let c = 0; c < cols; c++) {
        const x = (c - (cols - 1) / 2) * (h.w / cols);
        const t = h.lights[f * cols + c] ?? 0.5;
        for (const side of [1, -1]) {
          const z = side * (h.d / 2 + (h.jetty && y > h.h * 0.45 ? 0.32 : 0.03));
          wins.push({ plot, threshold: side > 0 ? t : (t * 7.3) % 1, odd: (t * 1000) % 12 < 1, at: new Vector3(x, y, z).applyMatrix4(base) });
        }
      }
    }
  });
  const win = new InstancedMesh(new PlaneGeometry(0.42, 0.62), m.litInstanced, wins.length);
  win.instanceColor = new InstancedBufferAttribute(new Float32Array(wins.length * 3), 3);
  // Orient each window with its house: rebuild from the house matrix.
  let wi = 0;
  houses.forEach(({ h }) => {
    base.compose(v.set(h.x, 0, h.z), q.setFromEuler(e.set(0, h.rotY, h.lean, "YXZ")), s.set(1, 1, 1));
    const cols = h.w > 2.8 ? 3 : 2;
    const floors = Math.floor(h.lights.length / cols);
    for (let f = 0; f < floors; f++) {
      const y = 1.0 + f * 1.6;
      if (y + 0.55 > h.h) break;
      for (let c = 0; c < cols; c++) {
        const x = (c - (cols - 1) / 2) * (h.w / cols);
        for (const side of [1, -1]) {
          const z = side * (h.d / 2 + (h.jetty && y > h.h * 0.45 ? 0.32 : 0.03));
          local.compose(v.set(x, y, z), q.setFromEuler(e.set(0, side > 0 ? 0 : Math.PI, 0)), s.set(1, 1, 1));
          out.multiplyMatrices(base, local);
          win.setMatrixAt(wi++, out);
        }
      }
    }
  });
  const ratios = hoods.map(() => 0.4);
  const paint = (plot: number | null): void => {
    wins.forEach((w, i) => {
      if (plot !== null && w.plot !== plot) return;
      const lit = w.threshold < (ratios[w.plot] ?? 0.4);
      win.setColorAt(i, lit ? (w.odd ? WINDOW_ODD : WINDOW_LIT) : WINDOW_DARK);
    });
    if (win.instanceColor) win.instanceColor.needsUpdate = true;
  };
  paint(null);
  const root = new Object3D();
  root.add(body, roof, chimney, win);
  return {
    root,
    chimneys,
    setLit(plot, ratio) {
      if (Math.abs((ratios[plot] ?? 0) - ratio) < 0.02) return;
      ratios[plot] = ratio;
      paint(plot);
    },
    windowIn(plot, u) {
      const mine = wins.filter((w) => w.plot === plot && w.threshold < (ratios[plot] ?? 0));
      return mine.length ? (mine[Math.floor(u * mine.length)]?.at.clone() ?? null) : null;
    },
  };
}
