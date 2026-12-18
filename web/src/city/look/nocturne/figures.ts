// The agents: spindly lamplighters about 1.7 times true scale (stilt legs,
// a narrow coat with split tails, a stovepipe hat knocked sideways) who carry
// their lantern high on a crooked pole, so the body never hides it. The
// lantern is in the bot's black-light colour and is the agent: a self-lit
// body, a glow that never shrinks below a few pixels however far the camera
// is, a pool of its colour on the ground and a short fading trail. An active
// bot also stands in a follow spot of its colour. One instanced mesh draws
// every body of a kind; the walk runs in its vertex shader, on twos (eight
// poses a stride), so it moves like stop-motion.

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
  Frustum,
  type Camera,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Figure } from "../../sim/crowd";
import { Glows, Pools, Spots } from "./sprites";
import { botColor, MAX_SPOTS, P } from "./style";

/** Height of a worker to the hat's crown, in world units (a bot is taller). */
export const FIGURE_HEIGHT = 1.9;

/** Body parts, for the walk cycle in the shader. */
const BODY = 0;
const LEG_L = 1;
const LEG_R = 2;
const ARM = 3;
const TAILS = 4;

const HIP = 0.42;
const SHOULDER = 0.76;

function part(g: BufferGeometry, id: number): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal") n.deleteAttribute(k);
  n.setAttribute("part", new BufferAttribute(new Float32Array(n.getAttribute("position").count).fill(id), 1));
  return n;
}

const bar = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number): BufferGeometry => {
  const a = new Vector3(x0, y0, z0);
  const b = new Vector3(x1, y1, z1);
  const d = b.clone().sub(a);
  const len = d.length();
  const g = new BoxGeometry(r, len, r).translate(0, len / 2, 0);
  g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize())).setPosition(a));
  return g;
};

/**
 * A lamplighter about 1 unit to the hat's crown, facing +z, feet at the
 * origin; the pole rises from the right hand to above the head. About 300
 * triangles. `bot`: a tall stovepipe; otherwise a lower crooked crown.
 */
export function figureGeometry(bot: boolean): BufferGeometry {
  // The coat: narrow at the chest, a long flared skirt, collar up.
  const coat = new LatheGeometry(
    [
      [0.0, 0.33],
      [0.15, 0.33],
      [0.115, 0.5],
      [0.085, 0.66],
      [0.1, 0.74],
      [0.12, 0.765],
      [0.06, 0.81],
      [0.0, 0.81],
    ].map(([x, y]) => new Vector2(x, y)),
    7,
  ).scale(1, 1, 0.75);
  // Split tails, swinging behind.
  const tails = [-1, 1].map((s) => new BoxGeometry(0.06, 0.26, 0.012).translate(s * 0.035, -0.13, 0).rotateX(0.18).translate(0, 0.48, -0.1));
  // Stilt legs: thin, with long pointed shoes.
  const leg = (x: number): BufferGeometry => bar(x, HIP, 0, x * 1.3, 0.03, 0, 0.032);
  const shoe = (x: number): BufferGeometry => new CylinderGeometry(0.0, 0.028, 0.14, 4).rotateX(Math.PI / 2).translate(x * 1.3, 0.02, 0.05);
  const head = new SphereGeometry(0.06, 6, 4).scale(0.9, 1.15, 0.9).translate(0, 0.865, 0.01);
  const nose = new CylinderGeometry(0, 0.014, 0.05, 3).rotateX(Math.PI / 2).translate(0, 0.86, 0.075);
  // The hat, knocked sideways.
  const crownH = bot ? 0.26 : 0.13;
  const hatT = new Matrix4().makeRotationZ(bot ? -0.2 : 0.28).setPosition(0.01, 0.915, 0);
  const brim = new CylinderGeometry(0.1, 0.1, 0.012, 8).applyMatrix4(hatT);
  const crown = new CylinderGeometry(bot ? 0.07 : 0.05, bot ? 0.058 : 0.07, crownH, 7).translate(0, crownH / 2, 0).applyMatrix4(hatT);
  // The free arm, swinging; the pole arm reaches forward and up.
  const armL = bar(-0.1, SHOULDER, 0, -0.13, SHOULDER - 0.32, 0.02, 0.03);
  const armR = bar(0.1, SHOULDER, 0, 0.17, SHOULDER - 0.2, 0.13, 0.03);
  // The pole: crooked, rising from the hand to well above the head, with a hook.
  const hand = new Vector3(0.17, SHOULDER - 0.2, 0.13);
  const pole = [bar(hand.x, hand.y - 0.18, hand.z, 0.2, 1.05, 0.15, 0.02), bar(0.2, 1.05, 0.15, 0.17, 1.33, 0.17, 0.018), bar(0.17, 1.33, 0.17, 0.33, 1.36, 0.17, 0.016), bar(0.33, 1.36, 0.17, 0.335, 1.3, 0.17, 0.01)];
  const lanternFrame = new CylinderGeometry(0.025, 0.04, 0.03, 4).translate(LANTERN.x, LANTERN.y + 0.06, LANTERN.z);
  return mergeGeometries([
    part(coat, BODY),
    part(head, BODY),
    part(nose, BODY),
    part(brim, BODY),
    part(crown, BODY),
    part(armR, BODY),
    ...pole.map((g) => part(g, BODY)),
    part(lanternFrame, BODY),
    part(leg(-0.04), LEG_L),
    part(shoe(-0.04), LEG_L),
    part(leg(0.04), LEG_R),
    part(shoe(0.04), LEG_R),
    part(armL, ARM),
    ...tails.map((g) => part(g, TAILS)),
  ]).scale(FIGURE_HEIGHT, FIGURE_HEIGHT, FIGURE_HEIGHT);
}

/** Where the lantern hangs from the pole's hook, in figure space (before scale). */
const LANTERN = new Vector3(0.335, 1.255, 0.17);

function bodyMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float part;\nattribute vec2 walk;\nmat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }")
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        vec3 transformed = vec3(position);
        // On twos: eight poses a stride, like stop-motion.
        float ph = floor(walk.x / 0.7854) * 0.7854, amp = walk.y;
        float H = ${FIGURE_HEIGHT.toFixed(3)};
        vec3 hip = vec3(0.0, ${HIP.toFixed(3)} * H, 0.0);
        vec3 sh = vec3(0.0, ${SHOULDER.toFixed(3)} * H, 0.0);
        float swing = sin(ph) * 0.6 * amp;
        if (part > 0.5 && part < 1.5) transformed = rotX(swing) * (transformed - hip) + hip;
        else if (part > 1.5 && part < 2.5) transformed = rotX(-swing) * (transformed - hip) + hip;
        else if (part > 2.5 && part < 3.5) transformed = rotX(-swing * 0.9) * (transformed - sh) + sh;
        else if (part > 3.5) transformed = rotX(0.25 * amp + 0.18 * abs(sin(ph)) * amp) * (transformed - hip - vec3(0.0, 0.06 * H, 0.0)) + hip + vec3(0.0, 0.06 * H, 0.0);
        `,
      );
  };
  return m;
}

function questionTexture(ch: string): CanvasTexture | null {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const g = c?.getContext("2d") ?? null;
  if (!c || !g) return null;
  c.width = c.height = 64;
  g.fillStyle = "#ffffff";
  g.font = "bold 52px Georgia, serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(ch, 32, 36);
  return new CanvasTexture(c);
}

export interface FigureLayer {
  root: Object3D;
  update(figures: Iterable<Figure>, t: number, dt: number, pxScale: number, camera?: Camera): void;
  lanternOf(f: Figure): Vector3;
  /** Where working figures stand, with their colours, for the neighbourhood lights. */
  working(): { x: number; z: number; color: Color }[];
  /** Forget cached bot colours (the bot list changed). */
  clearColors(): void;
}

const TRAIL = 3;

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
  const lanternGeo = mergeGeometries([new BoxGeometry(0.07, 0.1, 0.07), new CylinderGeometry(0.0, 0.055, 0.04, 4).translate(0, 0.07, 0)].map((g) => g.toNonIndexed())).scale(FIGURE_HEIGHT, FIGURE_HEIGHT, FIGURE_HEIGHT);
  for (const k of Object.keys(lanternGeo.attributes)) if (k !== "position") lanternGeo.deleteAttribute(k);
  const lanterns = new InstancedMesh(lanternGeo, new MeshBasicMaterial({ color: 0xffffff }), capacity);
  lanterns.count = 0;
  lanterns.frustumCulled = false;
  root.add(lanterns);
  const glows = new Glows(capacity * (2 + TRAIL), true);
  glows.material.uniforms.minPx = { value: 7 };
  glows.material.vertexShader = glows.material.vertexShader.replace("gl_PointSize = min(", "gl_PointSize = max(minPx, min(").replace(", 150.0);", ", 150.0));").replace("uniform float pxScale;", "uniform float pxScale;\n  uniform float minPx;");
  const pools = new Pools(capacity);
  const spots = new Spots(MAX_SPOTS, 30, 2.6);
  root.add(glows.points, pools.mesh, spots.mesh);
  const qTex = questionTexture("?");
  const xTex = questionTexture("!");
  const marks: Sprite[] = [];
  const mtx = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const v = new Vector3();
  const s = new Vector3();
  const coat = new Color(P.coat);
  const tint = new Color();
  const lc = new Color();
  const ghostC = new Color(P.ghost);
  const colors = new Map<string, Color>();
  const colorOf = (bot: string): Color => {
    let c = colors.get(bot);
    if (!c) colors.set(bot, (c = botColor(bot)));
    return c;
  };
  const scaleOf = (f: Figure): number => (f.isBot ? 1.1 : 0.9);
  const hand = new Vector3();
  const lanternPos = (f: Figure): Vector3 => {
    const k = scaleOf(f);
    hand.copy(LANTERN).multiplyScalar(FIGURE_HEIGHT * k);
    const bob = f.mode === "walk" ? Math.abs(Math.sin(Math.floor((f.stride * 5) / 0.7854) * 0.7854)) * 0.04 : 0;
    hand.applyAxisAngle(new Vector3(0, 1, 0), f.heading);
    // A figure waving for the owner holds its lantern up (sim/crowd.ts eases f.lift).
    return hand.set(f.x + hand.x, hand.y + bob + f.lift * 0.5, f.z + hand.z);
  };
  const work: { x: number; z: number; color: Color }[] = [];
  const spotCands: { f: Figure; d: number }[] = [];
  const camPos = new Vector3();
  const frustum = new Frustum();
  const vp = new Matrix4();
  return {
    root,
    lanternOf: (f) => lanternPos(f).clone(),
    working: () => work,
    clearColors: () => colors.clear(),
    update(figures, t, _dt, pxScale, camera) {
      const counts = [0, 0];
      let n = 0;
      let nm = 0;
      let ng = 0;
      work.length = 0;
      spotCands.length = 0;
      if (camera) {
        camPos.setFromMatrixPosition(camera.matrixWorld);
        frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }
      for (const f of figures) {
        if (n >= capacity) break;
        const k = scaleOf(f);
        const walking = f.mode === "walk";
        const state = f.agent.state;
        const finished = state === "finished";
        mtx.compose(v.set(f.x, 0, f.z), q.setFromEuler(e.set(0, f.heading, 0)), s.set(k, k, k));
        const kind = f.isBot ? 0 : 1;
        const body = kinds[kind];
        if (!body) continue;
        const idx = counts[kind] ?? 0;
        counts[kind] = idx + 1;
        body.mesh.setMatrixAt(idx, mtx);
        // Finished figures fade to ghost-light for a while before they go.
        body.mesh.setColorAt(idx, finished ? tint.copy(ghostC).multiplyScalar(0.25 * f.presence) : tint.copy(coat).multiplyScalar(0.6 + 0.4 * f.presence));
        body.walk.setXY(idx, f.stride * 5, walking ? 1 : 0);
        const waiting = state === "waiting";
        const stuck = f.agent.stuck === true;
        // Only a wait on the owner gets the amber mark; other waits (CI, a
        // review, another bot) carry a small, dim one that barely pulses.
        const owner = f.display.key === "owner";
        const blink = owner || stuck ? 0.45 + 0.55 * Math.max(0, Math.sin(t * (stuck ? 4 : 2.2) + f.stride)) : waiting ? 0.8 + 0.2 * Math.sin(t * 0.9 + f.stride) : 1;
        const glow = f.glow * blink * f.presence;
        const p = lanternPos(f);
        const c = finished ? ghostC : colorOf(f.agent.bot);
        mtx.compose(p, q, s.set(k, k, k));
        lanterns.setMatrixAt(n, mtx);
        lanterns.setColorAt(n, lc.copy(c).multiplyScalar(0.25 + 2.4 * glow));
        glows.set(ng++, p.x, p.y, p.z, lc.copy(c).multiplyScalar(2.8 * glow), (f.isBot ? 2.2 : 1.6) * (0.4 + 0.6 * glow), 0.15);
        glows.set(ng++, p.x, p.y, p.z, lc.copy(c).multiplyScalar(1.1 * glow), (f.isBot ? 6.5 : 4.5) * (0.4 + 0.6 * glow), 0);
        if (walking)
          for (let i = 1; i <= TRAIL; i++) {
            const d = i * 0.9;
            glows.set(ng++, p.x - Math.sin(f.heading) * d, 0.5, p.z - Math.cos(f.heading) * d, lc.copy(c).multiplyScalar((0.7 * glow) / i), 1.6, 0);
          }
        pools.set(n, f.x, 0.05, f.z, (f.isBot ? 3.2 : 2.2) * (0.4 + 0.6 * glow), lc.copy(c).multiplyScalar((f.isBot ? 0.26 : 0.18) * 2.4 * glow));
        if (state === "working") work.push({ x: f.x, z: f.z, color: c });
        // Spots go to bots the camera can see (a spot's middle in view), nearest first.
        if (f.isBot && (state === "working" || waiting || stuck) && f.presence > 0.5 && (!camera || frustum.containsPoint(v.set(f.x, 6, f.z)))) spotCands.push({ f, d: camera ? camPos.distanceToSquared(v.set(f.x, 0, f.z)) : 0 });
        n++;
        if ((waiting || stuck) && f.presence > 0.5 && qTex && xTex) {
          let mark = marks[nm];
          if (!mark) {
            mark = new Sprite(new SpriteMaterial({ map: qTex, depthWrite: false, transparent: true, fog: false }));
            mark.scale.setScalar(1.3);
            marks.push(mark);
            root.add(mark);
          }
          const loud = stuck || owner;
          mark.material.map = stuck ? xTex : qTex;
          mark.material.color.set(stuck ? P.stuck : owner ? P.waiting : P.quietWait).multiplyScalar(loud ? 1.6 : 0.8);
          mark.scale.setScalar(loud ? 1.3 : 0.8);
          mark.visible = true;
          mark.position.set(f.x, FIGURE_HEIGHT * 1.75 * k + f.lift * 0.5 + (loud ? Math.sin(t * 2 + f.stride) * 0.12 : 0), f.z);
          mark.material.opacity = loud ? blink : 0.55 * blink;
          nm++;
        }
      }
      for (let i = nm; i < marks.length; i++) (marks[i] as Sprite).visible = false;
      // Follow spots: the nearest active bots, capped so they never become noise.
      spotCands.sort((a, b) => a.d - b.d);
      let ns = 0;
      for (const { f } of spotCands) {
        if (ns >= MAX_SPOTS) break;
        const calling = f.display.key === "owner" || f.agent.stuck === true;
        const k = calling ? 0.2 + 0.5 * Math.max(0, Math.sin(t * 2.2 + f.stride)) : f.agent.state === "waiting" ? 0.35 : 0.8;
        spots.set(ns++, f.x, f.z, colorOf(f.agent.bot), k * f.presence);
      }
      spots.commit(ns);
      kinds.forEach((b, i) => {
        b.mesh.count = counts[i] ?? 0;
        b.mesh.instanceMatrix.needsUpdate = true;
        if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
        b.walk.needsUpdate = true;
      });
      lanterns.count = n;
      lanterns.instanceMatrix.needsUpdate = true;
      if (lanterns.instanceColor) lanterns.instanceColor.needsUpdate = true;
      glows.commit(ng);
      glows.update(t, pxScale);
      pools.commit(n);
    },
  };
}
