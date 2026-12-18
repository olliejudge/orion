// The camera: map-style controls (drag to pan, right-drag to orbit, wheel to
// zoom) with the art direction's clamps, a slow attract orbit after a minute
// without input, and the fixed shots the screenshot script uses.

import { PerspectiveCamera, Spherical, Vector3 } from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { MOON_DIR } from "../look/nocturne/atmo";
import { riverZ } from "../plan/layout";
import type { CityLayout } from "../plan/streets";

/** Azimuth (OrbitControls' theta) that looks straight at the moon. */
const MOON_THETA = Math.atan2(-MOON_DIR.x, -MOON_DIR.z);
const ATTRACT_AFTER_MS = 60_000;

export type ShotName = "overview" | "river" | "neighbourhood" | "tower" | "street" | "crowd";
export const SHOT_NAMES: readonly ShotName[] = ["overview", "river", "neighbourhood", "tower", "street", "crowd"];

export interface Shot {
  position: Vector3;
  target: Vector3;
  fov?: number;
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

/** The fixed shots, framed like the art direction's frames. */
export function shotFor(name: ShotName, layout: CityLayout, busiest: number, people: readonly { x: number; z: number }[] = []): Shot {
  switch (name) {
    case "overview":
      // Frame 01/04: from above the south bank, across the river, up the
      // vanishing street to the Crooked Hour with the moon behind it.
      return { position: new Vector3(0, 34, 128), target: new Vector3(0, 22, -60), fov: 34 };
    case "river": {
      // Frame 02: at the water's edge, looking upstream along the north bank.
      const x = -layout.plan.halfLength * 0.3;
      const position = new Vector3(x, 2.4, riverZ(x) + 16);
      return { position, target: new Vector3(x + 17, 8.5, riverZ(x) - 34), fov: 48 };
    }
    case "tower":
      // The Crooked Hour close up, from over the vanishing street.
      return { position: new Vector3(16, 36, riverZ(0) - 36), target: new Vector3(0, 54, riverZ(0) - 112), fov: 44 };
    case "street": {
      // An ordinary street at eye level: the north embankment road, the river
      // on the left, a terrace on the right, looking upstream.
      const x0 = -53;
      const x1 = -96;
      return { position: new Vector3(x0, 2.1, riverZ(x0) - 26.5), target: new Vector3(x1, 4.2, riverZ(x1) - 30), fov: 54 };
    }
    case "crowd": {
      // Close in on where most agents stand: the densest cluster of figures
      // when the caller passes them, else the busiest neighbourhood's
      // gathering ring. The camera hangs over the cluster's landmark and looks
      // out and down at the ring, so neither the landmark nor the houses
      // round the square hide it. For judging the figures in place.
      let h = layout.hoods[busiest] ?? layout.hoods[0];
      const target = new Vector3(h?.gather[0]?.x ?? h?.plot.x ?? 0, 0.9, h?.gather[0]?.z ?? h?.plot.z ?? 0);
      let best = 0;
      for (const p of people) {
        let n = 0;
        for (const o of people) if ((o.x - p.x) ** 2 + (o.z - p.z) ** 2 < 100) n++;
        if (n > best) {
          best = n;
          target.set(p.x, 0.9, p.z);
        }
      }
      if (best > 0) {
        let near = Infinity;
        for (const o of layout.hoods) {
          const d = (o.landmark.x - target.x) ** 2 + (o.landmark.z - target.z) ** 2;
          if (d < near) [near, h] = [d, o];
        }
      }
      const l = h?.landmark ?? { x: target.x, z: target.z + 1 };
      const dir = new Vector3(target.x - l.x, 0, target.z - l.z);
      if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
      dir.normalize();
      const position = new Vector3(l.x, 0, l.z).addScaledVector(dir, -6).setY(42);
      return { target: target.addScaledVector(dir, 2), position, fov: 30 };
    }
    case "neighbourhood": {
      // Frame 03: over the roofs onto the gathered agents and their follow
      // spots, the landmark behind them and the moon beyond.
      const h = layout.hoods[busiest] ?? layout.hoods[0];
      const g = new Vector3(h?.plot.x ?? 0, 0, h?.plot.z ?? 0);
      if (h?.gather.length) {
        g.set(0, 0, 0);
        for (const p of h.gather) g.add(new Vector3(p.x, 0, p.z));
        g.divideScalar(h.gather.length);
      }
      const target = new Vector3((g.x + (h?.landmark.x ?? g.x)) / 2, 4, (g.z + (h?.landmark.z ?? g.z)) / 2);
      return { target, position: fromSpherical(target, 58, 0.98, MOON_THETA + 0.45), fov: 44 };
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
    // Layer 1 holds what the planar reflections leave out (the water, the ground).
    this.camera.layers.enable(1);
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
    if (s.fov && s.fov !== this.camera.fov) {
      this.camera.fov = s.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(s.position);
    this.controls.target.copy(s.target);
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = Math.PI / 2;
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

  /** Milliseconds since the last input on the map. */
  get idleMs(): number {
    return performance.now() - this.#lastInput;
  }

  /** Whether the slow attract orbit is running (no input for a while). */
  get attracting(): boolean {
    return this.#attract;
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
