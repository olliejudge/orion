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

export type ShotName = "overview" | "river" | "neighbourhood" | "tower" | "street" | "bridge" | "span" | "works" | "high" | "attract" | "corner";
export const SHOT_NAMES: readonly ShotName[] = ["overview", "river", "neighbourhood", "tower", "street", "bridge", "span", "works", "high", "attract", "corner"];

/** The highest, steepest view the set is dressed for: the edges (mist, flats) hold up to here. */
export const VIEW_LIMITS = {
  /** Farthest the camera goes from its target, as a multiple of the city's half length. */
  maxDistance: 2.4,
  /** Steepest pitch, as OrbitControls' polar angle (radians from straight down). */
  minPolar: 0.6,
  /** Yaw either side of looking straight at the moon. */
  yaw: 1.35,
} as const;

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
export function shotFor(name: ShotName, layout: CityLayout, busiest: number): Shot {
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
    case "bridge": {
      // Street level on the north embankment, by a bridge's foot, looking
      // along it to the south bank.
      const bx = layout.plan.bridges[Math.floor(layout.plan.bridges.length / 2)] ?? 0;
      const z = riverZ(bx);
      return { position: new Vector3(bx - 9, 2.3, z - 33), target: new Vector3(bx + 1, 2.5, z + 6), fov: 52 };
    }
    case "span": {
      // From the water downstream, a bridge side on: arches, piers, lamps
      // and their reflections.
      const bx = layout.plan.bridges[Math.floor(layout.plan.bridges.length / 2)] ?? 0;
      const x0 = bx + 30;
      return { position: new Vector3(x0, 5, riverZ(x0) - 8), target: new Vector3(bx, 1, riverZ(bx) + 2), fov: 46 };
    }
    case "works": {
      // The works landmark (the foundry's sawtooth roof) from a roof or two up.
      const h = layout.hoods.find((x) => x.plot.landmark === "foundry") ?? layout.hoods[0];
      const target = new Vector3(h?.landmark.x ?? 0, 6, h?.landmark.z ?? 0);
      return { target, position: fromSpherical(target, 42, 1.1, MOON_THETA + 0.4), fov: 40 };
    }
    case "high": {
      // Zoomed right out at the steepest pitch the controls allow: the view
      // that shows the set's edges.
      const target = new Vector3(0, 0, -10);
      const d = layout.plan.halfLength * VIEW_LIMITS.maxDistance * 0.85;
      return { target, position: fromSpherical(target, d, polarFor(d), MOON_THETA + 0.5), fov: 34 };
    }
    case "attract": {
      // A frame of the attract orbit at the far end of its swing.
      const target = new Vector3(0, 2, -10);
      return { target, position: fromSpherical(target, layout.plan.halfLength * 1.7, 1.36, MOON_THETA + 0.55), fov: 34 };
    }
    case "corner": {
      // Low over one end of the city, turned as far as the controls allow.
      const L = layout.plan.halfLength;
      const target = new Vector3(L * 0.85, 2, riverZ(L * 0.85) - 20);
      return { target, position: fromSpherical(target, 150, polarFor(150), MOON_THETA - VIEW_LIMITS.yaw), fov: 34 };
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
    c.maxDistance = layout.plan.halfLength * VIEW_LIMITS.maxDistance;
    c.minAzimuthAngle = MOON_THETA - VIEW_LIMITS.yaw;
    c.maxAzimuthAngle = MOON_THETA + VIEW_LIMITS.yaw;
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
    this.controls.maxDistance = l.plan.halfLength * VIEW_LIMITS.maxDistance;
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
      c.minPolarAngle = Math.max(VIEW_LIMITS.minPolar, want - 0.35);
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
