// The figure layer: every agent in the city as a lamplighter of its bot,
// drawn as two instanced meshes (leads and workers) plus the lights they
// carry. It is a drop-in for look/nocturne/figures.ts: same FigureLayer
// interface, same constructor argument, plus options for the tier and snow.
//
// Per frame, for each figure: pick its action (pose.ts) from what the crowd
// says, ease into the new pose when the action changes, pick its dress
// (dress.ts), and write its matrix, colour, costume, pose and lantern into
// the instance attributes. The lantern's glow, pool and trail, the follow
// spot of an active lead and the status mark are drawn as before, from where
// the shader will put the lantern.

import { Color, DynamicDrawUsage, Euler, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, Quaternion, Vector3, type Camera } from "three";
import type { Figure } from "../../sim/crowd";
import { Glows, Pools, Spots } from "../nocturne/sprites";
import { botColor, MAX_SPOTS, P } from "../nocturne/style";

const FLAME = new Color(P.gaslight).lerp(new Color("#ffe6bd"), 0.3);
const GLASS = new Color();
const HSL = { h: 0, s: 0, l: 0 };

/**
 * A lantern's colour: warm gaslight, with only a faint, low-saturation tint
 * of its bot's hue, like coloured glass in an old lantern. Never neon.
 */
export function lanternColor(bot: string): Color {
  botColor(bot).getHSL(HSL);
  return FLAME.clone().lerp(GLASS.setHSL(HSL.h, 0.4, 0.72), 0.16);
}
import { dressOf, type Dress } from "./dress";
import { buildKit, J, OPTIONS, type Detail, type FigureKit, type Kind } from "./kit";
import { Marks } from "./marks";
import { figureMaterials } from "./material";
import { actionOf, blendPose, packPose, poseFor, REST, type Action, type Pose } from "./pose";

/** Height of a figure to the top of its head at scale 1, in world units (a lead is taller). */
export const FIGURE_HEIGHT = 1.9;

export interface FigureLayer {
  root: Object3D;
  update(figures: Iterable<Figure>, t: number, dt: number, pxScale: number, camera?: Camera): void;
  lanternOf(f: Figure): Vector3;
  /** Where working figures stand, with their colours, for the neighbourhood lights. */
  working(): { x: number; z: number; color: Color }[];
  /** Forget cached bot colours (the bot list changed). */
  clearColors(): void;
  /** Snow opens the umbrellas. */
  setSnow?(on: boolean): void;
}

export interface FigureOptions {
  /** "low" builds four-sided parts and drops scarves and collars. */
  detail?: Detail;
  /** Lantern trails (an ambient extra: off on the low tier). */
  trails?: boolean;
  snow?: boolean;
  /** Replaces the seeded dress for some figures (the gallery pins costumes with it). */
  dress?: (f: Figure) => Dress | undefined;
}

const TRAIL = 3;
/** Figures shorter than this on screen (pixels) use the low-detail kit. */
export const LOD_PX = 40;
/** Seconds to ease from one action's pose into the next. */
const BLEND = 0.35;

interface Track {
  action: Action;
  since: number;
  from: Pose;
  shown: Pose;
}

/** One kind and hat's instanced mesh and its per-instance attributes. */
class Body {
  readonly mesh: InstancedMesh;
  readonly opts: InstancedBufferAttribute;
  readonly pose: InstancedBufferAttribute[];
  readonly lamp: InstancedBufferAttribute;
  readonly kit: FigureKit;
  count = 0;

  constructor(kind: Kind, hat: number, capacity: number, detail: Detail) {
    this.kit = buildKit(kind, detail, hat);
    const g = this.kit.geometry;
    const attr = (name: string): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.opts = attr("opts");
    this.pose = [attr("pose0"), attr("pose1"), attr("pose2")];
    this.lamp = attr("lamp");
    const m = figureMaterials(this.kit.hooks, kind === "lead");
    this.mesh = new InstancedMesh(g, m.body, capacity);
    this.mesh.customDepthMaterial = m.depth;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.name = `figures-${kind}-${hat}`;
    // Every instance gets a colour, so instanceColor exists from the start.
    this.mesh.setColorAt(0, new Color(P.coat));
  }

  commit(): void {
    this.mesh.count = this.count;
    // An unused hat costs nothing: not drawn, not counted.
    this.mesh.visible = this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    for (const a of [this.opts, this.lamp, ...this.pose]) a.needsUpdate = true;
  }
}

const packed = new Float32Array(12);

// CPU copies of the shader's arm and upper-body transforms, for the lantern.
const SH_R = new Vector3(-J.shoulderX, J.shoulder - 0.01, 0.01);
const WAIST = new Vector3(0, J.hip, 0);
const rx = (v: Vector3, a: number): Vector3 => v.set(v.x, v.y * Math.cos(a) - v.z * Math.sin(a), v.y * Math.sin(a) + v.z * Math.cos(a));
const hookOffset = new Vector3();
const rz = (v: Vector3, a: number): Vector3 => v.set(v.x * Math.cos(a) - v.y * Math.sin(a), v.x * Math.sin(a) + v.y * Math.cos(a), v.z);

/** Where the lantern glass is in figure space (feet at the origin, before scale and heading). */
export function lanternPoint(kit: FigureKit, kind: Kind, hat: number, p: Pose, out = new Vector3()): Vector3 {
  // The hand (a worker's lantern ring, or a lead's grip) through the arm and the upper body.
  if (kind === "lead") out.set(J.grip[0], J.grip[1], J.grip[2]);
  else out.set(J.handR[0], J.handR[1], J.handR[2]);
  out.sub(SH_R);
  rx(rz(out, -p.armROut), p.armR).add(SH_R).sub(WAIST);
  rz(rx(out, p.lean), p.list).add(WAIST);
  // A lead's lantern hangs from its pole's hook, which rides upright with the grip.
  if (kind === "lead") out.add(hookOffset.set((kit.hooks[hat * 3] ?? 0) - J.grip[0], (kit.hooks[hat * 3 + 1] ?? 1) - J.grip[1], (kit.hooks[hat * 3 + 2] ?? 0) - J.grip[2]));
  out.y += p.bob - (kind === "lead" ? 0.1 : 0.07);
  return out;
}

export function buildFigures(capacity: number, options: FigureOptions = {}): FigureLayer {
  const detail = options.detail ?? "full";
  const trails = options.trails ?? true;
  let snow = options.snow ?? false;
  const root = new Object3D();
  root.name = "figures";
  // One instanced mesh per kind and hat: a figure is sent only its own hat and
  // pole, and a crowd costs one draw per hat in use. On mid and high there is
  // a second set at low detail for figures too small on screen to show a
  // scarf or a cane (distance LOD); the low tier has only that set.
  const set = (d: Detail): Record<Kind, Body[]> => ({
    lead: OPTIONS.lead.hat.map((_, h) => new Body("lead", h, capacity, d)),
    worker: OPTIONS.worker.hat.map((_, h) => new Body("worker", h, capacity, d)),
  });
  const near = set(detail);
  const far = detail === "low" ? near : set("low");
  const all = [...new Set([...near.lead, ...near.worker, ...far.lead, ...far.worker])];
  for (const b of all) root.add(b.mesh);
  const bodyOf = (d: Dress, small = false): Body => {
    const bodies = small ? far : near;
    return (bodies[d.kind][d.opts[0]] ?? bodies[d.kind][0]) as Body;
  };

  const glows = new Glows(capacity * (3 + TRAIL), true);
  glows.material.uniforms.minPx = { value: 7 };
  glows.material.vertexShader = glows.material.vertexShader
    .replace("gl_PointSize = min(", "gl_PointSize = max(minPx, min(")
    .replace(", 150.0);", ", 150.0));")
    .replace("uniform float pxScale;", "uniform float pxScale;\n  uniform float minPx;");
  const pools = new Pools(capacity);
  // The lantern's reflection on the wet cobbles: a short warm streak from its
  // foot toward the eye (none on snow, which does not shine).
  const sheen = new Pools(capacity);
  sheen.mesh.name = "lantern-sheen";
  const spots = new Spots(MAX_SPOTS);
  const marks = new Marks(capacity);
  root.add(glows.points, pools.mesh, sheen.mesh, spots.mesh, marks.points);

  const mtx = new Matrix4();
  const q = new Quaternion();
  const e = new Euler();
  const v = new Vector3();
  const s = new Vector3();
  const coat = new Color(P.coat);
  const red = new Color(P.stuck).multiplyScalar(0.55);
  const amber = new Color(P.waiting);
  const ghostC = new Color(P.ghost);
  const tint = new Color();
  const lc = new Color();
  const colors = new Map<string, Color>();
  const colorOf = (bot: string): Color => {
    let c = colors.get(bot);
    if (!c) colors.set(bot, (c = lanternColor(bot)));
    return c;
  };
  const tracks = new Map<string, Track>();
  const dressed = new Map<string, Dress>();
  const work: { x: number; z: number; color: Color }[] = [];
  // Follow spots in the palette: a pale gaslight over work, amber only while
  // waiting on the owner, red only when stuck, pale moonlight for any other wait.
  const spotWork = new Color(P.gaslight).lerp(new Color(P.moon), 0.35);
  const spotOwner = new Color(P.waiting);
  const spotStuck = new Color(P.stuck).multiplyScalar(0.8);
  const spotMoon = new Color(P.moonlight).lerp(new Color(P.moon), 0.5).multiplyScalar(0.7);
  const spotCands: { f: Figure; d: number; c: Color; sx: number; sy: number; sz: number }[] = [];
  const foot = { x: 0, y: 0, z: 0 };
  const source = { x: 0, y: 0, z: 0 };
  const camPos = new Vector3();
  const frustum = new Frustum();
  const vp = new Matrix4();
  const target: Pose = { ...REST };
  const lp = new Vector3();

  const poseOf = (f: Figure, d: Dress, t: number): Pose => {
    const action = actionOf(f);
    const want = poseFor(action, d.kind, t, { stride: f.stride, lift: f.lift, activity: f.agent.activity ?? null, id: f.id });
    Object.assign(target, want);
    let tr = tracks.get(f.id);
    if (!tr) tracks.set(f.id, (tr = { action, since: -1e9, from: { ...want }, shown: { ...want } }));
    if (tr.action !== action) {
      tr.from = { ...tr.shown };
      tr.action = action;
      tr.since = t;
    }
    const k = Math.min(1, (t - tr.since) / BLEND);
    if (k < 1) blendPose(tr.from, target, k * k * (3 - 2 * k), tr.shown);
    else Object.assign(tr.shown, target);
    return tr.shown;
  };

  const dressFor = (f: Figure): Dress => {
    const d = options.dress?.(f) ?? dressOf(f, snow);
    dressed.set(f.id, d);
    return d;
  };

  /** World position of a figure's lantern glass. */
  const lanternWorld = (f: Figure, d: Dress, p: Pose, out: Vector3): Vector3 => {
    lanternPoint(bodyOf(d).kit, d.kind, d.opts[0], p, out).multiplyScalar(FIGURE_HEIGHT * d.scale);
    out.applyAxisAngle(v.set(0, 1, 0), f.heading);
    return out.set(out.x + f.x, out.y + f.y, out.z + f.z);
  };

  return {
    root,
    lanternOf(f) {
      const d = dressed.get(f.id) ?? dressFor(f);
      const p = tracks.get(f.id)?.shown ?? REST;
      return lanternWorld(f, d, p, new Vector3());
    },
    working: () => work,
    clearColors: () => colors.clear(),
    setSnow(on) {
      snow = on;
    },
    update(figures, t, _dt, pxScale, camera) {
      for (const b of all) b.count = 0;
      let n = 0;
      let ng = 0;
      let nm = 0;
      let nr = 0;
      work.length = 0;
      spotCands.length = 0;
      if (camera) {
        camPos.setFromMatrixPosition(camera.matrixWorld);
        frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }
      const seen = new Set<string>();
      for (const f of figures) {
        if (n >= capacity) break;
        seen.add(f.id);
        const d = dressFor(f);
        // Distance LOD: under LOD_PX tall on screen, the low-detail kit.
        const small = camera !== undefined && (FIGURE_HEIGHT * d.scale * pxScale) / Math.max(1, camPos.distanceTo(v.set(f.x, f.y + 1, f.z))) < LOD_PX;
        const body = bodyOf(d, small);
        if (body.count >= capacity) continue;
        const i = body.count++;
        const p = poseOf(f, d, t);
        const key = f.display.key;
        const stuck = key === "stuck" || f.agent.stuck === true;
        const owner = key === "owner";
        const finished = key === "finished";
        const k = FIGURE_HEIGHT * d.scale;

        // On its ground: a bridge's deck where it crosses one (Figure.y).
        mtx.compose(v.set(f.x, f.y, f.z), q.setFromEuler(e.set(0, f.heading, 0)), s.set(k, k, k));
        body.mesh.setMatrixAt(i, mtx);
        // Ink coats; a stuck figure goes rust-red, a finished one fades to ghost-light.
        tint.copy(coat).multiplyScalar(0.6 + 0.4 * f.presence);
        if (stuck) tint.lerp(red, 0.06);
        if (finished) tint.lerp(ghostC, 0.05 * f.presence);
        body.mesh.setColorAt(i, tint);
        body.opts.setXYZW(i, d.opts[0], d.opts[1], d.opts[2], d.opts[3]);
        packPose(p, packed);
        for (let j = 0; j < 3; j++) body.pose[j]?.setXYZW(i, packed[j * 4] ?? 0, packed[j * 4 + 1] ?? 0, packed[j * 4 + 2] ?? 0, packed[j * 4 + 3] ?? 0);

        // The lantern: warm gaslight with a faint tint of the bot's glass. Its
        // light carries the state: lifted and pulsing slowly in amber while it
        // waits on the owner, dimmed for any other wait, a still dim red when
        // stuck, a cool pale glow once finished.
        const lead = d.kind === "lead";
        const pulse = owner ? 0.6 + 0.4 * Math.sin(t * 1.4 + f.stride) : 1;
        const level = stuck ? 0.3 : key === "waiting" ? 0.55 + 0.08 * Math.sin(t * 0.8 + f.stride) : finished ? 0.45 : owner ? 1.15 * pulse : 1;
        const glow = f.glow * level * f.presence;
        const c = stuck ? red : owner ? amber : finished ? ghostC : colorOf(f.agent.bot);
        lc.copy(c).multiplyScalar(0.25 + 2.4 * glow);
        body.lamp.setXYZW(i, lc.r, lc.g, lc.b, lead ? 0.9 : 0.6);

        const at = lanternWorld(f, d, p, lp);
        glows.set(ng++, at.x, at.y, at.z, lc.copy(c).multiplyScalar(2.4 * glow), (lead ? 1.8 : 1.0) * (0.4 + 0.6 * glow), 0.15);
        glows.set(ng++, at.x, at.y, at.z, lc.copy(c).multiplyScalar((lead ? 0.7 : 0.5) * glow), (lead ? 4.5 : 2.2) * (0.4 + 0.6 * glow), 0);
        // Waiting on the owner: a soft amber halo round the lifted lantern, growing with the lift.
        if (owner && f.lift > 0.02) glows.set(ng++, at.x, at.y, at.z, lc.copy(amber).multiplyScalar(0.9 * f.lift * pulse), (lead ? 6 : 4.5) * f.lift, 0);
        if (trails && f.mode === "walk")
          for (let j = 1; j <= TRAIL; j++) {
            const back = j * 0.9;
            glows.set(ng++, at.x - Math.sin(f.heading) * back, f.y + 0.5, at.z - Math.cos(f.heading) * back, lc.copy(c).multiplyScalar((0.35 * glow) / j), 1.2, 0);
          }
        // A small warm spill at the feet, never a coloured pool.
        pools.set(n, at.x, f.y + 0.05, at.z, (lead ? 1.8 : 1.2) * (0.4 + 0.6 * glow), lc.copy(c).multiplyScalar(0.22 * glow));
        if (camera && !snow && glow > 0.05) {
          const dx = camPos.x - at.x;
          const dz = camPos.z - at.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 1) {
            // Longer the higher it hangs and the lower the eye looks across the ground.
            const len = Math.min(2.6, (0.5 + 0.9 * (at.y - f.y)) * (1 + 6 / Math.max(2, camPos.y - f.y)) * 0.5);
            const back = 0.2 + len / 2;
            sheen.streak(nr++, at.x + (dx / dist) * back, f.y + 0.06, at.z + (dz / dist) * back, lead ? 0.6 : 0.45, len, Math.atan2(dx, dz), lc.copy(c).multiplyScalar(0.75 * glow));
          }
        }
        if (key === "working") work.push({ x: f.x, z: f.z, color: c });
        const spotC = stuck ? spotStuck : owner ? spotOwner : key === "working" ? spotWork : key === "waiting" ? spotMoon : null;
        if (lead && spotC && f.presence > 0.5 && (!camera || frustum.containsPoint(v.set(f.x, f.y + 6, f.z))))
          spotCands.push({ f, d: camera ? camPos.distanceToSquared(v.set(f.x, 0, f.z)) : 0, c: spotC, sx: at.x, sy: at.y, sz: at.z });

        // One small, quiet mark, and only for a figure waiting on the owner.
        if (owner && f.presence > 0.5) {
          const top = FIGURE_HEIGHT * d.scale * (lead ? 1.7 : 1.35);
          marks.set(nm++, f.x, Math.max(f.y + top, at.y + 0.7), f.z, lc.copy(amber).multiplyScalar(0.7 + 0.3 * pulse), 0.8);
        }
        n++;
      }
      for (const id of tracks.keys()) if (!seen.has(id)) {
        tracks.delete(id);
        dressed.delete(id);
      }
      // Follow spots: the nearest active leads, capped so they never become noise.
      spotCands.sort((a, b) => a.d - b.d);
      let ns = 0;
      for (const { f, c, sx, sy, sz } of spotCands) {
        if (ns >= MAX_SPOTS) break;
        const k = c === spotOwner ? 0.35 + 0.2 * Math.sin(t * 1.4 + f.stride) : c === spotWork ? 0.6 : 0.45;
        // From the lead's own lantern down over it: wider the higher it hangs.
        foot.x = f.x;
        foot.y = f.y;
        foot.z = f.z;
        source.x = sx;
        source.y = sy;
        source.z = sz;
        spots.set(ns++, foot, source, 0.55 * Math.max(1, sy - f.y), c, k * f.presence);
      }
      spots.commit(ns);
      for (const b of all) b.commit();
      glows.commit(ng);
      glows.update(t, pxScale);
      pools.commit(n);
      sheen.commit(nr);
      marks.commit(nm, pxScale);
    },
  };
}
