// The agents: a lamplighter figure each, in a long coat and a hat (a tall
// one for a bot), walking with a real gait and carrying a lantern in its
// bot's colour. The lantern is the most saturated thing near the figure: a
// self-lit body, a glow that never shrinks below a few pixels however far
// the camera is, and a pool of its colour on the ground. One instanced mesh
// draws every body; the walk cycle runs in its vertex shader.

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  BoxGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Figure } from "../../sim/crowd";
import { Glows, Pools } from "./sprites";
import { botColor, P } from "./style";

/** Height of a worker, in world units (a bot is a little taller, hat included). */
export const FIGURE_HEIGHT = 1.7;

/** Body parts, for the walk cycle in the shader. */
const BODY = 0;
const LEG_L = 1;
const LEG_R = 2;
const ARM_L = 3;
const ARM_R = 4;
const SCARF = 5;

const HIP = 0.44;
const SHOULDER = 0.78;

function part(g: BufferGeometry, id: number): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal") n.deleteAttribute(k);
  n.setAttribute("part", new BufferAttribute(new Float32Array(n.getAttribute("position").count).fill(id), 1));
  return n;
}

/** A figure about 1 unit tall, facing +z, feet at the origin. About 250 triangles. */
export function figureGeometry(bot: boolean): BufferGeometry {
  const coat = new LatheGeometry(
    [
      [0.0, 0.3],
      [0.19, 0.3],
      [0.165, 0.42],
      [0.125, 0.6],
      [0.115, 0.72],
      [0.13, 0.77],
      [0.07, 0.82],
      [0.0, 0.83],
    ].map(([x, y]) => new Vector2(x, y)),
    8,
  );
  const leg = (x: number): BufferGeometry => new CylinderGeometry(0.035, 0.028, HIP, 4).translate(x, HIP / 2, 0);
  const boot = (x: number): BufferGeometry => new BoxGeometry(0.06, 0.04, 0.11).translate(x, 0.02, 0.025);
  const armL = new CylinderGeometry(0.032, 0.026, 0.34, 4).translate(-0.135, SHOULDER - 0.17, 0);
  const armR = new CylinderGeometry(0.032, 0.026, 0.3, 4).rotateX(-0.9).translate(0.135, SHOULDER - 0.11, 0.1);
  const head = new SphereGeometry(0.065, 7, 5).translate(0, 0.885, 0);
  const brim = new CylinderGeometry(bot ? 0.11 : 0.1, bot ? 0.11 : 0.1, 0.012, 8).translate(0, 0.935, 0);
  const crownH = bot ? 0.2 : 0.07;
  const crown = new CylinderGeometry(bot ? 0.068 : 0.07, bot ? 0.06 : 0.075, crownH, 8).translate(0, 0.94 + crownH / 2, 0);
  const scarf = new BoxGeometry(0.05, 0.22, 0.012).translate(0, -0.11, 0).rotateX(0.35).translate(0.04, 0.8, -0.09);
  return mergeGeometries([
    part(coat, BODY),
    part(head, BODY),
    part(brim, BODY),
    part(crown, BODY),
    part(leg(-0.06), LEG_L),
    part(boot(-0.06), LEG_L),
    part(leg(0.06), LEG_R),
    part(boot(0.06), LEG_R),
    part(armL, ARM_L),
    part(armR, ARM_R),
    part(scarf, SCARF),
  ]).scale(FIGURE_HEIGHT, FIGURE_HEIGHT, FIGURE_HEIGHT);
}

/** Where the lantern hangs, in figure space (before scale): just below the right hand. */
const HAND = new Vector3(0.14, SHOULDER - 0.11 - 0.15 * Math.cos(0.9) - 0.06, 0.1 + 0.15 * Math.sin(0.9) + 0.02);

function bodyMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float part;\nattribute vec2 walk;\nmat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }")
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        vec3 transformed = vec3(position);
        float ph = walk.x, amp = walk.y;
        float H = ${FIGURE_HEIGHT.toFixed(3)};
        vec3 hip = vec3(0.0, ${HIP.toFixed(3)} * H, 0.0);
        vec3 sh = vec3(0.0, ${SHOULDER.toFixed(3)} * H, 0.0);
        float swing = sin(ph) * 0.55 * amp;
        if (part > 0.5 && part < 1.5) transformed = rotX(swing) * (transformed - hip) + hip;
        else if (part > 1.5 && part < 2.5) transformed = rotX(-swing) * (transformed - hip) + hip;
        else if (part > 2.5 && part < 3.5) transformed = rotX(-swing * 0.8) * (transformed - sh) + sh;
        else if (part > 3.5 && part < 4.5) transformed = rotX(swing * 0.15) * (transformed - sh) + sh;
        else if (part > 4.5) transformed = rotX(-0.25 - 0.5 * amp - 0.12 * sin(ph * 2.0)) * (transformed - sh) + sh;
        // The coat swings a little with the stride.
        if (part < 0.5 && position.y < 0.5 * H) transformed.z += sin(ph) * 0.03 * H * amp * (0.5 * H - position.y) / (0.5 * H);
        `,
      );
  };
  return m;
}

function questionTexture(): CanvasTexture | null {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const g = c?.getContext("2d") ?? null;
  if (!c || !g) return null;
  c.width = c.height = 64;
  g.fillStyle = "#ffffff";
  g.font = "bold 52px Georgia, serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("?", 32, 36);
  return new CanvasTexture(c);
}

export interface FigureLayer {
  root: Object3D;
  update(figures: Iterable<Figure>, t: number, dt: number, pxScale: number): void;
  lanternOf(f: Figure): Vector3;
  /** Where working figures stand, with their colours, for the neighbourhood lights. */
  working(): { x: number; z: number; color: Color }[];
}

export function buildFigures(capacity: number): FigureLayer {
  const root = new Object3D();
  const mat = bodyMaterial();
  const kinds = [true, false].map((bot) => {
    const g = figureGeometry(bot);
    const walk = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    walk.setUsage(DynamicDrawUsage);
    g.setAttribute("walk", walk);
    const mesh = new InstancedMesh(g, mat, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    root.add(mesh);
    return { mesh, walk };
  });
  const lanternGeo = mergeGeometries([new BoxGeometry(0.09, 0.12, 0.09), new CylinderGeometry(0.0, 0.07, 0.05, 4).translate(0, 0.085, 0)].map((g) => g.toNonIndexed())).scale(FIGURE_HEIGHT, FIGURE_HEIGHT, FIGURE_HEIGHT);
  for (const k of Object.keys(lanternGeo.attributes)) if (k !== "position") lanternGeo.deleteAttribute(k);
  const lanterns = new InstancedMesh(lanternGeo, new MeshBasicMaterial({ color: 0xffffff }), capacity);
  lanterns.count = 0;
  lanterns.frustumCulled = false;
  root.add(lanterns);
  const glows = new Glows(capacity * 2, true);
  glows.material.uniforms.minPx = { value: 7 };
  glows.material.vertexShader = glows.material.vertexShader.replace("gl_PointSize = min(", "gl_PointSize = max(minPx, min(").replace(", 150.0);", ", 150.0));").replace("uniform float pxScale;", "uniform float pxScale;\n  uniform float minPx;");
  const pools = new Pools(capacity);
  root.add(glows.points, pools.mesh);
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
  const scaleOf = (f: Figure): number => (f.isBot ? 1.08 : 1);
  const hand = new Vector3();
  const lanternPos = (f: Figure): Vector3 => {
    const k = scaleOf(f);
    hand.copy(HAND).multiplyScalar(FIGURE_HEIGHT * k);
    const bob = f.mode === "walk" ? Math.abs(Math.sin(f.stride * 5)) * 0.03 : 0;
    hand.applyAxisAngle(new Vector3(0, 1, 0), f.heading);
    return hand.set(f.x + hand.x, hand.y + bob, f.z + hand.z);
  };
  const work: { x: number; z: number; color: Color }[] = [];
  return {
    root,
    lanternOf: (f) => lanternPos(f).clone(),
    working: () => work,
    update(figures, t, _dt, pxScale) {
      const counts = [0, 0];
      let n = 0;
      let nm = 0;
      work.length = 0;
      for (const f of figures) {
        if (n >= capacity) break;
        const k = scaleOf(f);
        const walking = f.mode === "walk";
        const bob = walking ? Math.abs(Math.sin(f.stride * 5)) * 0.03 : 0;
        mtx.compose(v.set(f.x, bob, f.z), q.setFromEuler(e.set(0, f.heading, 0)), s.set(k, k, k));
        const kind = f.isBot ? 0 : 1;
        const body = kinds[kind];
        if (!body) continue;
        const idx = counts[kind] ?? 0;
        counts[kind] = idx + 1;
        body.mesh.setMatrixAt(idx, mtx);
        body.mesh.setColorAt(idx, tint.copy(coat).lerp(colorOf(f.agent.bot), 0.08).multiplyScalar(0.5 + 0.5 * f.presence));
        body.walk.setXY(idx, f.stride * 5, walking ? 1 : 0.04 * Math.sin(t * 0.7 + f.stride));
        const blink = f.agent.state === "waiting" ? 0.45 + 0.55 * Math.max(0, Math.sin(t * 2.2 + f.stride)) : 1;
        const glow = f.glow * blink * f.presence;
        const p = lanternPos(f);
        const c = colorOf(f.agent.bot);
        mtx.compose(p, q, s.set(k, k, k));
        lanterns.setMatrixAt(n, mtx);
        lanterns.setColorAt(n, lc.copy(c).multiplyScalar(0.25 + 2.2 * glow));
        glows.set(n * 2, p.x, p.y, p.z, lc.copy(c).multiplyScalar(2.6 * glow), (f.isBot ? 2.4 : 1.8) * (0.4 + 0.6 * glow), 0.15);
        glows.set(n * 2 + 1, p.x, p.y, p.z, lc.copy(c).multiplyScalar(1.1 * glow), (f.isBot ? 7 : 5) * (0.4 + 0.6 * glow), 0);
        pools.set(n, f.x, 0.05, f.z, (f.isBot ? 3.4 : 2.6) * (0.4 + 0.6 * glow), lc.copy(c).multiplyScalar(0.75 * glow));
        if (f.agent.state === "working") work.push({ x: f.x, z: f.z, color: c });
        n++;
        if (f.agent.state === "waiting" && f.presence > 0.5 && qTex) {
          let mark = marks[nm];
          if (!mark) {
            mark = new Sprite(new SpriteMaterial({ map: qTex, color: new Color(P.seaGlass).multiplyScalar(1.5), depthWrite: false, transparent: true, fog: false }));
            mark.scale.setScalar(1.1);
            marks.push(mark);
            root.add(mark);
          }
          mark.visible = true;
          mark.position.set(f.x, FIGURE_HEIGHT * 1.6 * k + Math.sin(t * 2 + f.stride) * 0.1, f.z);
          mark.material.opacity = blink;
          nm++;
        }
      }
      for (let i = nm; i < marks.length; i++) (marks[i] as Sprite).visible = false;
      kinds.forEach((b, i) => {
        b.mesh.count = counts[i] ?? 0;
        b.mesh.instanceMatrix.needsUpdate = true;
        if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
        b.walk.needsUpdate = true;
      });
      lanterns.count = n;
      lanterns.instanceMatrix.needsUpdate = true;
      if (lanterns.instanceColor) lanterns.instanceColor.needsUpdate = true;
      glows.commit(n * 2);
      glows.update(t, pxScale);
      pools.commit(n);
    },
  };
}
