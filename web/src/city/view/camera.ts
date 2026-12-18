// The camera: map-style controls (drag to pan, right-drag to orbit, wheel to
// zoom) with the art direction's clamps, a slow attract orbit after a minute
// without input, and the fixed shots the screenshot script uses.

import { PerspectiveCamera, Spherical, Vector3 } from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { riverZ } from "../plan/layout";
import type { CityLayout } from "../plan/streets";

/** Azimuth (OrbitControls' theta) that looks straight at the moon. */
const MOON_THETA = Math.atan2(0.32, 1);
const ATTRACT_AFTER_MS = 60_000;

export type ShotName = "overview" | "river" | "neighbourhood";

export interface Shot {
  position: Vector3;
  target: Vector3;
}

function fromSpherical(target: Vector3, radius: number, phi: number, theta: number): Vector3 {
  return new Vector3().setFromSpherical(new Spherical(radius, phi, theta)).add(target);
}

/** Pitch eases from steep when far out to low when close in (polar angle from straight down). */
export function polarFor(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - 20) / 380));
  const s = t * t * (3 - 2 * t);
  return 1.36 + (0.68 - 1.36) * s;
}

export function shotFor(name: ShotName, layout: CityLayout, busiest: number): Shot {
  const L = layout.plan.halfLength;
  switch (name) {
    case "overview": {
      const target = new Vector3(0, 0, -20);
      return { target, position: fromSpherical(target, L * 1.45, 1.36, MOON_THETA + 0.3) };
    }
    case "river": {
      const x = L * 0.42;
      const position = new Vector3(x, 3.6, riverZ(x) + 6);
      const target = position.clone().add(new Vector3(-0.8, 0.07, -0.6).multiplyScalar(90));
      return { position, target };
    }
    case "neighbourhood": {
      const h = layout.hoods[busiest] ?? layout.hoods[0];
      const target = new Vector3(h?.plot.x ?? 0, 3, h?.plot.z ?? 0);
      return { target, position: fromSpherical(target, 62, 1.05, MOON_THETA + 0.45) };
    }
  }
}

export class CameraRig {
  readonly camera: PerspectiveCamera;
  readonly controls: MapControls;
  #lastInput = performance.now();
  #attract = false;
  #layout: CityLayout;
  #changed = true;

  constructor(dom: HTMLElement, aspect: number, layout: CityLayout) {
    this.camera = new PerspectiveCamera(34, aspect, 0.5, 4000);
    this.#layout = layout;
    this.controls = new MapControls(this.camera, dom);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.screenSpacePanning = false;
    c.minDistance = 10;
    c.maxDistance = layout.plan.halfLength * 2.4;
    c.minAzimuthAngle = MOON_THETA - 1.35;
    c.maxAzimuthAngle = MOON_THETA + 1.35;
    c.zoomToCursor = true;
    const input = (): void => {
      this.#lastInput = performance.now();
      this.#attract = false;
    };
    for (const ev of ["pointerdown", "wheel", "keydown", "touchstart"]) dom.addEventListener(ev, input, { passive: true });
    c.addEventListener("change", () => (this.#changed = true));
  }

  set layout(l: CityLayout) {
    this.#layout = l;
    this.controls.maxDistance = l.plan.halfLength * 2.4;
  }

  /** Jumps to a shot (or the default working view). */
  jump(s: Shot): void {
    this.camera.position.copy(s.position);
    this.controls.target.copy(s.target);
    this.camera.lookAt(s.target);
    this.controls.update();
    this.#changed = true;
  }

  /** The default working view: framed on the busiest neighbourhood, looking across the river at the moon. */
  home(busiest: number): void {
    const h = this.#layout.hoods[busiest];
    const target = new Vector3(h?.plot.x ?? 0, 0, (h?.plot.z ?? 0) * 0.6);
    this.jump({ target, position: fromSpherical(target, 170, 0.98, MOON_THETA + 0.55) });
  }

  /** Whether the camera moved since the last call. */
  consumeChanged(): boolean {
    const c = this.#changed;
    this.#changed = false;
    return c;
  }

  update(dt: number, t: number, attract: boolean): void {
    const c = this.controls;
    if (attract && !this.#attract && performance.now() - this.#lastInput > ATTRACT_AFTER_MS) this.#attract = true;
    if (this.#attract) {
      // A slow orbit at low pitch with the moon in frame.
      const off = new Vector3().subVectors(this.camera.position, c.target);
      const sph = new Spherical().setFromVector3(off);
      const k = Math.min(1, dt * 0.25);
      c.target.lerp(new Vector3(0, 2, -10), k);
      sph.radius += (this.#layout.plan.halfLength * 1.7 - sph.radius) * k;
      sph.phi += (1.36 - sph.phi) * k;
      sph.theta += (MOON_THETA + Math.sin(t * 0.025) * 0.55 - sph.theta) * k;
      this.camera.position.copy(c.target).add(new Vector3().setFromSpherical(sph));
      this.#changed = true;
    } else {
      const d = this.camera.position.distanceTo(c.target);
      const want = polarFor(d);
      c.minPolarAngle = Math.max(0.3, want - 0.35);
      c.maxPolarAngle = Math.min(1.47, want + 0.22);
    }
    // Keep the target over the city and the camera above the ground.
    const L = this.#layout.plan.halfLength;
    c.target.x = Math.max(-L, Math.min(L, c.target.x));
    c.target.z = Math.max(-170, Math.min(170, c.target.z));
    c.target.y = Math.max(0, Math.min(12, c.target.y));
    c.update(dt);
    if (this.camera.position.y < 2.2) this.camera.position.y = 2.2;
  }

  dispose(): void {
    this.controls.dispose();
  }
}
