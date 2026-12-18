// The attract camera as a dark ride: one closed track, generated from the
// plan, that glides low through the city like a ride car. It runs along the
// river at boat height past the embankment lamps (hopping the bridges), climbs
// onto the quay square and up the vanishing street to the Crooked Hour, turns
// in front of the clock at its height, drifts back out over the roofs and
// down onto the river again, then at the east end swings over to the south
// bank and comes home behind its rooftops past the overview. Each
// neighbourhood is a scene: the car slows in front of its landmark and holds
// longer where agents are working, and a neighbourhood whose agent has just
// started waiting on the owner becomes the next scene.
//
// The track is two closed centripetal Catmull-Rom splines through the same
// stops (where the car is, and where it looks), sampled densely. The car's
// speed is a smooth profile along the track: full speed between scenes,
// easing down to a crawl at each one and back up, so it never jerks.

import { CatmullRomCurve3, Vector3 } from "three";
import { riverZ } from "../plan/layout";
import type { CityLayout } from "../plan/streets";
import { CAMERA_LIMITS, clamp, type Pose, type Vec3 } from "./controls";

/** Full speed between scenes, world units a second (a slow walk to a bicycle). */
export const RIDE_SPEED = 7;
/** How far either side of a scene the car eases down and back up (about the braking distance). */
const RAMP = 26;
/** Braking and pulling away, world units a second squared: gentle, like a ride car. */
const ACCEL = 1.3;
/** Track samples per world unit. */
const SAMPLES_PER_UNIT = 4;
/** Holds, seconds: named scenes, and a neighbourhood's from quiet to busy. */
const HOLD = { quay: 3, tower: 5, overview: 5, quiet: 1, busyMin: 2, busyMax: 5, call: 8 } as const;
/** The stretch at a scene the car crawls over for its hold. */
const CRAWL = 6;
/** The car's height on the water, and over a bridge (the deck tops out near 7). */
const BOAT_Y = 3.6;
const BRIDGE_Y = 11;
/** The most the ride looks up, radians above level: just inside the limits' rideMax. */
const UP = CAMERA_LIMITS.tilt.rideMax - 0.03 - Math.PI / 2;
/** The x of the vanishing street (the look's MAIN.x) and its far end, back from the river. */
const STREET_X = 0;
const TOWER_BACK = 112;

export type SceneKind = "hood" | "quay" | "tower" | "overview";

export interface Stop {
  pos: Vec3;
  look: Vec3;
  scene?: { kind: SceneKind; hood?: number };
}

export interface Scene {
  kind: SceneKind;
  hood?: number;
  /** Index into the stops. */
  stop: number;
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** The stops the track passes through, in ride order. */
export function rideStops(layout: CityLayout): Stop[] {
  const L = layout.plan.halfLength;
  const bridges = layout.plan.bridges;
  const hoods = layout.hoods.map((h, i) => ({ i, x: h.landmark.x, z: h.landmark.z, bank: h.plot.bank, row: h.plot.row }));
  const lookX = (x: number): number => clamp(x, -L + 2, L - 2);
  const stops: Stop[] = [];
  const push = (s: Stop): void => {
    stops.push(s);
  };

  /** A river run eastward from x0 to x1: travel stops, a hop over each bridge, north-bank scenes. */
  const river = (x0: number, x1: number, scenes: typeof hoods): void => {
    const marks: { x: number; stop: Stop }[] = [];
    const free = (x: number, gap: number): boolean => marks.every((m) => Math.abs(m.x - x) >= gap);
    const tops = bridges.filter((bx) => bx >= x0 - 1 && bx <= x1 + 1);
    for (const bx of tops) marks.push({ x: bx, stop: { pos: v(bx, BRIDGE_Y, riverZ(bx) + 5), look: v(lookX(bx + 40), 5, riverZ(bx + 40) - 30) } });
    // Scenes next, nudged along so none sits on a bridge or another scene.
    let last = -Infinity;
    for (const h of [...scenes].sort((a, b) => a.x - b.x)) {
      let x = Math.max(h.x - 14, last + 16);
      for (const bx of tops) if (Math.abs(x - bx) < 14) x = bx + 14;
      last = x;
      const y = h.row === 1 ? 9 : BOAT_Y + 1.5;
      marks.push({ x, stop: { pos: v(x, y, riverZ(x) + 7), look: v(lookX(h.x), h.row === 1 ? 9 : 6, h.z), scene: { kind: "hood", hood: h.i } } });
    }
    // Down off each bridge where there is room, then travel stops in the gaps.
    for (const bx of tops)
      for (const dx of [-15, 15])
        if (free(bx + dx, 10)) marks.push({ x: bx + dx, stop: { pos: v(bx + dx, BOAT_Y + 0.6, riverZ(bx + dx) + 6), look: v(lookX(bx + dx + 40), 4, riverZ(bx + dx + 40) - 32) } });
    for (let x = x0; x <= x1 + 0.1; x += 34)
      if (free(x, 17)) marks.push({ x, stop: { pos: v(x, BOAT_Y, riverZ(x) + 6), look: v(lookX(x + 40), 4, riverZ(x + 40) - 34) } });
    marks.sort((a, b) => a.x - b.x);
    for (const m of marks) push(m.stop);
  };

  const north = hoods.filter((h) => h.bank === "north");
  const south = hoods.filter((h) => h.bank === "south").sort((a, b) => b.x - a.x);
  const z0 = riverZ(STREET_X);

  // 1. On the river at boat height, from the west end to the quay.
  river(-L + 24, STREET_X - 40, north.filter((h) => h.x - 14 < STREET_X - 26));
  // 2. The quay square at the foot of the vanishing street, then up it, climbing.
  push({ pos: v(STREET_X - 8, 4.2, z0 - 10), look: v(STREET_X, 5, z0 - 90), scene: { kind: "quay" } });
  push({ pos: v(STREET_X - 2, 7, z0 - 40), look: v(STREET_X, 12, z0 - 140) });
  push({ pos: v(STREET_X, 15, z0 - 60), look: v(STREET_X, 26, z0 - 140) });
  push({ pos: v(STREET_X + 2, 24, z0 - 74), look: v(STREET_X, 40, z0 - TOWER_BACK) });
  // 3. Under the Crooked Hour, looking up at its face, then turning round it. The car stays
  //    below the backdrops' tops here, so they only ever show as a skyline against the sky.
  push({ pos: v(STREET_X + 9, 30, z0 - 80), look: v(STREET_X, 48, z0 - TOWER_BACK), scene: { kind: "tower" } });
  push({ pos: v(STREET_X + 32, 32, z0 - 78), look: v(STREET_X + 3, 44, z0 - TOWER_BACK) });
  // 4. Out over the roofs, visiting the north bank just east of the street from above, then down onto the water.
  // The ones close behind the street are seen from above; the car is back on the water for the rest.
  const rest = north.filter((h) => h.x - 14 >= STREET_X - 26).sort((a, b) => a.x - b.x);
  let x = STREET_X + 30;
  push({ pos: v(x + 18, 31, z0 - 58), look: v(lookX(x + 58), 12, z0 - 110) });
  while (rest.length) {
    const h = rest[0];
    if (!h || (h.x >= STREET_X + 70 && h.x - 14 >= x + 50)) break;
    rest.shift();
    x = Math.max(x + 20, h.x);
    push({ pos: v(x, 26, h.z + 34), look: v(lookX(h.x), 7, h.z), scene: { kind: "hood", hood: h.i } });
  }
  x = Math.max(x, STREET_X + 46) + 26;
  push({ pos: v(x, 20, riverZ(x) - 10), look: v(lookX(x + 40), 6, riverZ(x + 40) - 40) });
  push({ pos: v(x + 14, 9, riverZ(x + 14) + 2), look: v(lookX(x + 54), 5, riverZ(x + 54) - 36) });
  // 5. The river again, east to the far end.
  river(x + 34, L - 24, rest);
  // 6. Swing up and over to the south bank.
  push({ pos: v(L - 6, 6, riverZ(L - 6) + 10), look: v(L - 40, 5, riverZ(L) - 34) });
  push({ pos: v(L, 15, riverZ(L) + 30), look: v(L - 50, 5, riverZ(L) - 30) });
  push({ pos: v(L - 12, 26, riverZ(L) + 96), look: v(L - 60, 8, riverZ(L) - 10) });
  // 7. Home westward behind the south bank's roofs, a scene at each south neighbourhood and the overview.
  const back = (x: number): Vec3 => v(x, 28, riverZ(x) + 124);
  const marks: { x: number; stop: Stop }[] = [];
  let prevX = Infinity;
  for (const h of south) {
    const sx = Math.min(h.x + 8, prevX - 18);
    prevX = sx;
    marks.push({ x: sx, stop: { pos: v(sx, 30, h.z + 46), look: v(lookX(h.x), 6, h.z), scene: { kind: "hood", hood: h.i } } });
  }
  // The overview (frame 1), in the nearest gap to the street's axis.
  let ox = STREET_X;
  for (let k = 0; k < 40 && !marks.every((m) => Math.abs(m.x - ox) >= 18); k++) ox = STREET_X + (k % 2 ? 1 : -1) * Math.ceil((k + 1) / 2) * 6;
  marks.push({ x: ox, stop: { pos: v(ox, 34, 128), look: v(ox, 22, -60), scene: { kind: "overview" } } });
  for (let x = L - 40; x >= -L + 30; x -= 36) {
    if (marks.some((m) => Math.abs(m.x - x) < 18)) continue;
    marks.push({ x, stop: { pos: back(x), look: v(lookX(x - 40), 6, riverZ(x - 40) - 50) } });
  }
  marks.sort((a, b) => b.x - a.x);
  for (const m of marks) stops.push(m.stop);
  // 8. Down over the west end of the embankment onto the water, closing the loop.
  push({ pos: v(-L + 6, 24, riverZ(-L) + 62), look: v(-L + 50, 6, riverZ(-L) - 20) });
  push({ pos: v(-L + 4, 16, riverZ(-L) + 30), look: v(-L + 50, 4, riverZ(-L) - 30) });
  push({ pos: v(-L + 10, 6, riverZ(-L + 10) + 9), look: v(-L + 54, 4, riverZ(-L + 54) - 34) });
  // Every look inside the pitch the camera allows: never steeply down, at most a little up.
  for (const s of stops) {
    const hd = Math.hypot(s.look.x - s.pos.x, s.look.z - s.pos.z);
    s.look.y = clamp(s.look.y, s.pos.y - hd * Math.tan(Math.PI / 2 - 1.1), s.pos.y + hd * Math.tan(UP));
  }
  return stops;
}

/** The pose that sits at `pos` looking at `look`. */
export function poseLooking(pos: Vec3, look: Vec3): Pose {
  const dx = pos.x - look.x;
  const dy = pos.y - look.y;
  const dz = pos.z - look.z;
  const distance = Math.max(1e-6, Math.hypot(dx, dy, dz));
  return { tx: look.x, ty: look.y, tz: look.z, distance, polar: Math.acos(clamp(dy / distance, -1, 1)), yaw: Math.atan2(dx, dz) };
}

export interface RideFrame {
  pose: Pose;
  pos: Vec3;
  look: Vec3;
  /** Bank into the turn, radians (small). */
  roll: number;
  /** Lens: wide and low on the water and in the street, narrower up high (degrees). */
  fov: number;
}

/**
 * The ride car: where it is on the track, how fast it goes there, and the
 * camera it carries. Advance it with step(); it loops forever.
 */
export class Ride {
  readonly stops: Stop[];
  readonly scenes: Scene[];
  readonly #pos: CatmullRomCurve3;
  readonly #look: CatmullRomCurve3;
  readonly #n: number;
  /** Arc length at each sample, and the length of the loop. */
  readonly #s: Float64Array;
  readonly length: number;
  /** Sample points, for finding the nearest one. */
  readonly #pts: Float32Array;
  readonly #roll: Float32Array;
  /** Speed at each sample, from the scene holds. */
  #v: Float64Array;
  #activity: number[] = [];
  readonly #vmax: number;
  #call: number | null = null;
  /** Where the car is, as a fractional sample index. */
  #f = 0;

  constructor(layout: CityLayout, activity: readonly number[] = []) {
    this.stops = rideStops(layout);
    this.scenes = this.stops.flatMap((s, i) => (s.scene ? [{ ...s.scene, stop: i }] : []));
    const vec = (p: Vec3): Vector3 => new Vector3(p.x, p.y, p.z);
    this.#pos = new CatmullRomCurve3(this.stops.map((s) => vec(s.pos)), true, "centripetal");
    this.#look = new CatmullRomCurve3(this.stops.map((s) => vec(s.look)), true, "centripetal");
    const rough = this.#pos.getLength();
    const n = (this.#n = Math.max(200, Math.ceil(rough * SAMPLES_PER_UNIT)));
    this.#s = new Float64Array(n + 1);
    this.#pts = new Float32Array(n * 3);
    const p = new Vector3();
    const prev = new Vector3();
    for (let i = 0; i <= n; i++) {
      this.#pos.getPoint(i / n, p);
      if (i < n) this.#pts.set([p.x, p.y, p.z], i * 3);
      if (i > 0) this.#s[i] = (this.#s[i - 1] ?? 0) + p.distanceTo(prev);
      prev.copy(p);
    }
    this.length = this.#s[n] ?? 0;
    // A bigger city rides a little faster, so a loop stays a few minutes.
    this.#vmax = RIDE_SPEED * clamp(this.length / 1400, 1, 2);
    this.#activity = [...activity];
    this.#v = this.#profile();
    this.#roll = this.#banking();
  }

  /** The track parameter (0..1) of a stop. */
  #stopF(stop: number): number {
    return (stop / this.stops.length) * this.#n;
  }

  #sceneHold(sc: Scene): number {
    if (sc.kind !== "hood") return HOLD[sc.kind];
    const a = clamp(this.#activity[sc.hood ?? -1] ?? 0, 0, 1);
    return a > 0 ? HOLD.busyMin + (HOLD.busyMax - HOLD.busyMin) * a : HOLD.quiet;
  }

  /** The speed profile: full speed, easing down to a crawl at each scene and back up. */
  #profile(): Float64Array {
    const n = this.#n;
    const vmax = this.#vmax;
    const out = new Float64Array(n).fill(vmax);
    const call = this.#call;
    const sCall = call !== null ? this.#sAt(this.#stopF(call)) : 0;
    const sCar = this.#sAt(this.#f);
    const ahead = (s: number): number => (s - sCar + this.length) % this.length;
    for (const sc of this.scenes) {
      const at = this.#sAt(this.#stopF(sc.stop));
      // On the way to a call, the scenes in between are passed without a hold.
      if (call !== null && sc.stop !== call && ahead(at) < ahead(sCall)) continue;
      const hold = sc.stop === call ? HOLD.call : this.#sceneHold(sc);
      // A crawl over a short stretch takes about `hold` seconds.
      const floor = clamp(CRAWL / hold, 0.6, vmax);
      for (let i = 0; i < n; i++) {
        let d = Math.abs((this.#s[i] ?? 0) - at);
        d = Math.min(d, this.length - d);
        // Even braking into the scene and even pulling away: the speed is continuous and the
        // time spent slowing is bounded (about vmax / ACCEL each side).
        const sp = Math.min(vmax, Math.sqrt(floor * floor + 2 * ACCEL * Math.max(0, d - CRAWL / 2)));
        if (sp < (out[i] ?? vmax)) out[i] = sp;
      }
    }
    if (call !== null) {
      // Hurry, gently, towards the call.
      for (let i = 0; i < n; i++) {
        const a = ahead(this.#s[i] ?? 0);
        if (a < ahead(sCall) - RAMP) out[i] = Math.max(out[i] ?? 0, Math.min(vmax * 1.6, (out[i] ?? 0) * 1.6));
      }
    }
    return out;
  }

  /** Bank into turns: proportional to the turn rate at speed, gently capped. */
  #banking(): Float32Array {
    const n = this.#n;
    const out = new Float32Array(n);
    const head = (i: number): number => {
      const a = ((i % n) + n) % n;
      const b = (a + 1) % n;
      return Math.atan2((this.#pts[b * 3] ?? 0) - (this.#pts[a * 3] ?? 0), (this.#pts[b * 3 + 2] ?? 0) - (this.#pts[a * 3 + 2] ?? 0));
    };
    const W = Math.max(2, Math.round(6 * SAMPLES_PER_UNIT));
    for (let i = 0; i < n; i++) {
      let turn = head(i + W) - head(i - W);
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const ds = Math.max(1e-3, 2 * W * (this.length / n));
      const speed = this.#v[i] ?? RIDE_SPEED;
      out[i] = clamp((turn / ds) * speed * speed * 0.02, -0.05, 0.05);
    }
    // Smooth it so the bank swells and settles.
    const sm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = -W; k <= W; k++) acc += out[(((i + k) % n) + n) % n] ?? 0;
      sm[i] = acc / (2 * W + 1);
    }
    return sm;
  }

  #sAt(f: number): number {
    const n = this.#n;
    const w = ((f % n) + n) % n;
    const i = Math.floor(w);
    const a = this.#s[i] ?? 0;
    const b = this.#s[i + 1] ?? a;
    return a + (b - a) * (w - i);
  }

  /** Seconds for one loop at the current holds. */
  get duration(): number {
    let t = 0;
    for (let i = 0; i < this.#n; i++) t += ((this.#s[i + 1] ?? 0) - (this.#s[i] ?? 0)) / (this.#v[i] ?? RIDE_SPEED);
    return t;
  }

  /** Where the car is along the loop, 0..1. */
  get progress(): number {
    return this.#f / this.#n;
  }

  set progress(u: number) {
    this.#f = (((u % 1) + 1) % 1) * this.#n;
  }

  /** The neighbourhood activity (0..1 each, working agents): busier scenes hold longer. */
  setActivity(a: readonly number[]): void {
    if (a.length === this.#activity.length && a.every((x, i) => Math.abs(x - (this.#activity[i] ?? 0)) < 0.05)) return;
    this.#activity = [...a];
    this.#v = this.#profile();
  }

  /** Makes a neighbourhood the next scene (an agent there has started waiting on the owner). */
  call(hood: number): void {
    const sc = this.scenes.find((s) => s.kind === "hood" && s.hood === hood);
    if (!sc || this.#call !== null) return;
    // Already there (or just past): this scene is the call.
    const n = this.#n;
    const toward = (((this.#stopF(sc.stop) - this.#f) % n) + n) % n;
    const span = (RAMP * n) / this.length;
    if (toward < span * 0.2 || toward > n - span) return;
    this.#call = sc.stop;
    this.#v = this.#profile();
  }

  /** The neighbourhood the car is hurrying to, if any. */
  get calling(): number | null {
    return this.#call === null ? null : (this.stops[this.#call]?.scene?.hood ?? null);
  }

  /** Moves the car on by dt seconds along the speed profile. */
  step(dt: number): void {
    const n = this.#n;
    let left = dt;
    const before = this.#f;
    while (left > 1e-9) {
      const i = Math.floor(this.#f) % n;
      const ds = Math.max(1e-6, (this.#s[i + 1] ?? 0) - (this.#s[i] ?? 0));
      const rate = this.#speedAt(this.#f) / ds;
      const toNext = Math.floor(this.#f) + 1 - this.#f;
      const need = toNext / rate;
      if (need >= left) {
        this.#f += left * rate;
        left = 0;
      } else {
        this.#f += toNext;
        left -= need;
      }
    }
    if (this.#call !== null) {
      // The call is answered once the car has crawled through its scene.
      const at = this.#stopF(this.#call);
      const passed = (x: number): number => (((x - at) % n) + n) % n;
      const out = (CRAWL / 2 + RAMP * 0.5) * (n / this.length);
      if (passed(before) < out && passed(this.#f) >= out) {
        this.#call = null;
        this.#v = this.#profile();
      }
    }
    this.#f %= n;
  }

  /** Puts the car at the point of the track nearest p. */
  nearest(p: Vec3): void {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.#n; i++) {
      const d = ((this.#pts[i * 3] ?? 0) - p.x) ** 2 + ((this.#pts[i * 3 + 1] ?? 0) - p.y) ** 2 + ((this.#pts[i * 3 + 2] ?? 0) - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    this.#f = best;
  }

  /** Puts the car at a scene (the still tour). */
  toScene(k: number): void {
    const sc = this.scenes[((k % this.scenes.length) + this.scenes.length) % this.scenes.length];
    if (sc) this.#f = this.#stopF(sc.stop);
  }

  /** The scene nearest ahead of the car. */
  nextScene(): number {
    let best = 0;
    let bestA = Infinity;
    this.scenes.forEach((sc, k) => {
      const a = (((this.#stopF(sc.stop) - this.#f) % this.#n) + this.#n) % this.#n;
      if (a < bestA) {
        bestA = a;
        best = k;
      }
    });
    return best;
  }

  /** The camera at the car's position now (or at progress u). */
  frame(u?: number): RideFrame {
    const f = u === undefined ? this.#f : (((u % 1) + 1) % 1) * this.#n;
    const t = f / this.#n;
    const p = this.#pos.getPoint(t);
    const l = this.#look.getPoint(t);
    const i = Math.floor(f) % this.#n;
    const pos = { x: p.x, y: p.y, z: p.z };
    // The pitch, kept inside the limits between stops too (a continuous clamp, so still smooth).
    const hd = Math.hypot(l.x - p.x, l.z - p.z);
    const look = { x: l.x, y: clamp(l.y, p.y - hd * Math.tan(Math.PI / 2 - 1.08), p.y + hd * Math.tan(UP)), z: l.z };
    const k = clamp((p.y - 4) / 30, 0, 1);
    const fov = 52 - 16 * k * k * (3 - 2 * k);
    return { pos, look, pose: poseLooking(pos, look), roll: this.#roll[i] ?? 0, fov };
  }

  /** The car's speed now, world units a second. */
  get speed(): number {
    return this.#speedAt(this.#f);
  }

  #speedAt(f: number): number {
    const n = this.#n;
    const i = Math.floor(f) % n;
    const a = this.#v[i] ?? RIDE_SPEED;
    const b = this.#v[(i + 1) % n] ?? a;
    return a + (b - a) * (f - Math.floor(f));
  }
}
