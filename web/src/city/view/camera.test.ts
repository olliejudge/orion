import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { planCity } from "../plan/layout";
import { buildLayout } from "../plan/streets";
import { Vector3 } from "three";
import { CameraRig, STILL_SCENE_S } from "./camera";
import { ATTRACT_AFTER_MS } from "./controls";

const layout = buildLayout(planCity(demoSnapshot().projects));

let now = 0;
let canvas: HTMLElement;
let keys: HTMLElement;
let rig: CameraRig;

function key(type: "keydown" | "keyup", code: string, init: KeyboardEventInit = {}, target: HTMLElement = keys): KeyboardEvent {
  const e = new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

function run(seconds: number, attract = true): void {
  const dt = 1 / 30;
  for (let i = 0; i < seconds / dt; i++) {
    now += dt * 1000;
    rig.update(dt, attract);
  }
}

beforeEach(() => {
  now = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  keys = document.createElement("div");
  keys.tabIndex = 0;
  canvas = document.createElement("canvas");
  keys.appendChild(canvas);
  document.body.appendChild(keys);
  rig = new CameraRig(canvas, 1.5, layout, { keys });
  rig.home(0);
});

afterEach(() => {
  rig.dispose();
  keys.remove();
  vi.restoreAllMocks();
});

describe("CameraRig", () => {
  it("moves with held keys on the city and stops when they are let go", () => {
    const z0 = rig.camera.position.z;
    const down = key("keydown", "KeyW");
    expect(down.defaultPrevented).toBe(true);
    run(0.5);
    expect(rig.camera.position.z).toBeLessThan(z0);
    key("keyup", "KeyW");
    run(1);
    const settled = rig.camera.position.z;
    run(1);
    expect(rig.camera.position.z).toBeCloseTo(settled, 3);
  });

  it("leaves typing and browser shortcuts alone", () => {
    const input = document.createElement("input");
    keys.appendChild(input);
    const z0 = rig.camera.position.z;
    expect(key("keydown", "KeyW", {}, input).defaultPrevented).toBe(false);
    expect(key("keydown", "KeyR", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key("keydown", "KeyR", { metaKey: true }).defaultPrevented).toBe(false);
    run(0.5);
    expect(rig.camera.position.z).toBeCloseTo(z0, 6);
  });

  it("drops held keys when the city loses focus", () => {
    keys.focus();
    key("keydown", "KeyD");
    keys.blur();
    run(1);
    const x = rig.camera.position.x;
    run(1);
    expect(rig.camera.position.x).toBeCloseTo(x, 3);
  });

  it("goes on the attract ride after 30 s idle, and any key takes over at once", () => {
    run(ATTRACT_AFTER_MS / 1000 - 1);
    expect(rig.attracting).toBe(false);
    run(2);
    expect(rig.attracting).toBe(true);
    key("keydown", "KeyE");
    expect(rig.attracting).toBe(false);
    expect(rig.idleMs).toBe(0);
  });

  it("goes back on the ride with Home, keeping the idle time the reload rule reads", () => {
    run(5);
    key("keydown", "Home");
    run(0.1);
    expect(rig.attracting).toBe(true);
    expect(rig.idleMs).toBeGreaterThan(5_000);
  });

  it("tours held scenes without gliding under reduced motion", () => {
    rig.dispose();
    rig = new CameraRig(canvas, 1.5, layout, { keys, reducedMotion: true });
    rig.home(0);
    run(ATTRACT_AFTER_MS / 1000 + 1);
    expect(rig.attracting).toBe(true);
    // Held still between cuts.
    const held = rig.camera.position.clone();
    run(STILL_SCENE_S - 3);
    expect(rig.camera.position.distanceTo(held)).toBeLessThan(1e-9);
    run(4);
    expect(rig.camera.position.distanceTo(held)).toBeGreaterThan(1);
  });

  it("eases from where the visitor left it onto the nearest point of the track", () => {
    rig.focusOn(60, 50, 40);
    run(5);
    const left = rig.camera.position.clone();
    while (!rig.attracting) run(1 / 30);
    // The first frames on the ride barely move: it glides back, never jumps.
    expect(rig.camera.position.distanceTo(left)).toBeLessThan(2);
    run(20);
    const f = rig.ride.frame();
    // Riding along, a car-length behind the moving point at most.
    expect(rig.camera.position.distanceTo(new Vector3(f.pos.x, f.pos.y, f.pos.z))).toBeLessThan(6);
  });

  it("eases to a focused point instead of jumping", () => {
    const before = rig.camera.position.clone();
    rig.focusOn(100, 20, 46);
    run(1 / 30);
    const first = rig.camera.position.distanceTo(before);
    run(4);
    const total = rig.camera.position.distanceTo(before);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(total * 0.2);
  });

  it("keeps the camera above the ground and inside the set while zooming with the wheel", () => {
    for (let i = 0; i < 100; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, cancelable: true }));
    run(3);
    const lim = rig.limits;
    expect(rig.camera.position.y).toBeLessThanOrEqual(lim.heightMax + 1e-6);
    expect(Math.hypot(rig.camera.position.x, rig.camera.position.z)).toBeLessThanOrEqual(lim.radius + 1e-6);
    for (let i = 0; i < 100; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, cancelable: true }));
    run(3);
    expect(rig.camera.position.y).toBeGreaterThanOrEqual(lim.heightMin - 1e-6);
  });
});
