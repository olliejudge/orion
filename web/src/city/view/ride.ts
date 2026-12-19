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
/** The most sideways (and over-the-crest) acceleration a turn may give, world units a second squared. */
const LATERAL = 2;
/** Room to brake for a call, world units. */
const RAMP = 30;
/** Braking and pulling away, world units a second squared: gentle, like a ride car. */
const ACCEL = 1.2;
/** Holds, seconds: named scenes, and a neighbourhood's from quiet to busy. */
const HOLD = { quay: 3, tower: 5, overview: 5, quiet: 1, busyMin: 2, busyMax: 5, call: 8 } as const;
/** The stretch at a scene the car crawls over for its hold. */
const CRAWL = 6;
/** The car's height on the water, and its crest over a bridge (clear of the parapet lamps). */
const BOAT_Y = 3.6;
const BRIDGE_Y = 10.5;
/** Half the length of the vertical curve over a bridge, and the spacing of the river run's stops. */
const BRIDGE_W = 45;
const RIVER_STEP = 8;
/** The most the ride looks up, radians above level: just inside the limits' rideMax. */
const UP = CAMERA_LIMITS.tilt.rideMax - 0.03 - Math.PI / 2;
/** The most it looks down, radians below level: inside the limits' tilt.min. */
const DOWN = Math.PI / 2 - 1.08;
/** The x of the vanishing street (the look's MAIN.x) and its far end, back from the river. */
const STREET_X = 0;
/** The south run's height and its distance back from the river. */
const SOUTH_Y = 31;
const SOUTH_BACK = 126;
const TOWER_BACK = 112;

/** The look point stays south of this (inside the limits' target.north). */
const TARGET_NORTH = CAMERA_LIMITS.target.north + 1;
/** Track sample spacing, world units (the track is resampled evenly by arc length). */
const H = 0.5;
/**
 * Smoothing, world units (Gaussian sigma along the track): the car's path
 * (so its turns build up rather than start at a stop), where it looks (so the
 * head turns slowly and never snaps to a new scene), the lens and the bank.
 */
const SMOOTH = { path: 2.5, look: 9, lens: 14, bank: 8 } as const;
/** The look leads the car: it aims where the car will be this many seconds on. */
const LOOK_LEAD_S = 0.7;
/** The speed follows its profile through a critically damped spring at this rate (1/s), anticipating by 2/rate. */
const SPEED_RATE = 2.2;
/** A change of holds (activity, a call) fades in over this long, so the speed never jumps. */
const BLEND_S = 4;
/** Fixed substep for the car's motion, seconds: the same path at any frame rate. */
const SUBSTEP = 1 / 240;

/** A raised cosine: 1 at 0, easing to 0 at ±1 (smooth at both ends). */
function bump(r: number): number {
  return Math.abs(r) >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * r);
}

/** 0 at 0, 1 at 1, with zero slope and curvature at both ends (Perlin's smootherstep). */
export function smoother(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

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

  /**
   * A river run eastward from x0 to x1 at boat height, with stops every few
   * units so its height follows one smooth profile: a long, gentle vertical
   * curve up over each bridge (clearing its parapet lamps) and a softer rise
   * to see over the quay at a north-bank scene on the second row. No hops.
   */
  const river = (x0: number, x1: number, scenes: typeof hoods): void => {
    const tops = bridges.filter((bx) => bx >= x0 - BRIDGE_W && bx <= x1 + BRIDGE_W);
    const lifts: { x: number; h: number; w: number }[] = tops.map((bx) => ({ x: bx, h: BRIDGE_Y - BOAT_Y, w: BRIDGE_W }));
    const marks: { x: number; stop: Stop }[] = [];
    // Scenes, nudged along so none sits on a bridge or another scene.
    let last = -Infinity;
    for (const h of [...scenes].sort((a, b) => a.x - b.x)) {
      let x = Math.max(h.x - 14, last + 16);
      for (const bx of tops) if (Math.abs(x - bx) < 16) x = bx + 16;
      last = x;
      if (h.row === 1) lifts.push({ x, h: 9 - BOAT_Y, w: 34 });
      marks.push({ x, stop: { pos: v(x, 0, 0), look: v(lookX(h.x), h.row === 1 ? 9 : 6, h.z), scene: { kind: "hood", hood: h.i } } });
    }
    for (const bx of tops) if (bx >= x0 && bx <= x1) marks.push({ x: bx, stop: { pos: v(bx, 0, 0), look: v(lookX(bx + 40), 5, riverZ(bx + 40) - 30) } });
    for (let x = x0; x <= x1 + 0.1; x += RIVER_STEP)
      if (marks.every((m) => Math.abs(m.x - x) >= RIVER_STEP / 2)) marks.push({ x, stop: { pos: v(x, 0, 0), look: v(lookX(x + 40), 4, riverZ(x + 40) - 34) } });
    marks.sort((a, b) => a.x - b.x);
    for (const m of marks) {
      // The rises combine smoothly (a 4-norm: the larger wins, without a crease).
      let acc = 0;
      for (const l of lifts) acc += (l.h * bump((m.x - l.x) / l.w)) ** 4;
      m.stop.pos = v(m.x, BOAT_Y + acc ** 0.25, riverZ(m.x) + 6.5);
      push(m.stop);
    }
  };

  const north = hoods.filter((h) => h.bank === "north");
  const south = hoods.filter((h) => h.bank === "south").sort((a, b) => b.x - a.x);
  const z0 = riverZ(STREET_X);

  // 1. On the river at boat height, from the west end to the quay.
  river(-L + 24, STREET_X - 40, north.filter((h) => h.x - 14 < STREET_X - 26));
  // 2. The quay square at the foot of the vanishing street, then up it, climbing.
  push({ pos: v(STREET_X - 8, 4.2, z0 - 10), look: v(STREET_X, 5, z0 - 90), scene: { kind: "quay" } });
  // 3. Partway up the street, far enough back that the Crooked Hour's lit face and the light it
  //    throws down the street are in view, then on up to it and round it. The car stays below the
  //    backdrops' tops here, so they only ever show as a skyline against the sky.
  push({ pos: v(STREET_X - 1, 13, z0 - 40), look: v(STREET_X, 42, z0 - TOWER_BACK + 6), scene: { kind: "tower" } });
  push({ pos: v(STREET_X, 19, z0 - 60), look: v(STREET_X, 38, z0 - 140) });
  push({ pos: v(STREET_X + 2, 25, z0 - 73), look: v(STREET_X, 44, z0 - TOWER_BACK) });
  push({ pos: v(STREET_X + 10, 30, z0 - 80), look: v(STREET_X, 48, z0 - TOWER_BACK) });
  push({ pos: v(STREET_X + 32, 32, z0 - 78), look: v(STREET_X + 3, 44, z0 - TOWER_BACK) });
  // 4. Out over the roofs, visiting the north bank just east of the street from above, then down onto the water.
  // The ones close behind the street are seen from above; the car is back on the water for the rest.
  const rest = north.filter((h) => h.x - 14 >= STREET_X - 26).sort((a, b) => a.x - b.x);
  let x = STREET_X + 30;
  // Come down out of the tower's circuit south of any first-row landmark just
  // ahead, so the car never swings past a lit landmark top at its height.
  const ahead = rest.filter((h) => h.row === 0 && h.x < x + 70);
  push({ pos: v(x + 18, 31, Math.max(z0 - 58, ...ahead.map((h) => h.z + 20))), look: v(lookX(x + 58), 12, z0 - 110) });
  while (rest.length) {
    const h = rest[0];
    if (!h || (h.x >= STREET_X + 70 && h.x - 14 >= x + 50)) break;
    rest.shift();
    x = Math.max(x + 20, h.x);
    // A second-row hood is seen from the river side, over the first row's
    // roofs, so the car never weaves behind a tall first-row landmark at the
    // height of its lit top.
    push({ pos: v(x, 26, h.row === 0 ? h.z + 34 : Math.max(h.z + 34, riverZ(x) - 8)), look: v(lookX(h.x), 7, h.z), scene: { kind: "hood", hood: h.i } });
  }
  x = Math.max(x, STREET_X + 46) + 26;
  push({ pos: v(x, 20, riverZ(x) - 10), look: v(lookX(x + 40), 6, riverZ(x + 40) - 40) });
  push({ pos: v(x + 22, 10, riverZ(x + 22) + 3), look: v(lookX(x + 62), 5, riverZ(x + 62) - 36) });
  // 5. The river again, east to the far end.
  river(x + 46, L - 24, rest);
  // 6. Swing up and over to the south bank.
  push({ pos: v(L - 6, 6, riverZ(L - 6) + 10), look: v(L - 40, 5, riverZ(L) - 34) });
  push({ pos: v(L, 15, riverZ(L) + 30), look: v(L - 50, 5, riverZ(L) - 30) });
  push({ pos: v(L - 12, 26, riverZ(L) + 96), look: v(L - 60, 8, riverZ(L) - 10) });
  // 7. Home westward behind the south bank's roofs, a scene at each south neighbourhood and the overview,
  //    all on one line that follows the river: the car glides straight past and turns its head to each
  //    scene, rather than weaving in and out between them.
  const back = (x: number): Vec3 => v(x, SOUTH_Y, riverZ(x) + SOUTH_BACK);
  const marks: { x: number; stop: Stop }[] = [];
  let prevX = Infinity;
  for (const h of south) {
    const sx = Math.min(h.x + 8, prevX - 18);
    prevX = sx;
    marks.push({ x: sx, stop: { pos: back(sx), look: v(lookX(h.x), 6, h.z), scene: { kind: "hood", hood: h.i } } });
  }
  // The overview (frame 1), in the nearest gap to the street's axis.
  let ox = STREET_X;
  for (let k = 0; k < 40 && !marks.every((m) => Math.abs(m.x - ox) >= 18); k++) ox = STREET_X + (k % 2 ? 1 : -1) * Math.ceil((k + 1) / 2) * 6;
  marks.push({ x: ox, stop: { pos: back(ox), look: v(ox, 20, -60), scene: { kind: "overview" } } });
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

/** A closed track of evenly spaced samples, read as a uniform cubic B-spline: smooth through its second derivative. */
class Loop {
  readonly n: number;
  readonly a: Float64Array;
  constructor(a: Float64Array) {
    this.a = a;
    this.n = a.length;
  }
  #at(i: number): number {
    const n = this.n;
    return this.a[((i % n) + n) % n] ?? 0;
  }
  /** The value at u (in samples). */
  get(u: number): number {
    const i = Math.floor(u);
    const t = u - i;
    const s = 1 - t;
    const t2 = t * t;
    const t3 = t2 * t;
    return (s * s * s * this.#at(i - 1) + (3 * t3 - 6 * t2 + 4) * this.#at(i) + (-3 * t3 + 3 * t2 + 3 * t + 1) * this.#at(i + 1) + t3 * this.#at(i + 2)) / 6;
  }
  /** Its derivative per sample at u. */
  slope(u: number): number {
    const i = Math.floor(u);
    const t = u - i;
    const s = 1 - t;
    return (-s * s * this.#at(i - 1) + (3 * t * t - 4 * t) * this.#at(i) + (-3 * t * t + 2 * t + 1) * this.#at(i + 1) + t * t * this.#at(i + 2)) / 2;
  }
}

/** A Gaussian blur round a closed loop, sigma in samples, each sample weighted by `w` when given. */
function blur(a: Float64Array, sigma: number, w?: Float64Array): Float64Array {
  const n = a.length;
  const r = Math.min(Math.floor(n / 2) - 1, Math.ceil(sigma * 3));
  const g = new Float64Array(2 * r + 1);
  for (let k = -r; k <= r; k++) g[k + r] = Math.exp(-(k * k) / (2 * sigma * sigma));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let norm = 0;
    for (let k = -r; k <= r; k++) {
      const j = (((i + k) % n) + n) % n;
      const wk = (g[k + r] ?? 0) * (w ? (w[j] ?? 1) : 1);
      acc += wk * (a[j] ?? 0);
      norm += wk;
    }
    out[i] = acc / norm;
  }
  return out;
}

/** The largest value within `r` samples of each sample, round the loop. */
function spread(a: Float64Array, r: number): Float64Array {
  const n = a.length;
  const k = Math.min(Math.floor(n / 2) - 1, Math.ceil(r));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let d = -k; d <= k; d++) m = Math.max(m, a[(((i + d) % n) + n) % n] ?? 0);
    out[i] = m;
  }
  return out;
}

/** Eases a value past `knee` towards `limit` without ever reaching it: smooth, unlike a clamp. */
function soften(x: number, knee: number, limit: number): number {
  if (x <= knee) return x;
  return knee + (limit - knee) * Math.tanh((x - knee) / (limit - knee));
}

/**
 * The ride car: where it is on the track, how fast it goes there, and the
 * camera it carries. Advance it with step(); it loops forever.
 *
 * The track is resampled evenly by arc length and read as a cubic B-spline,
 * so position, velocity and acceleration are all continuous, and the car
 * moves by distance (its speed is exactly its speed, never faster where the
 * stops are far apart). Its speed follows a smooth profile (braking into each
 * scene, a crawl, pulling away) through a critically damped spring, so the
 * acceleration is continuous too; a change of holds fades in. The look has
 * its own, more heavily smoothed path, a little ahead of the car.
 */
export class Ride {
  readonly stops: Stop[];
  readonly scenes: Scene[];
  /** The loop's length, world units. */
  readonly length: number;
  readonly #n: number;
  readonly #px: Loop;
  readonly #py: Loop;
  readonly #pz: Loop;
  readonly #dx: Loop;
  readonly #dy: Loop;
  readonly #dz: Loop;
  readonly #dist: Loop;
  readonly #fov: Loop;
  readonly #curve: Loop;
  readonly #kappa: Float64Array;
  /** Each stop's place on the track, in samples. */
  readonly #stopU: Float64Array;
  readonly #vmax: number;
  readonly #halfX: number;
  #activity: number[] = [];
  #call: number | null = null;
  /** The speed profile (target speed at each sample): the one fading out, the one fading in, and how far in. */
  #from: Float64Array;
  #to: Float64Array;
  #blend = 1;
  /** Where the car is (samples), its speed and acceleration. */
  #u = 0;
  #v = 0;
  #a = 0;
  readonly #frame: RideFrame = { pose: { tx: 0, ty: 0, tz: 0, distance: 1, polar: 1, yaw: 0 }, pos: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 0 }, roll: 0, fov: 50 };

  constructor(layout: CityLayout, activity: readonly number[] = []) {
    this.stops = rideStops(layout);
    this.#halfX = layout.plan.halfLength * CAMERA_LIMITS.target.perHalfLength - 1;
    this.scenes = this.stops.flatMap((s, i) => (s.scene ? [{ ...s.scene, stop: i }] : []));
    const vec = (p: Vec3): Vector3 => new Vector3(p.x, p.y, p.z);
    const posCurve = new CatmullRomCurve3(this.stops.map((s) => vec(s.pos)), true, "centripetal");
    const lookCurve = new CatmullRomCurve3(this.stops.map((s) => vec(s.look)), true, "centripetal");
    // Arc length along the stops' curve, densely, to resample it evenly.
    const m = Math.max(400, Math.ceil(posCurve.getLength() * 8));
    const cum = new Float64Array(m + 1);
    const p = new Vector3();
    const prev = new Vector3();
    posCurve.getPoint(0, prev);
    for (let i = 1; i <= m; i++) {
      posCurve.getPoint(i / m, p);
      cum[i] = (cum[i - 1] ?? 0) + p.distanceTo(prev);
      prev.copy(p);
    }
    const total = cum[m] ?? 1;
    const n = (this.#n = Math.max(200, Math.round(total / H)));
    const tAt = (s: number): number => {
      let lo = 0;
      let hi = m;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if ((cum[mid] ?? 0) <= s) lo = mid;
        else hi = mid;
      }
      const a = cum[lo] ?? 0;
      const b = cum[hi] ?? a;
      return (lo + (b > a ? (s - a) / (b - a) : 0)) / m;
    };
    this.#stopU = new Float64Array(this.stops.length);
    for (let k = 0; k < this.stops.length; k++) {
      const s = cum[Math.round((k / this.stops.length) * m)] ?? 0;
      this.#stopU[k] = (s / total) * n;
    }
    const raw = { px: new Float64Array(n), py: new Float64Array(n), pz: new Float64Array(n), dx: new Float64Array(n), dy: new Float64Array(n), dz: new Float64Array(n), dist: new Float64Array(n) };
    const l = new Vector3();
    for (let j = 0; j < n; j++) {
      const t = tAt((j / n) * total);
      posCurve.getPoint(t, p);
      lookCurve.getPoint(t, l);
      raw.px[j] = p.x;
      raw.py[j] = p.y;
      raw.pz[j] = p.z;
      // Where it looks, as a direction kept inside the pitch the camera allows.
      const hx = l.x - p.x;
      const hz = l.z - p.z;
      const hd = Math.max(1e-3, Math.hypot(hx, hz));
      const pitch = clamp(Math.atan2(l.y - p.y, hd), -DOWN, UP);
      raw.dx[j] = (Math.cos(pitch) * hx) / hd;
      raw.dy[j] = Math.sin(pitch);
      raw.dz[j] = (Math.cos(pitch) * hz) / hd;
      raw.dist[j] = Math.max(12, Math.hypot(hd, l.y - p.y));
    }
    // At a scene the look holds on its landmark: those samples weigh more in the look's smoothing.
    const weight = new Float64Array(n).fill(1);
    for (const sc of this.scenes) {
      const at = this.#stopU[sc.stop] ?? 0;
      const r = (CRAWL / 2 + 4) / H;
      for (let k = -Math.ceil(r); k <= r; k++) weight[(((Math.round(at) + k) % n) + n) % n] = 1 + 16 * bump(k / r);
    }
    const sp = SMOOTH.path / H;
    this.#px = new Loop(blur(raw.px, sp));
    this.#py = new Loop(blur(raw.py, sp));
    this.#pz = new Loop(blur(raw.pz, sp));
    const sl = SMOOTH.look / H;
    this.#dx = new Loop(blur(raw.dx, sl, weight));
    this.#dy = new Loop(blur(raw.dy, sl, weight));
    this.#dz = new Loop(blur(raw.dz, sl, weight));
    this.#dist = new Loop(blur(raw.dist, sl, weight));
    // The track's real length, along the smoothed path.
    let len = 0;
    for (let j = 0; j < n; j++) len += Math.hypot(this.#px.slope(j + 0.5), this.#py.slope(j + 0.5), this.#pz.slope(j + 0.5));
    this.length = len;
    // The lens, from the height: wide low down, narrower up high.
    const fov = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const k = clamp((this.#py.get(j) - 4) / 30, 0, 1);
      fov[j] = 52 - 16 * k * k * (3 - 2 * k);
    }
    this.#fov = new Loop(blur(fov, SMOOTH.lens / H));
    // Signed turn rate on the ground (radians per world unit), for the bank.
    const curve = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const x1 = this.#px.slope(j);
      const z1 = this.#pz.slope(j);
      const h0 = Math.atan2(this.#px.slope(j - 1), this.#pz.slope(j - 1));
      const h1 = Math.atan2(this.#px.slope(j + 1), this.#pz.slope(j + 1));
      const turn = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
      curve[j] = turn / Math.max(1e-3, 2 * Math.hypot(x1, z1));
    }
    this.#curve = new Loop(blur(curve, SMOOTH.bank / H));
    // How tightly the track bends (1/radius), for the speed through turns and over crests.
    const kappa = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const v1 = [this.#px.slope(j), this.#py.slope(j), this.#pz.slope(j)] as const;
      const a = [this.#px.slope(j + 0.5) - this.#px.slope(j - 0.5), this.#py.slope(j + 0.5) - this.#py.slope(j - 0.5), this.#pz.slope(j + 0.5) - this.#pz.slope(j - 0.5)] as const;
      const cx = v1[1] * a[2] - v1[2] * a[1];
      const cy = v1[2] * a[0] - v1[0] * a[2];
      const cz = v1[0] * a[1] - v1[1] * a[0];
      kappa[j] = Math.hypot(cx, cy, cz) / Math.max(1e-9, Math.hypot(...v1) ** 3);
    }
    // The tightest bend near each sample, then smoothed: a blur alone halves a
    // sharp corner's curvature and lets the car take it too fast.
    this.#kappa = blur(spread(kappa, 4 / H), 3 / H);
    // A bigger city rides a little faster, so a loop stays a few minutes.
    this.#vmax = RIDE_SPEED * clamp(this.length / 1400, 1, 2);
    this.#activity = [...activity];
    this.#to = this.#profile();
    this.#from = this.#to;
    this.#v = this.#target(0);
  }

  /** World units per sample at u (very nearly H everywhere). */
  #stride(u: number): number {
    return Math.max(1e-6, Math.hypot(this.#px.slope(u), this.#py.slope(u), this.#pz.slope(u)));
  }

  #wrap(u: number): number {
    const n = this.#n;
    return ((u % n) + n) % n;
  }

  #sceneHold(sc: Scene): number {
    if (sc.kind !== "hood") return HOLD[sc.kind];
    const a = clamp(this.#activity[sc.hood ?? -1] ?? 0, 0, 1);
    return a > 0 ? HOLD.busyMin + (HOLD.busyMax - HOLD.busyMin) * a : HOLD.quiet;
  }

  /**
   * The speed profile: full speed, braking evenly into each scene, a crawl
   * over it for its hold, and pulling away evenly. Its corners (where the
   * braking starts and ends) are rounded off by the spring that follows it.
   */
  #profile(): Float64Array {
    const n = this.#n;
    const vmax = this.#vmax;
    const hs = this.length / n;
    const out = new Float64Array(n).fill(vmax);
    const call = this.#call;
    const ahead = (u: number): number => this.#wrap(u - this.#u) * hs;
    const toCall = call !== null ? ahead(this.#stopU[call] ?? 0) : 0;
    const reach = Math.ceil((vmax * vmax) / (2 * ACCEL) / hs + CRAWL / hs);
    for (const sc of this.scenes) {
      const at = this.#stopU[sc.stop] ?? 0;
      // On the way to a call, the scenes in between are passed without a hold.
      if (call !== null && sc.stop !== call && ahead(at) < toCall) continue;
      const hold = sc.stop === call ? HOLD.call : this.#sceneHold(sc);
      // A crawl over a short stretch takes about `hold` seconds.
      const floor = clamp(CRAWL / hold, 0.6, vmax);
      const c = Math.round(at);
      for (let k = -reach; k <= reach; k++) {
        const d = Math.abs(c + k - at) * hs;
        const sp = Math.sqrt(floor * floor + 2 * ACCEL * Math.max(0, d - CRAWL / 2));
        const i = (((c + k) % n) + n) % n;
        if (sp < (out[i] ?? vmax)) out[i] = sp;
      }
    }
    if (call !== null) {
      // Hurry, gently, towards the call: up to 1.6 times faster between here and its braking.
      for (let i = 0; i < n; i++) {
        const a = ahead(i);
        if (a >= toCall) continue;
        const up = smoother(a / 45) * smoother((toCall - RAMP - CRAWL - a) / 45);
        out[i] = (out[i] ?? vmax) * (1 + 0.6 * up);
      }
    }
    // Slower through tight turns and over crests, so the pull on the car stays gentle.
    for (let i = 0; i < n; i++) out[i] = Math.min(out[i] ?? vmax, Math.sqrt(LATERAL / Math.max(1e-6, this.#kappa[i] ?? 0)));
    return out;
  }

  /** The target speed at u, mid-fade if a change of holds is coming in. */
  #target(u: number): number {
    const i = Math.floor(this.#wrap(u));
    const t = this.#wrap(u) - i;
    const j = (i + 1) % this.#n;
    const lerp = (a: Float64Array): number => (a[i] ?? 0) + ((a[j] ?? 0) - (a[i] ?? 0)) * t;
    const to = lerp(this.#to);
    if (this.#blend >= 1) return to;
    const from = lerp(this.#from);
    return from + (to - from) * smoother(this.#blend);
  }

  /** Swaps in a new profile, fading from what the car is following now. */
  #reprofile(): void {
    if (this.#blend < 1) {
      const w = smoother(this.#blend);
      const baked = new Float64Array(this.#n);
      for (let i = 0; i < this.#n; i++) baked[i] = (this.#from[i] ?? 0) + ((this.#to[i] ?? 0) - (this.#from[i] ?? 0)) * w;
      this.#from = baked;
    } else this.#from = this.#to;
    this.#to = this.#profile();
    this.#blend = 0;
  }

  /** Seconds for one loop at the current holds. */
  get duration(): number {
    let t = 0;
    const hs = this.length / this.#n;
    for (let i = 0; i < this.#n; i++) t += hs / Math.max(0.05, this.#to[i] ?? RIDE_SPEED);
    return t;
  }

  /** Where the car is along the loop, 0..1. */
  get progress(): number {
    return this.#u / this.#n;
  }

  set progress(u: number) {
    this.#place((((u % 1) + 1) % 1) * this.#n);
  }

  /** Where a stop is along the loop, 0..1. */
  stopProgress(stop: number): number {
    return (this.#stopU[stop] ?? 0) / this.#n;
  }

  /** Puts the car at u, moving at the profile's speed there. */
  #place(u: number): void {
    this.#u = this.#wrap(u);
    this.#v = this.#target(this.#u);
    this.#a = 0;
  }

  /** The neighbourhood activity (0..1 each, working agents): busier scenes hold longer. */
  setActivity(a: readonly number[]): void {
    if (a.length === this.#activity.length && a.every((x, i) => Math.abs(x - (this.#activity[i] ?? 0)) < 0.05)) return;
    this.#activity = [...a];
    this.#reprofile();
  }

  /** Makes a neighbourhood the next scene (an agent there has started waiting on the owner). */
  call(hood: number): void {
    const sc = this.scenes.find((s) => s.kind === "hood" && s.hood === hood);
    if (!sc || this.#call !== null) return;
    // Already there (or just past, or too close to brake gently): this scene is the call.
    const hs = this.length / this.#n;
    const toward = this.#wrap((this.#stopU[sc.stop] ?? 0) - this.#u) * hs;
    if (toward < RAMP * 1.2 || toward > this.length - RAMP) return;
    this.#call = sc.stop;
    this.#reprofile();
  }

  /** The neighbourhood the car is hurrying to, if any. */
  get calling(): number | null {
    return this.#call === null ? null : (this.stops[this.#call]?.scene?.hood ?? null);
  }

  /**
   * Moves the car on by dt seconds. The speed is a critically damped spring
   * towards the profile a little ahead (so it brakes on time), integrated in
   * fixed substeps: the same motion at any frame rate.
   */
  step(dt: number): void {
    const before = this.#u;
    const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
    const h = dt / steps;
    const w = SPEED_RATE;
    for (let k = 0; k < steps; k++) {
      if (this.#blend < 1) this.#blend = Math.min(1, this.#blend + h / BLEND_S);
      const stride = this.#stride(this.#u);
      const goal = this.#target(this.#u + (this.#v * (2 / w)) / stride);
      // Semi-implicit Euler on v'' = w²(goal − v) − 2w·v'.
      this.#a += (w * w * (goal - this.#v) - 2 * w * this.#a) * h;
      this.#v = Math.max(0.2, this.#v + this.#a * h);
      this.#u = this.#wrap(this.#u + (this.#v * h) / stride);
    }
    if (this.#call !== null) {
      // The call is answered once the car has crawled through its scene.
      const at = this.#stopU[this.#call] ?? 0;
      const out = (CRAWL / 2 + RAMP * 0.5) * (this.#n / this.length);
      const passed = (x: number): number => this.#wrap(x - at);
      if (passed(before) < out && passed(this.#u) >= out && passed(this.#u) < this.#n / 2) {
        this.#call = null;
        this.#reprofile();
      }
    }
  }

  /** Puts the car at the point of the track nearest p. */
  nearest(p: Vec3): void {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.#n; i++) {
      const d = (this.#px.get(i) - p.x) ** 2 + (this.#py.get(i) - p.y) ** 2 + (this.#pz.get(i) - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    this.#place(best);
  }

  /** Puts the car at a scene (the still tour). */
  toScene(k: number): void {
    const sc = this.scenes[((k % this.scenes.length) + this.scenes.length) % this.scenes.length];
    if (sc) this.#place(this.#stopU[sc.stop] ?? 0);
  }

  /** The scene nearest ahead of the car. */
  nextScene(): number {
    let best = 0;
    let bestA = Infinity;
    this.scenes.forEach((sc, k) => {
      const a = this.#wrap((this.#stopU[sc.stop] ?? 0) - this.#u);
      if (a < bestA) {
        bestA = a;
        best = k;
      }
    });
    return best;
  }

  /** Whether the car is braking into, crawling through or pulling away from a scene. */
  get inScene(): boolean {
    return this.#v < this.#vmax * 0.8;
  }

  /** The camera at the car's position now, or at progress u (a fresh object). */
  frame(u?: number): RideFrame {
    const f = this.sample(u === undefined ? this.#u : (((u % 1) + 1) % 1) * this.#n);
    return { pose: { ...f.pose }, pos: { ...f.pos }, look: { ...f.look }, roll: f.roll, fov: f.fov };
  }

  /**
   * The camera at u (samples; the car's position when left out), written
   * into one object that is reused, so the frame loop allocates nothing.
   */
  sample(u: number = this.#u): RideFrame {
    const out = this.#frame;
    const pos = out.pos;
    pos.x = this.#px.get(u);
    pos.y = this.#py.get(u);
    pos.z = this.#pz.get(u);
    // The look leads: it is where the car will be looking a moment from now.
    const speed = u === this.#u ? this.#v : this.#target(u);
    const ul = u + (speed * LOOK_LEAD_S) / this.#stride(u);
    let dx = this.#dx.get(ul);
    let dy = this.#dy.get(ul);
    let dz = this.#dz.get(ul);
    const hd = Math.max(1e-6, Math.hypot(dx, dz));
    // Averaging directions can steepen them a little: ease the pitch back inside the limits.
    let pitch = Math.atan2(dy, hd);
    pitch = pitch >= 0 ? soften(pitch, UP - 0.06, UP) : -soften(-pitch, DOWN - 0.06, DOWN);
    dx = (Math.cos(pitch) * dx) / hd;
    dz = (Math.cos(pitch) * dz) / hd;
    dy = Math.sin(pitch);
    // How far ahead the look point sits only matters to the orbit the visitor inherits: keep it over the set.
    let dist = this.#dist.get(ul);
    if (dy < -1e-6) dist = Math.min(dist, (pos.y - 0.5) / -dy);
    if (dx > 1e-6) dist = Math.min(dist, (this.#halfX - pos.x) / dx);
    if (dx < -1e-6) dist = Math.min(dist, (-this.#halfX - pos.x) / dx);
    if (dz < -1e-6) dist = Math.min(dist, (TARGET_NORTH - pos.z) / dz);
    dist = Math.max(CAMERA_LIMITS.zoom.min, dist);
    out.look.x = pos.x + dx * dist;
    out.look.y = pos.y + dy * dist;
    out.look.z = pos.z + dz * dist;
    const pose = out.pose;
    pose.tx = out.look.x;
    pose.ty = out.look.y;
    pose.tz = out.look.z;
    pose.distance = dist;
    pose.polar = Math.acos(clamp(-dy, -1, 1));
    pose.yaw = Math.atan2(-dx, -dz);
    // Bank into the turn: the lateral acceleration, eased so it never passes ±0.05.
    const lat = this.#curve.get(u) * speed * speed * 0.02;
    out.roll = 0.05 * Math.tanh(lat / 0.05);
    out.fov = this.#fov.get(u);
    return out;
  }

  /** The car's speed now, world units a second. */
  get speed(): number {
    return this.#v;
  }
}
