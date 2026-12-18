import { describe, expect, it } from "vitest";
import {
  ATTRACT_AFTER_MS,
  CAMERA_LIMITS,
  cameraOf,
  contain,
  damp,
  dampPose,
  HANDBACK_MS,
  IdleClock,
  keyMotion,
  limitsFor,
  pan,
  poseGap,
  resist,
  rotate,
  stepKeys,
  tiltBand,
  zoom,
  type Limits,
  type Pose,
} from "./controls";

const L = 224;
const YAW0 = 0;
const lim = limitsFor(L, YAW0);
const start: Pose = { tx: 0, ty: 0, tz: 0, distance: 120, polar: 1.2, yaw: YAW0 };

/** Every rule the set needs, checked on one pose. */
function expectInside(p: Pose, l: Limits = lim): void {
  const c = cameraOf(p);
  const eps = 1e-6;
  expect(Math.hypot(c.x, c.z)).toBeLessThanOrEqual(l.radius + eps);
  expect(c.z).toBeGreaterThanOrEqual(l.northmost - eps);
  expect(c.y).toBeGreaterThanOrEqual(l.heightMin - eps);
  expect(c.y).toBeLessThanOrEqual(l.heightMax + eps);
  expect(p.polar).toBeGreaterThanOrEqual(l.tiltMin - eps);
  expect(p.polar).toBeLessThanOrEqual(l.tiltMax + eps);
  expect(Math.abs(p.yaw - l.yaw0)).toBeLessThanOrEqual(l.yawSpan + eps);
  expect(p.distance).toBeLessThanOrEqual(l.zoomMax + eps);
  expect(p.distance).toBeGreaterThanOrEqual(l.zoomMin - eps);
  expect(Math.abs(p.tx)).toBeLessThanOrEqual(l.targetX + eps);
}

describe("resist", () => {
  it("passes a change through untouched away from the limits", () => {
    expect(resist(50, 5, 0, 100, 10)).toBe(55);
    expect(resist(50, -5, 0, 100, 10)).toBe(45);
  });

  it("slows a push near a limit and never crosses it", () => {
    let v = 85;
    const steps: number[] = [];
    for (let i = 0; i < 200; i++) {
      const next = resist(v, 3, 0, 100, 10);
      steps.push(next - v);
      v = next;
    }
    expect(v).toBeLessThanOrEqual(100);
    expect(v).toBeGreaterThan(99);
    // Each step is no bigger than the one before: resistance, not a wall.
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThanOrEqual((steps[i - 1] ?? 0) + 1e-12);
  });

  it("never resists moving back from a limit", () => {
    expect(resist(100, -4, 0, 100, 10)).toBe(96);
    expect(resist(0, 4, 0, 100, 10)).toBe(4);
  });

  it("clamps values that start outside", () => {
    expect(resist(130, 0, 0, 100, 10)).toBe(100);
    expect(resist(-5, 0, 0, 100, 0)).toBe(0);
  });
});

describe("limits", () => {
  it("come from the exported config and grow with the city", () => {
    const big = limitsFor(L * 2, YAW0);
    expect(big.radius).toBeGreaterThan(lim.radius);
    expect(big.zoomMax).toBe(L * 2 * CAMERA_LIMITS.zoom.maxPerHalfLength);
    expect(lim.heightMax).toBeCloseTo(L * CAMERA_LIMITS.height.maxPerHalfLength + CAMERA_LIMITS.height.add);
  });

  it("let a tuned config through", () => {
    const tuned = limitsFor(L, YAW0, { ...CAMERA_LIMITS, northmost: -40, yaw: 0.5 });
    expect(tuned.northmost).toBe(-40);
    expect(contain({ ...start, yaw: 2 }, tuned).yaw).toBeCloseTo(0.5);
  });

  it("allow at most the attract ride's height, so the backdrops never show from above", () => {
    // The ride's orbit: 1.7·L out at polar 1.36 over a target 2 up.
    const rideTop = 2 + 1.7 * L * Math.cos(1.36);
    expect(lim.heightMax).toBeGreaterThanOrEqual(rideTop);
    expect(lim.heightMax).toBeLessThan(rideTop * 1.1);
  });

  it("never look steeply down, at any distance", () => {
    for (let d = lim.zoomMin; d <= lim.zoomMax; d += 10) {
      const [lo, hi] = tiltBand(d, lim);
      expect(lo).toBeGreaterThanOrEqual(CAMERA_LIMITS.tilt.min);
      expect(hi).toBeGreaterThanOrEqual(lo);
    }
  });
});

describe("contain", () => {
  it("pulls any pose back inside the set", () => {
    const wild: Pose[] = [
      { tx: 9999, ty: 50, tz: -9999, distance: 5000, polar: 0, yaw: 3 },
      { tx: -9999, ty: -20, tz: 9999, distance: 1, polar: 1.6, yaw: -3 },
      { tx: 0, ty: 0, tz: 80, distance: 400, polar: 1.0, yaw: 0 },
      { tx: L, ty: 0, tz: -150, distance: 300, polar: 1.4, yaw: Math.PI },
    ];
    for (const p of wild) {
      expectInside(contain(p, lim));
      expectInside(contain(p, lim, true));
    }
  });

  it("keeps the camera south of the far rows and backdrops", () => {
    // Facing south from the far north would put the camera behind the set.
    const c = cameraOf(contain({ tx: 0, ty: 0, tz: -150, distance: 200, polar: 1.3, yaw: Math.PI }, lim));
    expect(c.z).toBeGreaterThanOrEqual(lim.northmost - 1e-6);
  });

  it("leaves a pose that is already inside alone", () => {
    const p = contain(start, lim);
    expect(poseGap(contain(p, lim), p)).toBeLessThan(1e-9);
  });
});

describe("pan, zoom and rotate", () => {
  it("stop softly at the edge of the set however long the push", () => {
    let p = contain(start, lim);
    let last = Infinity;
    for (let i = 0; i < 600; i++) {
      const before = p.tx;
      p = pan(p, 20, 0, lim);
      expectInside(p);
      const step = p.tx - before;
      expect(step).toBeLessThanOrEqual(last + 1e-9);
      last = step;
    }
    expect(last).toBeLessThan(0.5);
    // And coming back is not resisted.
    const back = pan(p, -20, 0, lim);
    expect(p.tx - back.tx).toBeCloseTo(20);
  });

  it("never zoom out past the ride's height or distance, nor in past the minimum", () => {
    let p = contain(start, lim);
    for (let i = 0; i < 300; i++) {
      p = zoom(p, 1.2, lim);
      expectInside(p);
    }
    expect(cameraOf(p).y).toBeLessThanOrEqual(lim.heightMax + 1e-6);
    for (let i = 0; i < 300; i++) {
      p = zoom(p, 0.8, lim);
      expectInside(p);
    }
    expect(p.distance).toBeLessThan(lim.zoomMin + 1);
  });

  it("zoom toward a ground point, bringing it nearer the centre", () => {
    const p = contain(start, lim);
    const q = zoom(p, 0.5, lim, { x: 40, z: 0 });
    expect(q.distance).toBeLessThan(p.distance);
    expect(q.tx).toBeGreaterThan(p.tx);
    expect(q.tx).toBeLessThan(40);
  });

  it("turn and tilt only within the yaw span and the tilt band", () => {
    let p = contain(start, lim);
    for (let i = 0; i < 400; i++) {
      p = rotate(p, 0.05, -0.05, lim);
      expectInside(p);
    }
    expect(p.yaw - YAW0).toBeGreaterThan(lim.yawSpan * 0.9);
    expect(p.polar).toBeGreaterThanOrEqual(tiltBand(p.distance, lim)[0] - 1e-9);
  });
});

describe("keys", () => {
  it("map WASD and the arrows to the same motion, opposing keys cancelling", () => {
    expect(keyMotion(new Set(["KeyW"]))).toEqual(keyMotion(new Set(["ArrowUp"])));
    expect(keyMotion(new Set(["KeyW", "ArrowUp"])).forward).toBe(1);
    expect(keyMotion(new Set(["KeyA", "KeyD"])).right).toBe(0);
    expect(keyMotion(new Set(["KeyQ"])).yaw).toBe(-1);
    expect(keyMotion(new Set(["KeyR"])).zoom).toBe(-1);
    expect(keyMotion(new Set(["Minus"])).zoom).toBe(1);
  });

  it("move forward towards the moon, faster with Shift, and zoom in with R", () => {
    const p = contain(start, lim);
    const w = stepKeys(p, keyMotion(new Set(["KeyW"])), false, 0.1, lim);
    const wFast = stepKeys(p, keyMotion(new Set(["KeyW"])), true, 0.1, lim);
    expect(w.tz).toBeLessThan(p.tz);
    expect(p.tz - wFast.tz).toBeGreaterThan(2 * (p.tz - w.tz));
    const d = stepKeys(p, keyMotion(new Set(["KeyD"])), false, 0.1, lim);
    expect(d.tx).toBeGreaterThan(p.tx);
    const r = stepKeys(p, keyMotion(new Set(["KeyR"])), false, 0.1, lim);
    expect(r.distance).toBeLessThan(p.distance);
  });

  it("move diagonally no faster than straight", () => {
    const p = contain(start, lim);
    const straight = stepKeys(p, keyMotion(new Set(["KeyW"])), false, 0.1, lim);
    const diag = stepKeys(p, keyMotion(new Set(["KeyW", "KeyD"])), false, 0.1, lim);
    expect(Math.hypot(diag.tx - p.tx, diag.tz - p.tz)).toBeCloseTo(Math.hypot(straight.tx - p.tx, straight.tz - p.tz));
  });
});

describe("damping", () => {
  it("is the same at any frame rate", () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 10, 5, 1 / 60);
    let b = 0;
    for (let i = 0; i < 20; i++) b = damp(b, 10, 5, 1 / 20);
    expect(a).toBeCloseTo(b, 9);
  });

  it("eases in without overshooting", () => {
    let v = 0;
    let prev = 0;
    for (let i = 0; i < 200; i++) {
      v = damp(v, 1, 8, 1 / 60);
      expect(v).toBeGreaterThan(prev);
      expect(v).toBeLessThanOrEqual(1);
      prev = v;
    }
    expect(v).toBeCloseTo(1, 4);
  });

  it("turns the short way round", () => {
    const a = { ...start, yaw: Math.PI - 0.1 };
    const b = { ...start, yaw: -Math.PI + 0.1 };
    const mid = dampPose(a, b, 50, 1);
    expect(Math.abs(Math.atan2(Math.sin(mid.yaw), Math.cos(mid.yaw)))).toBeGreaterThan(Math.PI - 0.11);
  });
});

describe("IdleClock", () => {
  it("hands the camera to the ride after about 30 s without input, and back at once on input", () => {
    const c = new IdleClock(0);
    expect(ATTRACT_AFTER_MS).toBe(30_000);
    expect(c.tick(29_000, true)).toBe(false);
    expect(c.tick(30_000, true)).toBe(true);
    expect(c.attracting).toBe(true);
    c.input(31_000);
    expect(c.attracting).toBe(false);
    expect(c.tick(31_016, true)).toBe(false);
    expect(c.idleMs(31_016)).toBe(16);
    expect(c.tick(61_000, true)).toBe(true);
  });

  it("never runs the ride when motion is not allowed (reduced motion)", () => {
    const c = new IdleClock(0);
    expect(c.tick(10 * 60_000, false)).toBe(false);
    expect(c.idleMs(10 * 60_000)).toBe(10 * 60_000);
  });

  it("goes back to the ride on request without resetting the idle time", () => {
    const c = new IdleClock(0);
    c.input(1_000);
    c.tour(2_000);
    expect(c.tick(2_000, true)).toBe(true);
    expect(c.idleMs(5_000)).toBe(4_000);
  });

  it("grips the ride gently at first, then fully", () => {
    const c = new IdleClock(0);
    c.tick(ATTRACT_AFTER_MS, true);
    const first = c.grip(ATTRACT_AFTER_MS);
    const mid = c.grip(ATTRACT_AFTER_MS + HANDBACK_MS / 2);
    const full = c.grip(ATTRACT_AFTER_MS + HANDBACK_MS);
    expect(first).toBeLessThan(mid);
    expect(mid).toBeLessThan(full);
    expect(c.grip(ATTRACT_AFTER_MS + HANDBACK_MS * 3)).toBe(full);
  });

  it("eases a user's view back onto the ride without a jump", () => {
    const c = new IdleClock(0);
    const ride: Pose = contain({ tx: 0, ty: 2, tz: -10, distance: 1.7 * L, polar: 1.36, yaw: 0.3 }, lim, true);
    let cur = contain({ tx: 120, ty: 0, tz: 40, distance: 60, polar: 1.3, yaw: -0.8 }, lim);
    const dt = 1 / 60;
    let now = ATTRACT_AFTER_MS;
    c.tick(now, true);
    const gap0 = poseGap(cur, ride);
    let biggest = 0;
    for (let i = 0; i < 60 * 20; i++) {
      now += dt * 1000;
      c.tick(now, true);
      const next = dampPose(cur, ride, c.grip(now), dt);
      biggest = Math.max(biggest, poseGap(cur, next));
      cur = next;
    }
    // No frame moves more than a small part of the way.
    expect(biggest).toBeLessThan(gap0 * 0.04);
    expect(poseGap(cur, ride)).toBeLessThan(gap0 * 0.01);
  });
});
