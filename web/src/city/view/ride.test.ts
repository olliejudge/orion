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
    const atScene = (r: Ride): boolean => Math.abs(r.progress - r.stopProgress(stop)) < 0.002;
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

/** A camera's motion, frame by frame: speed, acceleration and jerk from its positions, and how fast its view turns. */
function kinematics(ride: Ride, dts: (i: number) => number, seconds: number, each?: (i: number, t: number) => void) {
  const t: number[] = [];
  const p: [number, number, number][] = [];
  const d: [number, number, number][] = [];
  let now = 0;
  for (let i = 0; now < seconds; i++) {
    each?.(i, now);
    const dt = dts(i);
    ride.step(dt);
    now += dt;
    const f = ride.sample();
    t.push(now);
    p.push([f.pos.x, f.pos.y, f.pos.z]);
    const l = Math.hypot(f.look.x - f.pos.x, f.look.y - f.pos.y, f.look.z - f.pos.z);
    d.push([(f.look.x - f.pos.x) / l, (f.look.y - f.pos.y) / l, (f.look.z - f.pos.z) / l]);
  }
  const diff = (xs: [number, number, number][], ts: number[]) =>
    xs.slice(1).map((x, i) => {
      const y = xs[i] as [number, number, number];
      const h = (ts[i + 1] ?? 0) - (ts[i] ?? 0);
      return [(x[0] - y[0]) / h, (x[1] - y[1]) / h, (x[2] - y[2]) / h] as [number, number, number];
    });
  const mid = (ts: number[]) => ts.slice(1).map((x, i) => (x + (ts[i] ?? 0)) / 2);
  const v = diff(p, t);
  const tv = mid(t);
  const a = diff(v, tv);
  const j = diff(a, mid(tv));
  const len = (x: [number, number, number]) => Math.hypot(...x);
  const turn = d.slice(1).map((x, i) => {
    const y = d[i] as [number, number, number];
    return Math.acos(Math.min(1, x[0] * y[0] + x[1] * y[1] + x[2] * y[2])) / ((t[i + 1] ?? 0) - (t[i] ?? 0));
  });
  const turnAccel = turn.slice(1).map((x, i) => Math.abs(x - (turn[i] ?? 0)) / ((t[i + 2] ?? 0) - (t[i] ?? 0)) * 2);
  // The biggest change of velocity between neighbouring frames, as a jump in speed.
  const vJump = v.slice(1).map((x, i) => len([x[0] - (v[i]?.[0] ?? 0), x[1] - (v[i]?.[1] ?? 0), x[2] - (v[i]?.[2] ?? 0)]));
  const max = (xs: number[]) => xs.reduce((m, x) => Math.max(m, x), 0);
  return { pos: p, speed: max(v.map(len)), vJump: max(vJump), accel: max(a.map(len)), jerk: max(j.map(len)), turn: max(turn), turnAccel: max(turnAccel) };
}

describe("Ride motion", () => {
  const layout = buildLayout(planCity(demo));
  const busy = layout.hoods.map((_, i) => (i % 3) / 2);

  it("is smooth over a full loop at 60 fps: velocity continuous, acceleration and jerk small, the view turning slowly", () => {
    const ride = new Ride(layout, busy);
    const k = kinematics(ride, () => 1 / 60, ride.duration);
    expect(k.speed).toBeLessThanOrEqual(RIDE_SPEED + 0.01);
    // At 60 fps a velocity step of 0.1 u/s is 6 u/s² for one frame: anything above is a visible jolt.
    expect(k.vJump).toBeLessThan(0.07);
    expect(k.accel).toBeLessThan(3.5);
    expect(k.jerk).toBeLessThan(8);
    expect(k.turn).toBeLessThan(0.5);
    expect(k.turnAccel).toBeLessThan(0.5);
  });

  it("stays smooth while the feed changes the holds and a call comes in", () => {
    const ride = new Ride(layout, busy);
    const far = ride.scenes.filter((s) => s.kind === "hood").at(-1)?.hood ?? 0;
    const k = kinematics(ride, () => 1 / 60, ride.duration, (i) => {
      if (i % 300 === 150) ride.setActivity(layout.hoods.map((_, h) => ((h + i) % 3) / 2));
      if (i === 1200) ride.call(far);
    });
    expect(k.vJump).toBeLessThan(0.1);
    expect(k.accel).toBeLessThan(5.5);
    expect(k.jerk).toBeLessThan(15);
    expect(k.turnAccel).toBeLessThan(0.8);
  });

  it("is the same motion at any frame rate", () => {
    let seed = 7;
    const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const steady = new Ride(layout, busy);
    const uneven = new Ride(layout, busy);
    const dts = [1 / 144, 1 / 60, 1 / 30, 0.05, 0.1];
    let t = 0;
    while (t < 90) {
      const dt = dts[Math.floor(rnd() * dts.length)] ?? 1 / 60;
      uneven.step(dt);
      t += dt;
    }
    const n = Math.round(t * 60);
    for (let i = 0; i < n; i++) steady.step(t / n);
    const a = steady.sample().pos;
    const b = uneven.sample().pos;
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.05);
    expect(Math.abs(steady.speed - uneven.speed)).toBeLessThan(0.01);
    // And uneven frames add no jolts of their own.
    seed = 7;
    const k = kinematics(new Ride(layout, busy), () => dts[Math.floor(rnd() * 3)] ?? 1 / 60, 120);
    expect(k.accel).toBeLessThan(3.5);
  });

  it("rises over each bridge on a long, gentle curve rather than a hop", () => {
    const ride = new Ride(layout);
    const k = kinematics(ride, () => 1 / 60, ride.duration);
    let climb = 0;
    for (let i = 1; i < k.pos.length; i++) {
      const [x, y, z] = k.pos[i] ?? [0, 0, 0];
      const near = layout.plan.bridges.some((bx) => Math.abs(x - bx) < 40);
      if (near && inRiver(x, z) && Math.abs(z - riverZ(x) - 6.5) < 1) climb = Math.max(climb, Math.abs(y - (k.pos[i - 1]?.[1] ?? 0)) * 60);
    }
    // On the water by a bridge, never climbing or dropping faster than 0.3 of full speed (a 17° slope).
    expect(climb).toBeGreaterThan(0);
    expect(climb).toBeLessThan(RIDE_SPEED * 0.3);
    for (const bx of layout.plan.bridges) {
      // Clear of the parapet lamps where it crosses.
      let y = 0;
      for (let u = 0; u < 1; u += 1 / 4000) {
        const f = ride.frame(u);
        if (Math.abs(f.pos.x - bx) < 3 && inRiver(f.pos.x, f.pos.z)) y = Math.max(y, f.pos.y);
      }
      if (y > 0) expect(y).toBeGreaterThan(8);
    }
  });

  it("looks at each scene's landmark when it gets there", () => {
    const ride = new Ride(layout);
    for (const sc of ride.scenes) {
      const st = ride.stops[sc.stop];
      const f = ride.frame(ride.stopProgress(sc.stop));
      if (!st) continue;
      const a = Math.atan2(st.look.x - st.pos.x, st.look.z - st.pos.z);
      const b = Math.atan2(f.look.x - f.pos.x, f.look.z - f.pos.z);
      expect(Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))).toBeLessThan(0.25);
    }
  });
});
