// The agents as figures: a coat, a head and a hat (instanced), a lantern in
// their bot's colour with a pool of that colour on the ground, a short trail
// while walking, and a sea-glass question mark when waiting.

import { BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, InstancedMesh, Matrix4, Object3D, Quaternion, SphereGeometry, Sprite, SpriteMaterial, Vector3, Euler } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Figure } from "../sim/crowd";
import { Glows, Particles, Pools } from "./glow";
import type { Materials } from "./materials";
import { botColor, PALETTE as P } from "./palette";

const SCALE = 1.7;

function figureGeometry(bot: boolean): BufferGeometry {
  const parts = [
    new ConeGeometry(0.42, 1.25, 7).translate(0, 0.62, 0),
    new SphereGeometry(0.2, 8, 6).translate(0, 1.42, 0),
    new CylinderGeometry(0.3, 0.3, 0.04, 8).translate(0, 1.6, 0),
    new CylinderGeometry(0.16, 0.18, bot ? 0.5 : 0.26, 8).translate(0, bot ? 1.87 : 1.75, 0),
  ].map((g) => {
    const n = g.toNonIndexed();
    n.deleteAttribute("uv");
    return n;
  });
  return mergeGeometries(parts).scale(SCALE, SCALE, SCALE);
}

function questionTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "#7fe6c4";
    g.font = "bold 52px Georgia, serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("?", 32, 36);
  }
  return new CanvasTexture(c);
}

export interface FigureLayer {
  root: Object3D;
  update(figures: Iterable<Figure>, t: number, dt: number): void;
  /** Screen-space picking needs each figure's lantern position. */
  lanternOf(f: Figure): Vector3;
  glows: Glows;
}

export function buildFigures(m: Materials, capacity: number, rich: boolean, particles: Particles): FigureLayer {
  const root = new Object3D();
  const bodies = { bot: new InstancedMesh(figureGeometry(true), m.instanced, capacity), worker: new InstancedMesh(figureGeometry(false), m.instanced, capacity) };
  for (const b of Object.values(bodies)) {
    b.count = 0;
    b.frustumCulled = false;
    b.castShadow = true;
    root.add(b);
  }
  const lanterns = new Glows(capacity, true);
  const pools = new Pools(capacity, 0.55);
  root.add(lanterns.points, pools.mesh);
  const qTex = questionTexture();
  const marks: Sprite[] = [];
  const mtx = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const v = new Vector3();
  const s = new Vector3();
  const coat = new Color(P.coat);
  const tint = new Color();
  const lc = new Color();
  const colors = new Map<string, Color>();
  const colorOf = (bot: string): Color => {
    let c = colors.get(bot);
    if (!c) colors.set(bot, (c = botColor(bot)));
    return c;
  };
  const lantern = new Vector3();
  const trailClock = new Map<string, number>();
  const lanternPos = (f: Figure, t: number): Vector3 => {
    const bob = f.mode === "walk" ? Math.abs(Math.sin(f.stride * 7)) * 0.12 : Math.sin(t * 1.3 + f.stride) * 0.03;
    const k = f.isBot ? 1 : 0.85;
    return lantern.set(f.x + Math.sin(f.heading + 1.2) * 0.6 * k * SCALE * 0.5, (1.0 + bob) * k * SCALE * 0.75, f.z + Math.cos(f.heading + 1.2) * 0.6 * k * SCALE * 0.5);
  };
  let time = 0;
  return {
    root,
    glows: lanterns,
    lanternOf: (f) => lanternPos(f, time).clone(),
    update(figures, t, dt) {
      time = t;
      let nb = 0;
      let nw = 0;
      let n = 0;
      let nm = 0;
      for (const f of figures) {
        if (n >= capacity) break;
        const k = f.isBot ? 1 : 0.85;
        const bob = f.mode === "walk" ? Math.abs(Math.sin(f.stride * 7)) * 0.08 : 0;
        const sway = f.mode === "stand" ? Math.sin(t * 0.9 + f.stride) * 0.03 : Math.sin(f.stride * 7) * 0.05;
        mtx.compose(v.set(f.x, bob, f.z), q.setFromEuler(e.set(0, f.heading, sway)), s.set(k, k, k));
        const body = f.isBot ? bodies.bot : bodies.worker;
        const idx = f.isBot ? nb++ : nw++;
        body.setMatrixAt(idx, mtx);
        body.setColorAt(idx, tint.copy(coat).lerp(colorOf(f.agent.bot), 0.12).multiplyScalar(0.4 + 0.6 * f.presence));
        const blink = f.agent.state === "waiting" ? 0.45 + 0.55 * Math.max(0, Math.sin(t * 2.2 + f.stride)) : 1;
        const glow = f.glow * blink * f.presence;
        const p = lanternPos(f, t);
        lc.copy(colorOf(f.agent.bot)).multiplyScalar(1.6 * glow);
        lanterns.set(n, p, lc, (f.isBot ? 2.6 : 1.9) * (0.5 + 0.5 * glow));
        pools.set(n, f.x, 0.06, f.z, (f.isBot ? 3.2 : 2.4) * (0.4 + 0.6 * glow), lc.multiplyScalar(0.55));
        n++;
        if (rich && f.mode === "walk" && glow > 0.2) {
          const next = (trailClock.get(f.id) ?? 0) - dt;
          if (next <= 0) {
            particles.emit({ x: p.x, y: p.y, z: p.z, color: colorOf(f.agent.bot).clone().multiplyScalar(0.7), life: 1.6, size: 0.9, vy: 0.15 });
            trailClock.set(f.id, 0.22);
          } else trailClock.set(f.id, next);
        }
        if (f.agent.state === "waiting" && f.presence > 0.5) {
          let mark = marks[nm];
          if (!mark) {
            mark = new Sprite(new SpriteMaterial({ map: qTex, color: new Color(P.seaGlass).multiplyScalar(1.5), depthWrite: false, transparent: true }));
            mark.scale.setScalar(1.6);
            marks.push(mark);
            root.add(mark);
          }
          mark.visible = true;
          mark.position.set(f.x, 4.6 * k + Math.sin(t * 2 + f.stride) * 0.15, f.z);
          mark.material.opacity = blink;
          nm++;
        }
      }
      for (let i = nm; i < marks.length; i++) (marks[i] as Sprite).visible = false;
      bodies.bot.count = nb;
      bodies.worker.count = nw;
      for (const b of Object.values(bodies)) {
        b.instanceMatrix.needsUpdate = true;
        if (b.instanceColor) b.instanceColor.needsUpdate = true;
      }
      lanterns.commit(n);
      pools.commit(n);
    },
  };
}

