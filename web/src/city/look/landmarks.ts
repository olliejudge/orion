// Landmark builders: one silhouette per archetype, from primitives. These are
// placeholders for the art direction's real landmarks: each returns the same
// handles (top, smoke stacks, animation, reactions to events) so a better
// model can replace one builder without touching the rest.

import { AdditiveBlending, CanvasTexture, Color, ConeGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Vector3, type Object3D } from "three";
import type { Archetype } from "../plan/landmarks";
import { rng, range } from "../rand";
import { Kit } from "./kit";
import type { Materials } from "./materials";
import { PALETTE as P } from "./palette";

export interface Landmark {
  root: Group;
  /** Local point above the landmark (fireworks, paper lanterns). */
  top: Vector3;
  /** Local smoke stack tops. */
  stacks: Vector3[];
  /** Local lights: position, colour, halo size. */
  lights: { at: Vector3; color: Color; size: number }[];
  update(t: number, dt: number): void;
  /** Something happened here: 1 = a strong moment (merge), 0.5 = a small one (commit). */
  react(kind: "flare" | "sweep" | "bell" | "release", strength: number): void;
}

/** Fades a beam out along its length and towards its edges. */
function beamFade(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 128;
  const g = c.getContext("2d");
  if (g) {
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.3, "rgba(255,255,255,.5)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 4, 128);
  }
  return new CanvasTexture(c);
}

const lit = (hex: number, k = 1.8): Color => new Color(hex).multiplyScalar(k);

interface Ctx {
  m: Materials;
  shadows: boolean;
  seed: number;
}

type Builder = (c: Ctx) => Landmark;

function base(kit: Kit, c: Ctx, top: number, extra: Partial<Landmark> = {}): Landmark {
  const root = kit.build({ solid: c.m.solid, lit: c.m.lit }, c.shadows);
  return { root, top: new Vector3(0, top, 0), stacks: [], lights: [], update: () => {}, react: () => {}, ...extra };
}

/** A part that animates on its own: its own merged mesh. */
function part(kit: Kit, c: Ctx): Group {
  return kit.build({ solid: c.m.solid, lit: c.m.lit }, c.shadows);
}

function windows(kit: Kit, w: number, h: number, d: number, rows: number, cols: number, y0: number, r: () => number, ratio = 0.6): void {
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const on = r() < ratio;
      const x = (j - (cols - 1) / 2) * (w / cols);
      const y = y0 + i * (h / rows);
      for (const side of [1, -1])
        kit.box(0.42, 0.62, 0.06, on ? lit(r() < 0.08 ? P.seaGlass : P.window, 2.2) : 0x0e131d, { x, y, z: side * (d / 2 + 0.02), lit: on });
    }
}

const clockTower: Builder = (c) => {
  const k = new Kit();
  k.box(4.4, 1, 4.4, P.stone).box(3.8, 11, 3.8, P.stoneLight, { y: 1 }).box(4.2, 0.5, 4.2, P.stone, { y: 12 });
  k.box(3.4, 4, 3.4, P.stone, { y: 12.5 });
  for (const [x, z, ry] of [[0, 1.72, 0], [0, -1.72, Math.PI], [1.72, 0, Math.PI / 2], [-1.72, 0, -Math.PI / 2]] as const)
    k.cyl(1.25, 1.25, 0.08, lit(P.moon, 1.6), { x, y: 14.5, z, rx: Math.PI / 2, ry, lit: true }, 20);
  for (const [x, z] of [[1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4]]) k.box(0.35, 3, 0.35, P.stone, { x, y: 16.5, z });
  k.box(3.6, 0.4, 3.6, P.stone, { y: 19.5 }).cone(2.6, 7.5, P.roofs[0], { y: 19.9 }, 4).sphere(0.18, lit(P.gas, 3), { y: 27.5, lit: true });
  const lm = base(k, c, 28);
  const hands: Object3D[] = [];
  for (const [z, ry] of [[1.82, 0], [-1.82, Math.PI]] as const) {
    for (const len of [0.75, 1.05]) {
      const hk = new Kit().box(0.09, len, 0.05, 0x10141c, { z: 0 });
      const h = part(hk, c);
      h.position.set(0, 14.5, z);
      h.rotation.y = ry;
      h.userData.len = len;
      lm.root.add(h);
      hands.push(h);
    }
  }
  lm.update = () => {
    const d = new Date();
    const min = d.getMinutes() + d.getSeconds() / 60;
    const hr = (d.getHours() % 12) + min / 60;
    hands.forEach((h, i) => (h.rotation.z = -((i % 2 ? min / 60 : hr / 12) * Math.PI * 2) * (i >= 2 ? -1 : 1)));
  };
  return lm;
};

const tallShip: Builder = (c) => {
  const k = new Kit();
  k.box(13, 2.4, 3.8, P.wood, { y: -1 }).cone(1.9, 4, P.wood, { x: 8.4, y: 0.2, rz: -Math.PI / 2 }, 4);
  k.box(13.2, 0.3, 3.9, 0x3a2e2a, { y: 1.4 }).box(3, 1.6, 3.6, P.wood, { x: -5, y: 1.4 });
  windows(k, 10, 0.6, 3.8, 1, 8, -0.2, rng(c.seed), 0.7);
  const masts = [[-3.2, 13], [1, 16], [5, 12]] as const;
  for (const [x, h] of masts) {
    k.cyl(0.14, 0.2, h, P.wood, { x, y: 1.4 });
    for (let i = 1; i <= 3; i++) k.box(0.16, 0.16, 4.6 - i * 0.8, P.wood, { x, y: 1.4 + h * (0.3 + i * 0.18) });
  }
  k.cyl(0.08, 0.08, 9, P.wood, { x: 9, y: 2, rz: -1.1 });
  const lm = base(k, c, 18);
  const sails = new Kit();
  for (const [x, h] of masts) for (let i = 1; i <= 3; i++) sails.box(0.06, h * 0.15, 4.2 - i * 0.8, 0x8c8a86, { x: x + 0.15, y: 1.4 + h * (0.3 + i * 0.18) - h * 0.15 });
  const sailMesh = part(sails, c);
  lm.root.add(sailMesh);
  lm.lights.push({ at: new Vector3(1, 17.6, 0), color: lit(P.seaGlass, 2), size: 3.2 }, { at: new Vector3(-6.2, 3.2, 0), color: lit(P.gas, 1.3), size: 2 });
  let unfurl = 0;
  lm.update = (t, dt) => {
    lm.root.position.y = -0.2 + Math.sin(t * 0.7) * 0.12;
    lm.root.rotation.x = Math.sin(t * 0.5) * 0.015;
    unfurl = Math.max(0, unfurl - dt / 40);
    sailMesh.scale.y = 0.35 + 0.65 * Math.min(1, unfurl * 3);
  };
  lm.react = (kind) => {
    if (kind === "release" || kind === "bell") unfurl = 1;
  };
  return lm;
};

const lighthouse: Builder = (c) => {
  const k = new Kit();
  k.cyl(3, 3.4, 1.2, P.stone, {}, 12);
  for (let i = 0; i < 6; i++) k.cyl(1.9 - (i + 1) * 0.11, 1.9 - i * 0.11, 2.4, i % 2 ? 0x8f8a86 : 0x3a2328, { y: 1.2 + i * 2.4 }, 12);
  k.torus(1.6, 0.12, P.iron, { y: 15.8, rx: Math.PI / 2 }).cyl(1.6, 1.6, 0.2, P.iron, { y: 15.4 }, 12);
  k.cyl(1, 1, 1.8, lit(P.moon, 2.2), { y: 15.6, lit: true }, 10).cone(1.3, 1.6, P.roofs[0], { y: 17.4 }, 10);
  const lm = base(k, c, 20);
  const beamMat = new MeshBasicMaterial({ color: lit(P.moon, 0.07), alphaMap: beamFade(), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: true });
  const beam = new Mesh(new ConeGeometry(4, 60, 16, 1, true).translate(0, -30, 0).rotateZ(Math.PI / 2), beamMat);
  const pivot = new Group();
  pivot.position.y = 16.5;
  pivot.add(beam);
  lm.root.add(pivot);
  lm.lights.push({ at: new Vector3(0, 16.5, 0), color: lit(P.moon, 2.2), size: 6 });
  let alarm = 0;
  lm.update = (t, dt) => {
    alarm = Math.max(0, alarm - dt / 8);
    pivot.rotation.y += dt * (0.5 + alarm * 2.5);
    beamMat.color.copy(lit(P.moon, 0.07)).lerp(lit(P.furnace, 0.2), Math.min(1, alarm * 1.5));
  };
  lm.react = (kind, s) => {
    if (kind === "sweep") alarm = Math.max(alarm, s);
  };
  return lm;
};

const observatory: Builder = (c) => {
  const k = new Kit();
  k.cyl(3.6, 3.8, 4.5, P.stoneLight, {}, 16).cyl(3.7, 3.7, 0.3, P.stone, { y: 4.5 }, 16);
  k.sphere(3.4, 0x2a3446, { y: 4.8 }, true);
  k.box(0.6, 3.2, 0.2, lit(P.seaGlass, 2), { y: 5.5, z: 3.1, rx: -0.5, lit: true });
  k.cyl(0.45, 0.6, 5, 0x2c3242, { y: 6.5, z: 1.2, rx: 0.9 });
  k.box(4, 3, 3.5, P.walls[1], { x: -4.5 }).gable(4.3, 1.6, 3.8, P.roofs[1], { x: -4.5, y: 3 });
  windows(k, 3.8, 1, 3.5, 1, 3, 1.2, rng(c.seed));
  const lm = base(k, c, 10);
  lm.lights.push({ at: new Vector3(0, 7, 3.2), color: lit(P.seaGlass, 1.5), size: 4 });
  return lm;
};

const foundry: Builder = (c) => {
  const k = new Kit();
  k.box(8.5, 5, 5.5, 0x4a2c2c).gable(9, 2.2, 6, P.roofs[2], { y: 5 });
  k.cyl(0.55, 0.75, 15, 0x3a2626, { x: -2.8, z: -1.6 }, 10).cyl(0.5, 0.7, 13, 0x3a2626, { x: 2.6, z: -1.8 }, 10);
  windows(k, 7.5, 2.5, 5.5, 2, 5, 1.2, rng(c.seed), 0.5);
  const lm = base(k, c, 16, { stacks: [new Vector3(-2.8, 15, -1.6), new Vector3(2.6, 13, -1.8)] });
  const doorMat = new MeshBasicMaterial({ color: lit(P.furnace, 1.6) });
  const dk = new Kit().box(2.2, 3, 0.1, 0xffffff, { z: 2.8 });
  const doorMesh = part(dk, c).children[0] as Mesh;
  doorMesh.material = doorMat;
  lm.root.add(doorMesh);
  lm.lights.push({ at: new Vector3(0, 1.6, 3.4), color: lit(P.furnace, 1.6), size: 6 });
  let heat = 0.3;
  lm.update = (t, dt) => {
    heat = Math.max(0.3, heat - dt / 6);
    doorMat.color.copy(lit(P.furnace, 1 + heat * 3 + Math.sin(t * 9) * 0.15 * heat));
  };
  lm.react = (kind, s) => {
    if (kind === "flare") heat = Math.max(heat, 0.5 + s);
  };
  return lm;
};

const gasworks: Builder = (c) => {
  const k = new Kit();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    k.cyl(0.16, 0.2, 12, P.iron, { x: Math.cos(a) * 4, z: Math.sin(a) * 4 }, 6);
  }
  for (const y of [4, 8, 12]) k.torus(4, 0.12, P.iron, { y, rx: Math.PI / 2 });
  const lm = base(k, c, 14);
  const tk = new Kit().cyl(3.6, 3.6, 1, 0x313a4a, {}, 20).cyl(3.4, 3.6, 0.04, 0x3a4458, { y: 1 }, 20);
  const tank = part(tk, c);
  tank.scale.set(1, 7, 1);
  lm.root.add(tank);
  lm.lights.push({ at: new Vector3(4, 12.3, 0), color: lit(P.furnace, 1.8), size: 1.5 });
  let load = 0.6;
  lm.update = (t, dt) => {
    load += ((0.5 + Math.sin(t * 0.05) * 0.15) - load) * dt * 0.2;
    tank.scale.y = 3 + load * 7.5;
  };
  lm.react = (_k, s) => (load = Math.min(1, load + s * 0.3));
  return lm;
};

const bookshop: Builder = (c) => {
  const k = new Kit();
  const r = rng(c.seed);
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const w = 4.4 + i * 0.45;
    const h = 2.6;
    k.box(w, h, 3.8 + i * 0.35, P.walls[i % 4] ?? P.walls[0], { y, z: i * 0.2, ry: range(r, -0.06, 0.06) });
    windows(k, w - 0.6, 1, 3.8 + i * 0.35, 1, 3, y + 0.9, r, 0.75);
    y += h;
  }
  k.gable(6.6, 3.4, 5.4, P.roofs[2], { y, z: 0.6, rz: 0.06 });
  k.box(3.2, 1.6, 0.8, lit(P.window, 2.4), { y: 0.5, z: 2.2, lit: true });
  return base(k, c, y + 4, { lights: [{ at: new Vector3(0, 1.4, 3), color: lit(P.window, 1.2), size: 6 }] });
};

const printingHouse: Builder = (c) => {
  const k = new Kit();
  k.box(9, 7.5, 5.5, P.walls[3]);
  for (let i = 0; i < 4; i++) k.gable(2.4, 1.8, 5.8, P.roofs[i % 3] ?? P.roofs[0], { x: -3.4 + i * 2.25, y: 7.5, ry: 0 });
  windows(k, 8.4, 6, 5.5, 3, 6, 1, rng(c.seed), 0.7);
  k.box(1.6, 1, 1, P.wood, { x: 5.6, z: 3 }).torus(0.4, 0.08, P.iron, { x: 5.1, y: 0.4, z: 3.55 }).torus(0.4, 0.08, P.iron, { x: 6.1, y: 0.4, z: 3.55 });
  return base(k, c, 11);
};

const telegraphOffice: Builder = (c) => {
  const k = new Kit();
  k.box(5, 6, 4.2, P.stoneLight).gable(5.4, 1.8, 4.6, P.roofs[0], { y: 6 });
  windows(k, 4.4, 4, 4.2, 2, 3, 1.2, rng(c.seed));
  k.cyl(0.14, 0.2, 15, P.wood, { x: 0, y: 7 });
  for (let i = 0; i < 4; i++) {
    const y = 14 + i * 1.8;
    k.box(3.4 - i * 0.5, 0.14, 0.14, P.wood, { y });
    for (const x of [-1, 1]) k.sphere(0.1, lit(P.seaGlass, 1.4), { x: x * (1.5 - i * 0.25), y: y + 0.15, lit: true });
  }
  const lm = base(k, c, 22);
  lm.lights.push({ at: new Vector3(0, 21.8, 0), color: lit(P.seaGlass, 1.6), size: 2.4 });
  return lm;
};

const bank: Builder = (c) => {
  const k = new Kit();
  k.box(8.5, 0.8, 6.5, P.stone).box(7.5, 6.5, 5, P.stoneLight, { y: 0.8, z: -0.6 });
  for (let i = 0; i < 6; i++) k.cyl(0.32, 0.38, 5.4, 0x8d97a8, { x: -3.2 + i * 1.28, y: 0.8, z: 2.4 }, 10);
  k.box(8.2, 0.7, 1.6, P.stoneLight, { y: 6.2, z: 2.3 }).gable(8.2, 1.6, 1.6, P.stoneLight, { y: 6.9, z: 2.3, ry: 0 });
  k.gable(7.8, 2, 5.4, P.roofs[0], { y: 7.3, z: -0.6 });
  k.box(1.6, 2.6, 0.1, lit(P.window, 1.6), { y: 0.8, z: 2, lit: true });
  return base(k, c, 11, { lights: [{ at: new Vector3(0, 2, 3), color: lit(P.window, 1), size: 4 }] });
};

const clockmaker: Builder = (c) => {
  const k = new Kit();
  k.box(3.6, 10, 3.6, P.walls[2]).gable(4, 2.6, 4, P.roofs[1], { y: 10 });
  windows(k, 3.2, 8.5, 3.6, 6, 3, 1, rng(c.seed), 0.85);
  k.box(0.1, 0.1, 1.6, P.iron, { y: 4, z: 2.6 });
  const lm = base(k, c, 14);
  const gear = part(new Kit().torus(0.7, 0.16, lit(P.gas, 1.2), { lit: true }), c);
  gear.position.set(0, 3.2, 3.3);
  lm.root.add(gear);
  lm.update = (_t, dt) => (gear.rotation.z += dt * 0.6);
  return lm;
};

const guildhall: Builder = (c) => {
  const k = new Kit();
  k.box(8, 6, 5.5, P.walls[1]).gable(8.4, 3.2, 6, P.roofs[0], { y: 6 });
  k.box(1.6, 2.4, 1.6, P.stone, { y: 8.4 }).cone(1.3, 2.2, P.roofs[1], { y: 10.8 }, 6);
  k.box(1.1, 1.2, 1.1, lit(P.gas, 2.4), { y: 9, lit: true });
  windows(k, 7, 4, 5.5, 2, 5, 1.3, rng(c.seed), 0.8);
  const lights = [];
  for (let i = 0; i < 6; i++) {
    const x = -3.3 + i * 1.32;
    k.box(0.28, 0.4, 0.28, lit(P.gas, 3), { x, y: 3.2, z: 3.1, lit: true });
    lights.push({ at: new Vector3(x, 3.4, 3.2), color: lit(P.gas, 0.8), size: 1.8 });
  }
  return base(k, c, 13.5, { lights });
};

const customsHouse: Builder = (c) => {
  const k = new Kit();
  k.box(10, 6, 4.4, P.stone).gable(10.4, 2.2, 4.8, P.roofs[2], { y: 6 });
  windows(k, 9.4, 4, 4.4, 2, 7, 1.2, rng(c.seed));
  k.box(1, 9, 1, P.iron, { x: 6.5, z: 2 });
  const lm = base(k, c, 11);
  const jib = part(new Kit().box(9, 0.5, 0.5, P.iron, { x: 3.5 }).box(0.06, 3, 0.06, P.iron, { x: 7.5, y: -3 }).box(0.8, 0.8, 0.8, P.wood, { x: 7.5, y: -3.6 }), c);
  jib.position.set(6.5, 9, 2);
  lm.root.add(jib);
  lm.update = (t) => (jib.rotation.y = Math.sin(t * 0.08) * 1.2 - 0.6);
  return lm;
};

const glasshouse: Builder = (c) => {
  const k = new Kit();
  k.box(9, 0.6, 5.5, P.stone);
  for (let i = 0; i <= 6; i++) k.torus(2.7, 0.07, P.iron, { x: -4.2 + i * 1.4, y: 0.6, ry: Math.PI / 2 });
  k.cyl(2.6, 2.6, 8.4, lit(0x4fae8a, 0.55), { x: -4.2, y: 0.6, rz: -Math.PI / 2, lit: true }, 16);
  k.cyl(1.4, 1.6, 3, lit(0x4fae8a, 0.5), { x: 0, y: 3, lit: true }, 12).sphere(1.4, lit(0x6fd0a8, 0.6), { y: 6, lit: true }, true);
  return base(k, c, 8.5, { lights: [{ at: new Vector3(0, 3, 0), color: lit(P.seaGlass, 0.9), size: 12 }] });
};

const theatre: Builder = (c) => {
  const k = new Kit();
  k.box(8, 8, 6.5, P.walls[0]).box(8.4, 2, 6.9, P.stone, { y: 8 }).cyl(2, 2, 2.4, P.stone, { y: 10 }, 12).sphere(2, P.roofs[2], { y: 12.4 }, true);
  windows(k, 7, 3, 6.5, 1, 5, 5, rng(c.seed), 0.7);
  const lm = base(k, c, 15);
  const bulbs = new MeshBasicMaterial({ vertexColors: true });
  const mk = new Kit();
  for (let i = 0; i < 12; i++) mk.sphere(0.12, lit(P.window, 3), { x: -3.3 + i * 0.6, y: 3.6, z: 3.5 });
  mk.box(7.6, 1, 0.3, P.iron, { y: 2.9, z: 3.4 });
  const marquee = mk.build({ solid: bulbs, lit: bulbs }, false);
  lm.root.add(marquee);
  lm.lights.push({ at: new Vector3(0, 3.6, 3.8), color: lit(P.window, 1.4), size: 7 });
  lm.update = (t) => bulbs.color.setScalar(0.6 + 0.4 * Math.abs(Math.sin(t * 3)));
  return lm;
};

const townhouse: Builder = (c) => {
  const k = new Kit();
  k.box(4.4, 12, 4.4, P.walls[3]).gable(4.8, 3, 4.8, P.roofs[0], { y: 12 }).box(0.5, 2, 0.5, P.walls[3], { x: 1.2, y: 13.5 });
  windows(k, 4, 10, 4.4, 6, 3, 1, rng(c.seed), 0.8);
  return base(k, c, 16);
};

const BUILDERS: Record<Archetype, Builder> = {
  clockTower,
  tallShip,
  lighthouse,
  observatory,
  foundry,
  gasworks,
  bookshop,
  printingHouse,
  telegraphOffice,
  bank,
  clockmaker,
  guildhall,
  customsHouse,
  glasshouse,
  theatre,
  townhouse,
};

export function buildLandmark(a: Archetype, m: Materials, shadows: boolean, seed: number): Landmark {
  return BUILDERS[a]({ m, shadows, seed });
}
