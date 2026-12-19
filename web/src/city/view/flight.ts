// A flight across the city to a neighbourhood (the jump menu, a deep link):
// where the camera should end up to frame a landmark, and the eased move
// there. Kept free of three.js and the DOM so it can be tested.
//
// The move is the dark ride's: a smootherstep blend, a function of time,
// so it starts and stops with no jolt at any frame rate (see ride.ts). It
// lifts a little on a long hop so the city passes underneath, and every
// pose on the way is held inside the set's hard limits.

import type { Neighbourhood } from "../plan/neighbourhood";
import { clamp, contain, maxDistanceFor, polarFor, poseGap, type Limits, type Pose } from "./controls";
import { smoother } from "./ride";

/**
 * How a neighbourhood is framed: the orbit point's height, the distance by
 * the plot's size, and the screen shape it is tuned for (a desktop window's
 * width over height). A narrower screen (a phone held upright) sees less
 * from side to side, so the camera stands further off, by the square root
 * of how much narrower, up to `maxNarrow` times: the plot still fills the
 * screen's height instead of shrinking to a strip.
 */
export const HOOD_FRAME = { ty: 4, base: 34, perRadius: 1.4, toCentre: 0.25, yawSpan: 0.75, aspect: 1.6, maxNarrow: 2 } as const;

/** Flight time, seconds: grows with the square root of the distance, between `min` and `max`. */
export const FLIGHT_S = { min: 1.4, max: 3.8, base: 0.9, perRootUnit: 0.15 } as const;

/** How high a long hop lifts: this much of the ground covered, added to the distance at mid-flight. */
const LIFT = 0.22;

/**
 * The pose that frames a neighbourhood's landmark: the orbit point on the
 * landmark (a quarter of the way to the plot's centre, so its houses show
 * too), the camera far enough out for the whole plot on a screen of this
 * `aspect` (width over height), at the preferred pitch, turned as near the
 * current heading as the staging allows (never far off the moon, where the
 * painted backdrops are). Inside the visitor's limits.
 */
export function hoodFrame(h: Pick<Neighbourhood, "plot" | "landmark">, yaw: number, lim: Limits, aspect: number = HOOD_FRAME.aspect): Pose {
  const k = HOOD_FRAME.toCentre;
  const tx = h.landmark.x + (h.plot.x - h.landmark.x) * k;
  const tz = h.landmark.z + (h.plot.z - h.landmark.z) * k;
  const narrow = clamp(Math.sqrt(HOOD_FRAME.aspect / Math.max(0.1, aspect)), 1, HOOD_FRAME.maxNarrow);
  const distance = (HOOD_FRAME.base + h.plot.radius * HOOD_FRAME.perRadius) * narrow;
  const rel = Math.atan2(Math.sin(yaw - lim.yaw0), Math.cos(yaw - lim.yaw0));
  const span = Math.min(HOOD_FRAME.yawSpan, lim.yawSpan);
  return contain({ tx, ty: HOOD_FRAME.ty, tz, distance, polar: polarFor(distance, lim.tilt), yaw: lim.yaw0 + clamp(rel, -span, span) }, lim);
}

/** How long a flight between two poses takes, seconds. */
export function flightSeconds(from: Pose, to: Pose): number {
  return clamp(FLIGHT_S.base + FLIGHT_S.perRootUnit * Math.sqrt(poseGap(from, to)), FLIGHT_S.min, FLIGHT_S.max);
}

/** A pose blended `w` of the way from `a` to `b`, the yaw the short way round. */
export function blendPose(a: Pose, b: Pose, w: number): Pose {
  const dyaw = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return {
    tx: a.tx + (b.tx - a.tx) * w,
    ty: a.ty + (b.ty - a.ty) * w,
    tz: a.tz + (b.tz - a.tz) * w,
    distance: a.distance + (b.distance - a.distance) * w,
    polar: a.polar + (b.polar - a.polar) * w,
    yaw: a.yaw + dyaw * w,
  };
}

/**
 * One flight: from a pose to a pose over `seconds`. `sample(t)` is the pose
 * t seconds in. The blend is a smootherstep, so speed and acceleration are
 * zero at both ends; the lift is a smooth hump (64·u³(1−u)³) that is zero,
 * with zero slope and curvature, at both ends too. Each pose is held
 * inside the hard limits (`contain`, free: the start may be the attract
 * ride's, which looks up further than the visitor may); the end is inside
 * the visitor's own. Interrupting is the caller's: it stops sampling.
 */
export class Flight {
  readonly from: Pose;
  readonly to: Pose;
  readonly seconds: number;
  readonly #lim: Limits;
  readonly #lift: number;

  constructor(from: Pose, to: Pose, lim: Limits, seconds = flightSeconds(from, to)) {
    this.from = { ...from };
    this.to = contain(to, lim);
    this.seconds = Math.max(0, seconds);
    this.#lim = lim;
    const ground = Math.hypot(to.tx - from.tx, to.tz - from.tz);
    // Never lift past where the limits would clip it: a clipped hump would kink.
    const mid = blendPose(this.from, this.to, 0.5);
    this.#lift = Math.max(0, Math.min(ground * LIFT, (maxDistanceFor(mid, lim) - mid.distance) * 0.9));
  }

  /** 0..1: how far through the flight t seconds is. */
  progress(t: number): number {
    return this.seconds > 0 ? clamp(t / this.seconds, 0, 1) : 1;
  }

  done(t: number): boolean {
    return this.progress(t) >= 1;
  }

  /** The blend weight at t: smootherstep of the progress. */
  weight(t: number): number {
    return smoother(this.progress(t));
  }

  sample(t: number): Pose {
    const u = this.progress(t);
    if (u >= 1) return { ...this.to };
    const p = blendPose(this.from, this.to, smoother(u));
    const hump = 64 * (u * (1 - u)) ** 3;
    p.distance += this.#lift * hump;
    // Held inside the hard limits, the hold eased in over the first quarter:
    // a start the ride left outside them is not snapped back in one frame.
    return blendPose(p, contain(p, this.#lim, true), smoother(u / 0.25));
  }
}
