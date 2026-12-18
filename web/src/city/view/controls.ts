// The camera's control math, kept free of the DOM so it can be tested: a
// pose (an orbit round a point on the ground), the limits that keep the
// camera inside the stage set, soft resistance near those limits, damping,
// and the idle clock that hands the camera back to the attract ride.
//
// The city is a stage set: built in front, painted behind, with nothing past
// its edges. Every limit here comes from CAMERA_LIMITS, so the set's builder
// can tune them to the edge design in one place.

/** Azimuth (three.js Spherical theta) that looks straight at the moon, from the moon's direction. */
export function moonTheta(moonDir: { x: number; z: number }): number {
  return Math.atan2(-moonDir.x, -moonDir.z);
}

/**
 * Where the camera may go. Lengths are world units; `L` is the city's half
 * length along the river (CityPlan.halfLength), so the limits grow with it.
 * Tune these to the edges of the set: the defaults are conservative, so no
 * view shows the end of the ground, the unbuilt back or the void.
 */
export const CAMERA_LIMITS = {
  /** The camera's horizontal distance from the city centre: at most L × perHalfLength + add. */
  maxFromCentre: { perHalfLength: 1.75, add: 10 },
  /** The camera never goes further north (towards the moon and the backdrops) than this z. */
  northmost: -100,
  /**
   * The camera's height above the ground. The top is the attract ride's
   * highest point (its orbit: 1.7·L out at a polar of 1.36, so about
   * 0.36·L): any higher and the painted backdrops show from above.
   */
  height: { min: 2.2, maxPerHalfLength: 0.36, add: 4 },
  /**
   * Polar angle from straight down, radians (π/2 is level). `min` is the
   * steepest look down allowed anywhere (1.0: about 33° below level).
   * The preferred pitch eases from `near` close in to `far` far out, and
   * the visitor may tilt `below` steeper or `above` more level than it.
   * The attract ride may look up (`rideMax`, about 17° above level): it
   * stays low and looks up at the clock and the landmarks, never down on the set.
   */
  tilt: { min: 1.0, max: 1.47, rideMax: 1.87, near: 1.36, far: 1.12, nearAt: 20, farAt: 400, below: 0.2, above: 0.3 },
  /** Yaw either side of looking straight at the moon, radians: the back of the set is never in view. */
  yaw: 1.35,
  /** The distance from the camera to the point it orbits: the most is the attract ride's (1.7·L). */
  zoom: { min: 10, maxPerHalfLength: 1.7 },
  /** Where the orbit point may be: x within ±L × perHalfLength, z in [north, south], y in [0, maxY]. */
  target: { perHalfLength: 1, north: -150, south: 90, maxY: 12 },
  /** How much of each range resists before the hard stop: a fraction of angle and zoom ranges, world units for positions. */
  soft: { fraction: 0.12, units: 30 },
} as const;

type Widen<T> = T extends number ? number : { readonly [K in keyof T]: Widen<T[K]> };
/** The shape of CAMERA_LIMITS, for a tuned copy. */
export type CameraLimitsConfig = Widen<typeof CAMERA_LIMITS>;

/** The limits worked out for one city. */
export interface Limits {
  /** Yaw centre (looking at the moon). */
  yaw0: number;
  yawSpan: number;
  tiltMin: number;
  tiltMax: number;
  tilt: CameraLimitsConfig["tilt"];
  zoomMin: number;
  zoomMax: number;
  heightMin: number;
  heightMax: number;
  radius: number;
  northmost: number;
  targetX: number;
  targetNorth: number;
  targetSouth: number;
  targetMaxY: number;
  softFraction: number;
  softUnits: number;
}

export function limitsFor(halfLength: number, yaw0: number, c: CameraLimitsConfig = CAMERA_LIMITS): Limits {
  const L = halfLength;
  return {
    yaw0,
    yawSpan: c.yaw,
    tiltMin: c.tilt.min,
    tiltMax: c.tilt.max,
    tilt: c.tilt,
    zoomMin: c.zoom.min,
    zoomMax: L * c.zoom.maxPerHalfLength,
    heightMin: c.height.min,
    heightMax: L * c.height.maxPerHalfLength + c.height.add,
    radius: L * c.maxFromCentre.perHalfLength + c.maxFromCentre.add,
    northmost: c.northmost,
    targetX: L * c.target.perHalfLength,
    targetNorth: c.target.north,
    targetSouth: c.target.south,
    targetMaxY: c.target.maxY,
    softFraction: c.soft.fraction,
    softUnits: c.soft.units,
  };
}

/** An orbit: the point looked at, the distance to it, and the angles (three.js Spherical's phi and theta). */
export interface Pose {
  tx: number;
  ty: number;
  tz: number;
  distance: number;
  /** Polar angle from straight down (0) to level (π/2). */
  polar: number;
  /** Azimuth round the y axis. */
  yaw: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The preferred pitch at a distance: steeper far out, lower close in (polar angle from straight down). */
export function polarFor(distance: number, tilt: CameraLimitsConfig["tilt"] = CAMERA_LIMITS.tilt): number {
  const t = clamp((distance - tilt.nearAt) / (tilt.farAt - tilt.nearAt), 0, 1);
  const s = t * t * (3 - 2 * t);
  return tilt.near + (tilt.far - tilt.near) * s;
}

/** The tilt allowed at a distance: a band round the preferred pitch, inside the limits. */
export function tiltBand(distance: number, lim: Limits): [number, number] {
  const want = polarFor(distance, lim.tilt);
  const lo = Math.max(lim.tiltMin, want - lim.tilt.below);
  return [Math.min(lo, lim.tiltMax), Math.max(lo, Math.min(lim.tiltMax, want + lim.tilt.above))];
}

export function cameraOf(p: Pose): Vec3 {
  const s = Math.sin(p.polar) * p.distance;
  return { x: p.tx + s * Math.sin(p.yaw), y: p.ty + Math.cos(p.polar) * p.distance, z: p.tz + s * Math.cos(p.yaw) };
}

/** The ground directions for this yaw: forward (from the camera towards the target) and right, on screen. */
export function groundAxes(yaw: number): { fx: number; fz: number; rx: number; rz: number } {
  return { fx: -Math.sin(yaw), fz: -Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw) };
}

/**
 * Soft resistance: a change pushing `value` towards a limit is scaled down
 * as the value nears it, over the last `soft` of the range, so it slows and
 * stops at the limit instead of hitting a wall. A change away from the
 * limit is never resisted. The result is always inside [lo, hi].
 */
export function resist(value: number, delta: number, lo: number, hi: number, soft: number): number {
  if (soft <= 0) return clamp(value + delta, lo, hi);
  let d = delta;
  if (d > 0) d *= clamp((hi - value) / soft, 0, 1);
  else if (d < 0) d *= clamp((value - lo) / soft, 0, 1);
  return clamp(value + d, lo, hi);
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** How far the camera's ground position is inside the set's edge (negative: outside), and the outward normal. */
function room(cx: number, cz: number, lim: Limits): { inside: number; nx: number; nz: number } {
  const r = Math.hypot(cx, cz);
  const radial = lim.radius - r;
  const back = cz - lim.northmost;
  if (back < radial) return { inside: back, nx: 0, nz: -1 };
  return r > 1e-6 ? { inside: radial, nx: cx / r, nz: cz / r } : { inside: radial, nx: 0, nz: 1 };
}

/** The largest orbit distance, along this pose's view, that keeps the camera in the set. */
export function maxDistanceFor(p: Pose, lim: Limits): number {
  let hi = lim.zoomMax;
  const s = Math.sin(p.polar);
  const dx = s * Math.sin(p.yaw);
  const dz = s * Math.cos(p.yaw);
  const dy = Math.cos(p.polar);
  if (dy > 1e-6) hi = Math.min(hi, (lim.heightMax - p.ty) / dy);
  if (dz < -1e-6) hi = Math.min(hi, (lim.northmost - p.tz) / dz);
  // |t + d·dir|² = R² on the ground: the positive root.
  const a = dx * dx + dz * dz;
  if (a > 1e-9) {
    const b = 2 * (p.tx * dx + p.tz * dz);
    const c = p.tx * p.tx + p.tz * p.tz - lim.radius * lim.radius;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) hi = Math.min(hi, (-b + Math.sqrt(disc)) / (2 * a));
  }
  return Math.max(lim.zoomMin, hi);
}

/** Moves the target across the ground by (dx, dz), resisting near the edges of the set. */
export function pan(p: Pose, dx: number, dz: number, lim: Limits): Pose {
  const cam = cameraOf(p);
  const rm = room(cam.x, cam.z, lim);
  // Resist only the outward part of the move.
  const out = dx * rm.nx + dz * rm.nz;
  if (out > 0) {
    const k = 1 - clamp(rm.inside / lim.softUnits, 0, 1);
    dx -= rm.nx * out * k;
    dz -= rm.nz * out * k;
  }
  const q = { ...p };
  q.tx = resist(p.tx, dx, -lim.targetX, lim.targetX, lim.softUnits);
  q.tz = resist(p.tz, dz, lim.targetNorth, lim.targetSouth, lim.softUnits);
  return contain(q, lim);
}

/**
 * Zooms by `factor` (above 1 is out), towards a ground point when given:
 * the point under the cursor stays put as near as the limits allow.
 */
export function zoom(p: Pose, factor: number, lim: Limits, toward?: { x: number; z: number }): Pose {
  const hi = maxDistanceFor(p, lim);
  const soft = (hi - lim.zoomMin) * lim.softFraction;
  const want = p.distance * factor;
  const distance = resist(p.distance, want - p.distance, lim.zoomMin, Math.max(lim.zoomMin, hi), soft);
  let q: Pose = { ...p, distance };
  if (toward && p.distance > 0) {
    const k = 1 - distance / p.distance;
    q = pan(q, (toward.x - p.tx) * k, (toward.z - p.tz) * k, lim);
  }
  return contain(q, lim);
}

/** Orbits round the target: yaw left/right, tilt towards level (positive) or straight down. */
export function rotate(p: Pose, dYaw: number, dPolar: number, lim: Limits): Pose {
  const yawRel = wrapAngle(p.yaw - lim.yaw0);
  const span = 2 * lim.yawSpan;
  const yaw = lim.yaw0 + resist(yawRel, dYaw, -lim.yawSpan, lim.yawSpan, span * lim.softFraction);
  const [lo, hi] = tiltBand(p.distance, lim);
  const polar = resist(clamp(p.polar, lo, hi), dPolar, lo, hi, (hi - lo) * lim.softFraction);
  return contain({ ...p, yaw, polar }, lim);
}

/**
 * The hard limits, for anything that did not come through pan, zoom or
 * rotate (a fly-to, the attract ride, a resize): keeps the target over the
 * city and the camera inside the set, above the ground and below the flies.
 * `free` is for the attract ride: it skips the tilt band and lets the
 * target sit anywhere over the set at any height up to the camera's, since
 * the ride aims where it likes; the camera itself is held all the same.
 */
export function contain(p: Pose, lim: Limits, free = false): Pose {
  const q = { ...p };
  q.tx = clamp(q.tx, -lim.targetX, lim.targetX);
  if (free) {
    q.tz = clamp(q.tz, lim.targetNorth, lim.radius);
    q.ty = clamp(q.ty, 0, lim.heightMax);
  } else {
    q.tz = clamp(q.tz, lim.targetNorth, lim.targetSouth);
    q.ty = clamp(q.ty, 0, lim.targetMaxY);
  }
  q.yaw = lim.yaw0 + clamp(wrapAngle(q.yaw - lim.yaw0), -lim.yawSpan, lim.yawSpan);
  q.distance = clamp(q.distance, lim.zoomMin, lim.zoomMax);
  if (free) q.polar = clamp(q.polar, lim.tiltMin, lim.tilt.rideMax);
  else {
    const [lo, hi] = tiltBand(q.distance, lim);
    q.polar = clamp(q.polar, lo, hi);
  }
  // Not past the flies: come closer. Not under the ground: tilt down rather than sink.
  q.distance = Math.min(q.distance, maxDistanceFor(q, lim));
  if (q.ty + Math.cos(q.polar) * q.distance < lim.heightMin) q.polar = Math.acos(clamp((lim.heightMin - q.ty) / q.distance, 0, 1));
  // Outside the set's edge: slide the whole orbit back in, which keeps its
  // height and angles. (A corner can take a few slides: the circle and the back line.)
  for (let i = 0; i < 8; i++) {
    const cam = cameraOf(q);
    const rm = room(cam.x, cam.z, lim);
    if (rm.inside >= -1e-9) break;
    q.tx += rm.nx * (rm.inside - 1e-9);
    q.tz += rm.nz * (rm.inside - 1e-9);
  }
  return q;
}

/** Exponential damping: covers 1 − e^(−λ·dt) of the way to the goal each step, the same at any frame rate. */
export function damp(current: number, goal: number, lambda: number, dt: number): number {
  return goal + (current - goal) * Math.exp(-lambda * dt);
}

export function dampPose(cur: Pose, goal: Pose, lambda: number, dt: number): Pose {
  // Yaw takes the short way round.
  const yaw = cur.yaw + wrapAngle(goal.yaw - cur.yaw);
  return {
    tx: damp(cur.tx, goal.tx, lambda, dt),
    ty: damp(cur.ty, goal.ty, lambda, dt),
    tz: damp(cur.tz, goal.tz, lambda, dt),
    distance: damp(cur.distance, goal.distance, lambda, dt),
    polar: damp(cur.polar, goal.polar, lambda, dt),
    yaw: damp(cur.yaw, yaw, lambda, dt),
  };
}

/** How far apart two poses are, roughly in world units (angles weighted by distance). */
export function poseGap(a: Pose, b: Pose): number {
  const r = Math.max(a.distance, b.distance);
  return (
    Math.hypot(a.tx - b.tx, a.ty - b.ty, a.tz - b.tz) +
    Math.abs(a.distance - b.distance) +
    r * (Math.abs(a.polar - b.polar) + Math.abs(wrapAngle(a.yaw - b.yaw)))
  );
}

/** No input for this long and the camera goes back on the attract ride. */
export const ATTRACT_AFTER_MS = 30_000;
/** How long the glide back onto the ride takes to reach full tracking. */
export const HANDBACK_MS = 6_000;

/**
 * Who has the camera: the visitor (`user`), or the attract ride. Any input
 * takes it at once; after `afterMs` without input (and only when motion is
 * allowed) the ride takes it back, gently: `grip` rises from a slow glide to
 * full tracking over `HANDBACK_MS`.
 */
export class IdleClock {
  readonly afterMs: number;
  #last: number;
  #attractSince: number | null = null;

  constructor(now: number, afterMs = ATTRACT_AFTER_MS) {
    this.#last = now;
    this.afterMs = afterMs;
  }

  /** Someone touched the controls. */
  input(now: number): void {
    this.#last = now;
    this.#attractSince = null;
  }

  /** Back on the ride now (Home, Escape). */
  tour(now: number): void {
    this.#attractSince = now;
  }

  /** Milliseconds since the last input. */
  idleMs(now: number): number {
    return now - this.#last;
  }

  /** Advances the clock; returns whether the ride has the camera. */
  tick(now: number, allowed: boolean): boolean {
    if (!allowed) {
      this.#attractSince = null;
      return false;
    }
    if (this.#attractSince === null && now - this.#last >= this.afterMs) this.#attractSince = now;
    return this.#attractSince !== null;
  }

  get attracting(): boolean {
    return this.#attractSince !== null;
  }

  /** Damping rate towards the ride: slow at the hand-back, rising to full tracking. */
  grip(now: number): number {
    if (this.#attractSince === null) return 0;
    const t = clamp((now - this.#attractSince) / HANDBACK_MS, 0, 1);
    const s = t * t * (3 - 2 * t);
    return 0.15 + (1.6 - 0.15) * s;
  }
}

/** Held keys turned into motion per second: pan (screen axes), yaw, zoom. */
export interface KeyMotion {
  forward: number;
  right: number;
  yaw: number;
  zoom: number;
}

const PAN_KEYS: Record<string, [number, number]> = {
  KeyW: [1, 0],
  ArrowUp: [1, 0],
  KeyS: [-1, 0],
  ArrowDown: [-1, 0],
  KeyA: [0, -1],
  ArrowLeft: [0, -1],
  KeyD: [0, 1],
  ArrowRight: [0, 1],
};

/** The camera keys, by KeyboardEvent.code (layout-independent). */
export const CAMERA_KEYS: ReadonlySet<string> = new Set([
  ...Object.keys(PAN_KEYS),
  "KeyQ",
  "KeyE",
  "KeyR",
  "KeyF",
  "Equal",
  "Minus",
  "NumpadAdd",
  "NumpadSubtract",
]);

export function keyMotion(held: ReadonlySet<string>): KeyMotion {
  const m: KeyMotion = { forward: 0, right: 0, yaw: 0, zoom: 0 };
  for (const k of held) {
    const p = PAN_KEYS[k];
    if (p) {
      m.forward += p[0];
      m.right += p[1];
    }
  }
  m.forward = clamp(m.forward, -1, 1);
  m.right = clamp(m.right, -1, 1);
  if (held.has("KeyQ")) m.yaw -= 1;
  if (held.has("KeyE")) m.yaw += 1;
  if (held.has("KeyR") || held.has("Equal") || held.has("NumpadAdd")) m.zoom -= 1;
  if (held.has("KeyF") || held.has("Minus") || held.has("NumpadSubtract")) m.zoom += 1;
  return m;
}

/** Key speeds: pan in distances per second, yaw in radians per second, zoom in e-folds per second. */
export const KEY_SPEED = { pan: 0.8, yaw: 1.1, zoom: 1.3, fast: 3 } as const;

/** One step of held-key motion applied to a pose. */
export function stepKeys(p: Pose, m: KeyMotion, fast: boolean, dt: number, lim: Limits): Pose {
  const k = fast ? KEY_SPEED.fast : 1;
  let q = p;
  if (m.forward || m.right) {
    const a = groundAxes(q.yaw);
    const len = Math.hypot(m.forward, m.right);
    const v = (KEY_SPEED.pan * k * q.distance * dt) / len;
    q = pan(q, (a.fx * m.forward + a.rx * m.right) * v, (a.fz * m.forward + a.rz * m.right) * v, lim);
  }
  if (m.yaw) q = rotate(q, m.yaw * KEY_SPEED.yaw * k * dt, 0, lim);
  if (m.zoom) q = zoom(q, Math.exp(m.zoom * KEY_SPEED.zoom * k * dt), lim);
  return q;
}
