// The builder the generators write into. Solids are vertex-coloured with a
// height gradient baked in (darker at the foot, as if the street haze
// swallowed it), and merged into a few chunks along the river so the camera
// can cull what it doesn't see. Their normals are baked here too: flat by
// default (crisp walls and slates), creased where a generator asks, so a
// turned shaft or a swept roof shades as one curved surface at no extra
// triangles. Round things take more segments on the higher tiers (`segs`). Windows, glows, light
// pools, fog cards and smoke are recorded as instances for one draw call each
// per chunk.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  Matrix4,
  MathUtils,
  Object3D,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
  type BufferGeometry as Geo,
  type Material,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { riverZ } from "../../plan/layout";
import type { Rng } from "../../rand";
import { K, P, SHAPE } from "./style";

export { K } from "./style";
/** Storey height. */
export const FH = SHAPE.floor;

export const M4 = (): Matrix4 => new Matrix4();
export const T = (x: number, y: number, z: number): Matrix4 => M4().makeTranslation(x, y, z);
export const RY = (a: number): Matrix4 => M4().makeRotationY(a);
export const RZ = (a: number): Matrix4 => M4().makeRotationZ(a);
export const RX = (a: number): Matrix4 => M4().makeRotationX(a);
export const S = (x: number, y: number, z: number): Matrix4 => M4().makeScale(x, y, z);
export const mul = (...ms: Matrix4[]): Matrix4 => ms.reduce((a, b) => a.clone().multiply(b), M4());
/** x += kx*y, z += kz*y: the crooked, misremembered lean. */
export const shearXY = (kx: number, kz: number): Matrix4 => M4().set(1, kx, 0, 0, 0, 1, 0, 0, 0, kz, 1, 0, 0, 0, 0, 1);

export const BOX = new BoxGeometry(1, 1, 1);
/** A chimney stack section: a unit four-sided prism without caps (8 triangles), base at y = 0. */
export const STACK = new CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1, true).rotateY(Math.PI / 4).translate(0, 0.5, 0);
/** A box without its bottom face (10 triangles), for things standing on something. */
export const LID = (() => {
  const g = new BoxGeometry(1, 1, 1);
  const idx = g.getIndex();
  // BoxGeometry's groups go +x, -x, +y, -y, +z, -z; drop -y.
  if (idx) g.setIndex([...Array.from(idx.array).slice(0, 18), ...Array.from(idx.array).slice(24)]);
  return g;
})();
/** A chimney pot: a short tapered prism. */
export const POT = new CylinderGeometry(0.13 * K, 0.17 * K, 0.75 * K, 3, 1, true);

/**
 * Faces meeting at less than this share a normal when a solid is added
 * `smooth`: the flats of a turned shaft and the steps of a swept profile
 * blend, while a cornice's corner and a roof's hips stay crisp.
 */
export const SMOOTH = MathUtils.degToRad(50);

/**
 * A gable roof prism with its ridge along x, base at y = 0. With `sweep` the
 * slopes sag toward the eaves (a bell-cast roof) instead of running straight.
 */
export function gable(w: number, d: number, rh: number, ov = 0.35 * K, sweep = 0): Geo {
  const s = new Shape();
  const half = d / 2 + ov;
  s.moveTo(-half, 0);
  s.lineTo(half, 0);
  if (sweep > 0) s.lineTo(half * 0.44, rh * (0.56 - sweep));
  s.lineTo(0, rh);
  if (sweep > 0) s.lineTo(-half * 0.44, rh * (0.56 - sweep));
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: w + ov * 2, bevelEnabled: false });
  g.translate(0, 0, -w / 2 - ov);
  g.rotateY(Math.PI / 2);
  return g;
}

/** A fixed pseudo-random number in 0..1 for n, so detail can vary without drawing from the city's dice. */
export const noise = (n: number): number => {
  const v = Math.sin(n * 12.9898 + 4.1) * 43758.5453;
  return v - Math.floor(v);
};

/** Drops the zero-area triangles a profile leaves where it touches the axis. */
function withoutSlivers(g: Geo): Geo {
  const flat = g.index ? g.toNonIndexed() : g;
  const p = flat.getAttribute("position").array;
  const out: number[] = [];
  for (let i = 0; i < p.length; i += 9) {
    const same = (a: number, b: number): boolean => Math.abs((p[a] as number) - (p[b] as number)) + Math.abs((p[a + 1] as number) - (p[b + 1] as number)) + Math.abs((p[a + 2] as number) - (p[b + 2] as number)) < 1e-6;
    if (same(i, i + 3) || same(i + 3, i + 6) || same(i, i + 6)) continue;
    for (let k = 0; k < 9; k++) out.push(p[i + k] as number);
  }
  if (flat !== g) flat.dispose();
  const res = new BufferGeometry();
  res.setAttribute("position", new BufferAttribute(new Float32Array(out), 3));
  return res;
}

export type Profile = readonly (readonly [number, number])[];

/**
 * A turned solid: `profile` is [radius, height] pairs from the foot up, swept
 * round y in `sides` flats with a flat (not a corner) toward +z. End the
 * profile at radius 0 to close the top. Add it `smooth` and the flats shade
 * as one round surface while the profile's sharp corners stay sharp.
 */
export function turned(profile: Profile, sides: number): Geo {
  const g = new LatheGeometry(profile.map(([r, y]) => new Vector2(Math.max(0, r), y)), sides);
  g.rotateY(Math.PI / sides);
  const res = withoutSlivers(g);
  g.dispose();
  return res;
}

/** Profile points along a concave sweep from radius r0 at y0 to r1 at y1: p = 1 is straight, more sags further. */
export function sweep(r0: number, y0: number, r1: number, y1: number, p: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([r1 + (r0 - r1) * Math.pow(1 - t, p), y0 + (y1 - y0) * t]);
  }
  return out;
}

/**
 * Pulls a turned solid's plan from round toward square by `f(y)` (1 = as
 * turned): each vertex slides along the flat it sits on, so an eight-sided
 * section becomes a square with chamfered corners and broad, true faces.
 */
export function squared(g: Geo, f: (y: number) => number): Geo {
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const k = f(pos.getY(i));
    if (Math.abs(pos.getX(i)) > Math.abs(pos.getZ(i))) pos.setZ(i, pos.getZ(i) * k);
    else pos.setX(i, pos.getX(i) * k);
  }
  return g;
}

/**
 * A steep four-sided hat on a w × d base, h to its point: the eaves kick out
 * and the slope sweeps up concave to a point that leans off true by `bend`
 * (as RZ would turn it). A lean, never a curl. `rings` is how many steps the
 * sweep takes; added `smooth`, even two read as a curve.
 */
export function hatGeo(w: number, d: number, h: number, bend: number, rings = 3): Geo {
  const prof: [number, number][] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const u = 1 - t;
    prof.push([Math.SQRT1_2 * (0.92 * Math.pow(u, 1.55) + 0.08 * u) * (1 + 0.14 * Math.pow(u, 8)), t * h]);
  }
  const g = turned(prof, 4);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / h;
    const s = Math.max(0, (t - 0.35) / 0.65);
    pos.setXYZ(i, pos.getX(i) * w - 0.5 * h * Math.sin(bend) * s * s, pos.getY(i) - 0.08 * h * Math.abs(Math.sin(bend)) * s * s, pos.getZ(i) * d);
  }
  return g;
}

/**
 * A box with every edge chamfered by b, so each edge shows a thin facet that
 * catches the moon instead of a razor line. Centred, like BOX; 60 triangles.
 */
export function chamfered(w: number, h: number, d: number, b: number): Geo {
  const x = w / 2 - b;
  const z = d / 2 - b;
  const c = Math.min(b, x * 0.9, z * 0.9);
  const s = new Shape();
  s.moveTo(-x + c, -z);
  s.lineTo(x - c, -z);
  s.lineTo(x, -z + c);
  s.lineTo(x, z - c);
  s.lineTo(x - c, z);
  s.lineTo(-x + c, z);
  s.lineTo(-x, z - c);
  s.lineTo(-x, -z + c);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -(h - 2 * b) / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

const UP = new Vector3(0, 1, 0);

/** A tapering shaft from p to q, radius r0 at p and r1 at q. */
export function seg(p: Vector3, q: Vector3, r0: number, r1: number, sides = 5): Geo {
  const d = q.clone().sub(p);
  const len = d.length();
  const g = new CylinderGeometry(r1, r0, len, sides).translate(0, len / 2, 0);
  const m = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(UP, d.normalize()));
  m.setPosition(p);
  return g.applyMatrix4(m).toNonIndexed();
}

/**
 * The shape language's one ornament: a tapering shaft of height h that bends
 * a little and ends in a spiral of radius cr turning a little more than once.
 * It belongs to the Crooked Hour alone. One continuous tube, so added
 * `smooth` it shades as a single drawn line. The tip is in `userData.tip`.
 */
export function curlGeo(h: number, r0: number, cr: number, turns = 1.15, bend = 0.08, n = 12, sides = 5): Geo {
  const pts: Vector3[] = [];
  const stem = Math.max(4, Math.round(n / 3));
  for (let i = 0; i <= stem; i++) {
    const t = i / stem;
    pts.push(new Vector3(Math.sin(t * Math.PI) * bend * h, t * h, 0));
  }
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = Math.PI - t * turns * Math.PI * 2;
    const rad = cr * (1 - 0.7 * t);
    pts.push(new Vector3(cr + Math.cos(a) * rad, h + Math.sin(a) * rad, 0));
  }
  const N = pts.length - 1;
  // The curl lies in the xy plane, so each ring stands on the in-plane normal and z.
  const ring = (i: number): Vector3[] => {
    const a = pts[Math.max(0, i - 1)] as Vector3;
    const b = pts[Math.min(N, i + 1)] as Vector3;
    const tan = b.clone().sub(a).normalize();
    const nrm = new Vector3(tan.y, -tan.x, 0);
    const r = r0 * (1 - (0.82 * i) / N);
    const out: Vector3[] = [];
    for (let k = 0; k < sides; k++) {
      const ang = (k / sides) * Math.PI * 2;
      out.push((pts[i] as Vector3).clone().addScaledVector(nrm, Math.cos(ang) * r).add(new Vector3(0, 0, Math.sin(ang) * r)));
    }
    return out;
  };
  const v: number[] = [];
  const tri = (a: Vector3, b: Vector3, c: Vector3): number => v.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  let prev = ring(0);
  for (let i = 1; i <= N; i++) {
    const next = ring(i);
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      tri(prev[k] as Vector3, next[k] as Vector3, prev[k1] as Vector3);
      tri(prev[k1] as Vector3, next[k] as Vector3, next[k1] as Vector3);
    }
    prev = next;
  }
  const tip = pts[N] as Vector3;
  const before = pts[N - 1] as Vector3;
  const end = tip.clone().add(tip.clone().sub(before).normalize().multiplyScalar(r0 * 0.3));
  for (let k = 0; k < sides; k++) tri(prev[k] as Vector3, end, prev[(k + 1) % sides] as Vector3);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(v), 3));
  g.userData.tip = tip;
  return g;
}

/** A four-sided frustum (mansard, hip, spire base), base w × d at y = 0; `open` drops both caps (8 triangles, for walls under a roof). */
export function frustum(w: number, d: number, h: number, top: number, open = false): Geo {
  const g = new CylinderGeometry(top * Math.SQRT1_2, Math.SQRT1_2, h, 4, 1, open);
  g.rotateY(Math.PI / 4);
  g.translate(0, h / 2, 0);
  g.scale(w, 1, d);
  return g;
}

export interface Instance {
  m: Matrix4;
  c: Color;
}

export interface GlowRec {
  x: number;
  y: number;
  z: number;
  c: Color;
  size: number;
  flicker: number;
}

export interface PoolRec {
  x: number;
  y: number;
  z: number;
  r: number;
  c: Color;
}

export interface CardRec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  opacity: number;
  tint: number;
  /** Smoke rises and loops; fog drifts. */
  smoke: boolean;
  phase: number;
}

/** A window that a neighbourhood can relight. */
/** A painted spot cone standing on the ground (theatre spot, follow spot). */
export interface ShaftRec {
  x: number;
  y: number;
  z: number;
  h: number;
  r: number;
  c: Color;
  tiltX: number;
  tiltZ: number;
  /** The far end's radius as a share of r: 0 narrows to a point, above 1 widens away from the source. */
  flare: number;
}

export interface HoodWindow {
  hood: number;
  index: number;
  u: number;
}

const CHUNK = 90;

export class Kit {
  readonly r: Rng;
  readonly chunks = new Map<string, Geo[]>();
  readonly windows = new Map<string, Instance[]>();
  /** Windows that belong to a neighbourhood, by chunk key and index. */
  readonly hoodWindows: (HoodWindow & { chunk: string })[] = [];
  readonly glows: GlowRec[] = [];
  readonly pools: PoolRec[] = [];
  readonly cards: CardRec[] = [];
  readonly shafts: ShaftRec[] = [];
  readonly smokes: Vector3[] = [];
  readonly twigs: number[] = [];
  /** Finished objects that are not merged (painted backdrops). */
  readonly extras: Object3D[] = [];
  /** Self-lit solids (clock faces, lantern rooms, glazing): drawn unlit and bright. */
  readonly lit: Geo[] = [];
  /** Neighbourhood being built, or -1. Windows built meanwhile can be relit. */
  hood = -1;
  /** When set, house() places relative to this frame (a landmark's foot). */
  origin: Matrix4 | null = null;
  /** Every house's ground footprint, in world x, z: a circle of radius r, and half its depth front to back (house() records it; none under an origin). */
  readonly lots: { x: number; z: number; r: number; half: number }[] = [];
  /** Detail level: 0 = far silhouettes only, 1 = fabric, 2 = close-up. */
  detail = 1;
  /** How much smoothness the tier can pay for: 0 = low (lean), 1 = mid, 2 = high. */
  readonly tier: 0 | 1 | 2;

  constructor(r: Rng, tier: "low" | "mid" | "high" = "low") {
    this.r = r;
    this.tier = tier === "high" ? 2 : tier === "mid" ? 1 : 0;
  }

  /** Radial segments for a round thing that gets by on n on the low tier: half as many again on mid, twice on high. */
  segs(n: number): number {
    return this.tier === 0 ? n : this.tier === 1 ? Math.ceil((n * 1.5) / 2) * 2 : n * 2;
  }

  /** One of three values by tier (low, mid, high). */
  byTier<T>(low: T, mid: T, high: T): T {
    return this.tier === 0 ? low : this.tier === 1 ? mid : high;
  }

  /**
   * Makes the solids' material light by the normals baked in `add` instead
   * of per-triangle ones. The material stays `flatShading`, which is how the
   * snow tells the solids from the ground.
   */
  static shade<M extends Material>(mat: M): M {
    const before = mat.onBeforeCompile.bind(mat);
    const key = mat.customProgramCacheKey();
    mat.onBeforeCompile = (s: WebGLProgramParametersWithUniforms, r: WebGLRenderer) => {
      before(s, r);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vKitNormal;").replace("#include <normal_vertex>", "#include <normal_vertex>\n\tvKitNormal = normalize(transformedNormal);");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vKitNormal;").replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n\tnormal = normalize(vKitNormal);");
    };
    mat.customProgramCacheKey = () => `${key}|kitNormals`;
    return mat;
  }

  rr(a: number, b: number): number {
    return a + (b - a) * this.r();
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.r() * list.length)] as T;
  }

  /** The merge chunk for a point: 90 wide, and the two banks apart, so a view across the river culls the bank behind it. */
  static chunkOf(x: number, z: number): string {
    return `${Math.floor(x / CHUNK)}:${z < -150 ? "f" : z > 150 ? "s" : z < riverZ(x) ? "n" : "b"}`;
  }

  /**
   * Adds a solid. `crease` > 0 (usually SMOOTH) blends the normals of faces
   * meeting at less than that angle; 0 keeps every face flat.
   */
  add(geo: Geo, m: Matrix4, hex: string | Color, grad = 1, crease = 0): void {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== "position") g.deleteAttribute(k);
    if (crease > 0) g = toCreasedNormals(g, crease);
    else g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const n = pos.count;
    const c = new Float32Array(n * 3);
    const col = hex instanceof Color ? hex : new Color(hex);
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < n; i++) {
      const k = 1 - grad * 0.38 * (1 - MathUtils.smoothstep(pos.getY(i), 0, 16 * K));
      c[i * 3] = col.r * k;
      c[i * 3 + 1] = col.g * k;
      c[i * 3 + 2] = col.b * k;
      sx += pos.getX(i);
      sz += pos.getZ(i);
    }
    g.setAttribute("color", new BufferAttribute(c, 3));
    const key = Kit.chunkOf(sx / Math.max(1, n), sz / Math.max(1, n));
    let list = this.chunks.get(key);
    if (!list) this.chunks.set(key, (list = []));
    list.push(g);
  }

  /** A self-lit solid; colour values above 1 bloom on the tiers with bloom. */
  addLit(geo: Geo, m: Matrix4, c: Color): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== "position") g.deleteAttribute(k);
    const n = g.getAttribute("position").count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new BufferAttribute(col, 3));
    // Its size, so the material can tell when it fills the frame (litMaterial).
    g.computeBoundingSphere();
    g.setAttribute("litR", new BufferAttribute(new Float32Array(n).fill(g.boundingSphere?.radius ?? 0), 1));
    this.lit.push(g);
  }

  box(m: Matrix4, w: number, h: number, d: number, hex: string | Color, grad = 1): void {
    this.add(BOX, mul(m, S(w, h, d)), hex, grad);
  }

  /** A box for trim that is seen close (plinths, cornices, sills): its edges are chamfered on the tiers that can pay for it. */
  slab(m: Matrix4, w: number, h: number, d: number, hex: string | Color, grad = 0, b = Math.min(w, h, d) * 0.22): void {
    if (this.tier === 0) return this.box(m, w, h, d, hex, grad);
    const g = chamfered(w, h, d, b);
    this.add(g, m, hex, grad);
    g.dispose();
  }

  /**
   * A window pane on the face of a box at `half` from its centre, facing
   * `faceAngle` (0 = +z). Lit ones glow; dark ones are dark glass.
   */
  win(hm: Matrix4, faceAngle: number, half: number, u: number, y: number, ww: number, wh: number, lit: boolean, shop = false): void {
    // No window hangs straight (shop fronts do).
    const m = mul(hm, RY(faceAngle), T(u, y, half + 0.02), RZ(shop ? 0 : this.rr(-SHAPE.windowTilt, SHAPE.windowTilt)));
    const at = new Vector3().setFromMatrixPosition(m);
    const key = Kit.chunkOf(at.x, at.z);
    let list = this.windows.get(key);
    if (!list) this.windows.set(key, (list = []));
    const c = lit ? this.litColor(shop) : this.darkColor();
    if (this.hood >= 0) this.hoodWindows.push({ hood: this.hood, chunk: key, index: list.length, u: this.r() });
    list.push({ m: mul(m, S(ww, wh, 1)), c });
  }

  litColor(shop = false): Color {
    return new Color(this.pick(P.win)).multiplyScalar(shop ? this.rr(2.0, 2.8) : this.rr(0.9, 1.8));
  }

  darkColor(): Color {
    return new Color(P.darkGlass).multiplyScalar(this.rr(0.5, 1.1));
  }

  glow(x: number, y: number, z: number, hex: string | Color, size: number, k = 1, flicker = 0): void {
    this.glows.push({ x, y, z, c: new Color(hex).multiplyScalar(k), size, flicker });
  }

  pool(x: number, z: number, r: number, hex: string | Color, k: number, y = 0.04): void {
    this.pools.push({ x, y, z, r, c: new Color(hex).multiplyScalar(k) });
  }

  /** A cone of light standing on its source at (x, y, z), h long, r wide there, turned by Euler(tiltX, 0, tiltZ); `flare` sizes its far end (ShaftRec). */
  shaft(x: number, y: number, z: number, h: number, r: number, hex: string | Color, k: number, tiltX = 0, tiltZ = 0, flare = 0): void {
    this.shafts.push({ x, y, z, h, r, c: new Color(hex).multiplyScalar(k), tiltX, tiltZ, flare });
  }

  card(x: number, y: number, z: number, sx: number, sy: number, opacity: number, tint = 1): void {
    this.cards.push({ x, y, z, sx, sy, opacity, tint, smoke: false, phase: this.r() });
  }

  /** Merged geometry per chunk. */
  merged(): Map<string, BufferGeometry> {
    const out = new Map<string, BufferGeometry>();
    for (const [k, list] of this.chunks) {
      const g = mergeGeometries(list);
      if (g) out.set(k, g);
      for (const p of list) p.dispose();
    }
    return out;
  }
}
