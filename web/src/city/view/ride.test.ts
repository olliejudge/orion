import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import type { CityProject } from "../feed/types";
import { inRiver, planCity, riverZ } from "../plan/layout";
import { buildLayout } from "../plan/streets";
import { cameraOf, contain, limitsFor, moonTheta, poseGap } from "./controls";
import { Ride, RIDE_SPEED, rideStops } from "./ride";
import { MOON_DIR } from "../look/nocturne/atmo";

const demo = demoSnapshot().projects;
const cities: [string, CityProject[]][] = [
  ["the demo city", demo],
  ["a small city", demo.slice(0, 3)],
  ["a big city", Array.from({ length: 34 }, (_, i) => ({ ...(demo[i % demo.length] as CityProject), id: `p${i}`, name: `p${i}` }))],
];

describe.each(cities)("the ride through %s", (_, projects) => {
  const layout = buildLayout(planCity(projects));
  const ride = new Ride(layout);
  const lim = limitsFor(layout.plan.halfLength, moonTheta(MOON_DIR));
  const N = 3000;
  const frames = Array.from({ length: N }, (_, i) => ride.frame(i / N));

  it("is a closed loop", () => {
    const a = ride.frame(0);
    const b = ride.frame(1 - 1e-7);
    expect(Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z)).toBeLessThan(0.01);
  });

  it("is continuous: no step between neighbouring samples is a jump", () => {
    const step = ride.length / N;
    for (let i = 0; i < N; i++) {
      const p = frames[i]?.pos;
      const q = frames[(i + 1) % N]?.pos;
      if (!p || !q) continue;
      expect(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)).toBeLessThan(step * 8);
      const look = frames[i]?.look;
      const next = frames[(i + 1) % N]?.look;
      if (look && next) expect(Math.hypot(look.x - next.x, look.y - next.y, look.z - next.z)).toBeLessThan(step * 14);
    }
  });

  it("stays inside the camera limits everywhere, so no set edge shows", () => {
    for (const f of frames) {
      const held = contain(f.pose, lim, true);
      expect(poseGap(held, f.pose)).toBeLessThan(0.05);
      const c = cameraOf(f.pose);
      expect(c.y).toBeGreaterThanOrEqual(lim.heightMin);
      expect(c.y).toBeLessThanOrEqual(lim.heightMax);
      expect(c.z).toBeGreaterThanOrEqual(lim.northmost);
      expect(Math.hypot(c.x, c.z)).toBeLessThanOrEqual(lim.radius);
    }
  });

  it("glides low: on the water at boat height, never far above the roofs", () => {
    const onWater = frames.filter((f) => inRiver(f.pos.x, f.pos.z) && Math.abs(f.pos.z - riverZ(f.pos.x)) < 12);
    expect(onWater.length).toBeGreaterThan(N * 0.15);
    expect(Math.min(...onWater.map((f) => f.pos.y))).toBeLessThan(4);
    expect(Math.max(...frames.map((f) => f.pos.y))).toBeLessThan(40);
    // Near the backdrops the car stays below their tops (the nearer is 42 high), so they are never seen from above.
    for (const f of frames) if (f.pos.z < -50) expect(f.pos.y).toBeLessThan(36);
  });

  it("visits every neighbourhood as a scene, looking at its landmark", () => {
    const stops = rideStops(layout);
    layout.hoods.forEach((h, i) => {
      const sc = ride.scenes.find((s) => s.kind === "hood" && s.hood === i);
      expect(sc, `neighbourhood ${i}`).toBeDefined();
      const stop = stops[sc?.stop ?? -1];
      expect(Math.hypot((stop?.look.x ?? 0) - h.landmark.x, (stop?.look.z ?? 0) - h.landmark.z)).toBeLessThan(layout.plan.halfLength * 0.05 + 4);
    });
    for (const k of ["quay", "tower", "overview"] as const) expect(ride.scenes.some((s) => s.kind === k)).toBe(true);
  });

  it("takes a few minutes a loop", () => {
    expect(ride.duration).toBeGreaterThan(120);
    expect(ride.duration).toBeLessThan(480);
  });
});

describe("Ride timing", () => {
  const layout = buildLayout(planCity(demo));

  it("moves smoothly: speed never changes abruptly from one step to the next", () => {
    const ride = new Ride(layout, layout.hoods.map((_, i) => (i % 2 ? 1 : 0)));
    let prev = ride.speed;
    let maxJump = 0;
    let crawl = Infinity;
    for (let t = 0; t < ride.duration; t += 1 / 30) {
      ride.step(1 / 30);
      maxJump = Math.max(maxJump, Math.abs(ride.speed - prev));
      crawl = Math.min(crawl, ride.speed);
      prev = ride.speed;
    }
    expect(maxJump).toBeLessThan(0.15);
    expect(crawl).toBeLessThan(RIDE_SPEED * 0.2);
  });

  it("never crawls for long, even with every neighbourhood busy", () => {
    const ride = new Ride(layout, layout.hoods.map(() => 1));
    let slow = 0;
    let longest = 0;
    for (let t = 0; t < ride.duration; t += 0.1) {
      ride.step(0.1);
      slow = ride.speed < 2 ? slow + 0.1 : 0;
      longest = Math.max(longest, slow);
    }
    expect(longest).toBeLessThan(14);
  });

  it("holds longer where agents work", () => {
    const quiet = new Ride(layout, []);
    const busy = new Ride(layout, layout.hoods.map(() => 1));
    expect(busy.duration).toBeGreaterThan(quiet.duration + layout.hoods.length * 1.5);
  });

  it("makes a neighbourhood with a new call the next scene, then carries on", () => {
    const ride = new Ride(layout);
    ride.progress = 0.1;
    const target = ride.scenes.filter((s) => s.kind === "hood").at(-1)?.hood ?? 0;
    const base = new Ride(layout);
    base.progress = 0.1;
    ride.call(target);
    expect(ride.calling).toBe(target);
    let t = 0;
    let tBase = 0;
    const stop = ride.scenes.find((s) => s.hood === target)?.stop ?? 0;
    const atScene = (r: Ride): boolean => Math.abs(r.progress - stop / r.stops.length) < 0.002;
    while (!atScene(ride) && t < 600) {
      ride.step(0.1);
      t += 0.1;
    }
    while (!atScene(base) && tBase < 600) {
      base.step(0.1);
      tBase += 0.1;
    }
    expect(t).toBeLessThan(tBase * 0.8);
    for (let i = 0; i < 400 && ride.calling !== null; i++) ride.step(0.1);
    expect(ride.calling).toBeNull();
  });

  it("finds the nearest point of the track", () => {
    const ride = new Ride(layout);
    const f = ride.frame(0.37);
    ride.nearest(f.pos);
    expect(Math.abs(ride.progress - 0.37)).toBeLessThan(0.01);
  });

  it("banks gently", () => {
    const ride = new Ride(layout);
    for (let i = 0; i < 1000; i++) expect(Math.abs(ride.frame(i / 1000).roll)).toBeLessThanOrEqual(0.0501);
  });
});
