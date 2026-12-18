// The builder the generators write into. Solids are flat-shaded and
// vertex-coloured with a height gradient baked in (darker at the foot, as if
// the street haze swallowed it), and merged into a few chunks along the
// river so the camera can cull what it doesn't see. Windows, glows, light
// pools, fog cards and smoke are recorded as instances for one draw call each
// per chunk.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Matrix4,
  MathUtils,
  Object3D,
  Quaternion,
  Shape,
  Vector3,
  type BufferGeometry as Geo,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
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

/** A gable roof prism with its ridge along x, base at y = 0. */
export function gable(w: number, d: number, rh: number, ov = 0.35 * K): Geo {
  const s = new Shape();
  s.moveTo(-d / 2 - ov, 0);
  s.lineTo(d / 2 + ov, 0);
  s.lineTo(0, rh);
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: w + ov * 2, bevelEnabled: false });
  g.translate(0, 0, -w / 2 - ov);
  g.rotateY(Math.PI / 2);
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
 * It finishes spires, roof tips, the tower, lamp posts and branches. The tip
 * is in `userData.tip`.
 */
export function curlGeo(h: number, r0: number, cr: number, turns = 1.15, bend = 0.08, n = 12, sides = 5): Geo {
  const pts: Vector3[] = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    pts.push(new Vector3(Math.sin(t * Math.PI) * bend * h, t * h, 0));
  }
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = Math.PI - t * turns * Math.PI * 2;
    const rad = cr * (1 - 0.7 * t);
    pts.push(new Vector3(cr + Math.cos(a) * rad, h + Math.sin(a) * rad, 0));
  }
  const N = pts.length - 1;
  const parts: Geo[] = [];
  for (let i = 0; i < N; i++) parts.push(seg(pts[i] as Vector3, pts[i + 1] as Vector3, r0 * (1 - (0.82 * i) / N), r0 * (1 - (0.82 * (i + 1)) / N), sides));
  const g = mergeGeometries(parts) ?? new BufferGeometry();
  for (const p of parts) p.dispose();
  g.userData.tip = pts[N];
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
  /** Detail level: 0 = far silhouettes only, 1 = fabric, 2 = close-up. */
  detail = 1;

  constructor(r: Rng) {
    this.r = r;
  }

  rr(a: number, b: number): number {
    return a + (b - a) * this.r();
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.r() * list.length)] as T;
  }

  static chunkOf(x: number, z: number): string {
    return `${Math.floor(x / CHUNK)}:${z < -150 ? "f" : z > 150 ? "s" : "n"}`;
  }

  add(geo: Geo, m: Matrix4, hex: string | Color, grad = 1): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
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
    this.lit.push(g);
  }

  box(m: Matrix4, w: number, h: number, d: number, hex: string | Color, grad = 1): void {
    this.add(BOX, mul(m, S(w, h, d)), hex, grad);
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

  shaft(x: number, y: number, z: number, h: number, r: number, hex: string | Color, k: number, tiltX = 0, tiltZ = 0): void {
    this.shafts.push({ x, y, z, h, r, c: new Color(hex).multiplyScalar(k), tiltX, tiltZ });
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
