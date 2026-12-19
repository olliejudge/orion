import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import type { CityProject } from "../feed/types";
import { MOON_DIR } from "../look/nocturne/atmo";
import { planCity } from "../plan/layout";
import { buildLayout } from "../plan/streets";
import { cameraOf, contain, limitsFor, moonTheta, poseGap, type Limits, type Pose } from "./controls";
import { Flight, FLIGHT_S, flightSeconds, hoodFrame } from "./flight";

const demo = demoSnapshot().projects;
const cities: [string, CityProject[]][] = [
  ["the demo city", demo],
  ["a small city", demo.slice(0, 2)],
  ["a big city", Array.from({ length: 34 }, (_, i) => ({ ...(demo[i % demo.length] as CityProject), id: `p${i}`, name: `p${i}` }))],
];
const MOON = moonTheta(MOON_DIR);

/** Inside the set: above the ground, below the flies, within the edge and the back line. */
function inside(p: Pose, lim: Limits): boolean {
  const c = cameraOf(p);
  const eps = 1e-6;
  return c.y >= lim.heightMin - eps && c.y <= lim.heightMax + eps && Math.hypot(c.x, c.z) <= lim.radius + eps && c.z >= lim.northmost - eps;
}

/** Where a world point lands on screen (-1..1 each way) from a pose. */
function onScreen(p: Pose, x: number, y: number, z: number): Vector3 {
  const cam = new PerspectiveCamera(34, 16 / 10, 0.5, 4000);
  const c = cameraOf(p);
  cam.position.set(c.x, c.y, c.z);
  cam.lookAt(p.tx, p.ty, p.tz);
  cam.updateMatrixWorld();
  return new Vector3(x, y, z).project(cam);
}

describe.each(cities)("the camera target for each neighbourhood of %s", (_, projects) => {
  const layout = buildLayout(planCity(projects));
  const lim = limitsFor(layout.plan.halfLength, MOON);

  it("frames the landmark near the middle of the screen, from inside the visitor's limits", () => {
    for (const yaw of [MOON, MOON - 1.2, MOON + 1.2, MOON + Math.PI]) {
      for (const h of layout.hoods) {
        const p = hoodFrame(h, yaw, lim);
        expect(poseGap(p, contain(p, lim)), h.plot.project.name).toBeLessThan(1e-6);
        expect(inside(p, lim)).toBe(true);
        const s = onScreen(p, h.landmark.x, 4, h.landmark.z);
        expect(s.z).toBeLessThan(1);
        expect(Math.abs(s.x), h.plot.project.name).toBeLessThan(0.35);
        expect(Math.abs(s.y), h.plot.project.name).toBeLessThan(0.45);
        // Looking towards the moon, where the set is built, never at its back.
        expect(Math.abs(Math.atan2(Math.sin(p.yaw - MOON), Math.cos(p.yaw - MOON)))).toBeLessThanOrEqual(0.75 + 1e-9);
      }
    }
  });

  it("keeps the visitor's heading when the staging allows", () => {
    const h = layout.hoods[0];
    if (!h) return;
    expect(hoodFrame(h, MOON + 0.3, lim).yaw).toBeCloseTo(MOON + 0.3, 6);
  });
});

describe("a flight", () => {
  const layout = buildLayout(planCity(demo));
  const lim = limitsFor(layout.plan.halfLength, MOON);
  const [a, b] = [layout.hoods[0], layout.hoods[layout.hoods.length - 1]];
  if (!a || !b) throw new Error("the demo city has neighbourhoods");
  const from = hoodFrame(a, MOON - 0.6, lim);
  const to = hoodFrame(b, MOON + 0.6, lim);
  const f = new Flight(from, to, lim);

  it("takes longer for a longer hop, within bounds", () => {
    expect(f.seconds).toBeGreaterThanOrEqual(FLIGHT_S.min);
    expect(f.seconds).toBeLessThanOrEqual(FLIGHT_S.max);
    expect(flightSeconds(from, from)).toBe(FLIGHT_S.min);
    expect(flightSeconds(from, to)).toBeGreaterThan(flightSeconds(from, hoodFrame(a, MOON + 0.6, lim)));
  });

  it("starts where the camera is and ends on the target, at rest at both ends", () => {
    expect(poseGap(f.sample(0), from)).toBeLessThan(1e-9);
    expect(poseGap(f.sample(f.seconds), to)).toBeLessThan(1e-9);
    expect(f.done(f.seconds)).toBe(true);
    expect(f.done(f.seconds * 0.99)).toBe(false);
    const h = 1e-3;
    const speed = (t: number): number => Math.hypot(...(["x", "y", "z"] as const).map((k) => cameraOf(f.sample(t + h))[k] - cameraOf(f.sample(t))[k])) / h;
    expect(speed(0)).toBeLessThan(0.05);
    expect(speed(f.seconds - h)).toBeLessThan(0.05);
    expect(speed(f.seconds / 2)).toBeGreaterThan(5);
  });

  it("moves with no jolt: the camera's acceleration stays bounded and changes smoothly", () => {
    const N = 2000;
    const dt = f.seconds / N;
    const pos = Array.from({ length: N + 1 }, (_, i) => cameraOf(f.sample(i * dt)));
    let peak = 0;
    let prev: number | null = null;
    let worstStep = 0;
    for (let i = 1; i < N; i++) {
      const [p, q, r] = [pos[i - 1], pos[i], pos[i + 1]];
      if (!p || !q || !r) continue;
      const acc = Math.hypot(r.x - 2 * q.x + p.x, r.y - 2 * q.y + p.y, r.z - 2 * q.z + p.z) / (dt * dt);
      peak = Math.max(peak, acc);
      if (prev !== null) worstStep = Math.max(worstStep, Math.abs(acc - prev));
      prev = acc;
    }
    expect(peak).toBeLessThan(400);
    // A kink (a clipped limit, a snapped angle) shows as a step in acceleration between samples.
    expect(worstStep).toBeLessThan(peak * 0.05 + 1);
  });

  it("stays inside the set the whole way, lifting a little over a long hop", () => {
    let lifted = 0;
    for (let i = 0; i <= 200; i++) {
      const p = f.sample((i / 200) * f.seconds);
      expect(inside(p, lim)).toBe(true);
      lifted = Math.max(lifted, p.distance - (from.distance + (to.distance - from.distance) * (i / 200)));
    }
    expect(lifted).toBeGreaterThan(1);
  });

  it("eases a start outside the visitor's limits (the attract ride's) in, without a snap", () => {
    // The ride looks up at the clock from low down: steeper than the visitor may.
    const ride: Pose = { ...from, polar: lim.tilt.rideMax - 0.05, distance: 30 };
    const g = new Flight(ride, to, lim);
    expect(poseGap(g.sample(0), ride)).toBeLessThan(1e-9);
    expect(poseGap(g.sample(g.seconds / 400), ride)).toBeLessThan(0.5);
    expect(poseGap(g.sample(g.seconds), to)).toBeLessThan(1e-9);
  });
});

describe("framing on a narrow screen", () => {
  const layout = buildLayout(planCity(demo));
  const lim = limitsFor(layout.plan.halfLength, MOON);

  it("stands further off on a phone held upright, so the plot still shows side to side", () => {
    for (const h of layout.hoods) {
      const wide = hoodFrame(h, MOON, lim);
      const phone = hoodFrame(h, MOON, lim, 390 / 844);
      expect(phone.distance).toBeGreaterThan(wide.distance * 1.5);
      expect(phone.distance).toBeLessThanOrEqual(wide.distance * 2 + 1e-9);
      expect(hoodFrame(h, MOON, lim, 2.4).distance).toBeCloseTo(wide.distance, 9);
      expect(poseGap(phone, contain(phone, lim))).toBeLessThan(1e-6);
    }
  });
});
