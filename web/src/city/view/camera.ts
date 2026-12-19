// The camera: the visitor's controls (keys, mouse, trackpad, touch) inside
// the set's limits, the attract ride that takes over when nobody is using
// it, and the fixed shots the screenshot script uses. The math lives in
// controls.ts; this file turns input events into it.

import { PerspectiveCamera, Plane, Raycaster, Spherical, Vector2, Vector3 } from "three";
import { MOON_DIR } from "../look/nocturne/atmo";
import { EMBANKMENT_LAMPS, riverZ } from "../plan/layout";
import type { CityLayout } from "../plan/streets";
import { Flight } from "./flight";
import { Ride, smoother, type RideFrame } from "./ride";
import {
  CAMERA_KEYS,
  CAMERA_LIMITS,
  clamp,
  polarFor,
  damp,
  cameraOf,
  contain,
  dampPose,
  groundAxes,
  IdleClock,
  keyMotion,
  limitsFor,
  moonTheta,
  pan,
  poseGap,
  rotate,
  stepKeys,
  zoom,
  type Limits,
  type Pose,
} from "./controls";

export { polarFor } from "./controls";

/** Azimuth (three.js Spherical theta) that looks straight at the moon. */
const MOON_THETA = moonTheta(MOON_DIR);

export type ShotName = "overview" | "river" | "neighbourhood" | "tower" | "street" | "bridge" | "span" | "works" | "high" | "corner" | "crowd" | "ride";
/** `ride` is a frame on the attract ride's track, at `?ride=` (0..1 along the loop). */
export const SHOT_NAMES: readonly ShotName[] = ["overview", "river", "neighbourhood", "tower", "street", "bridge", "span", "works", "high", "corner", "crowd", "ride"];

export interface Shot {
  position: Vector3;
  target: Vector3;
  fov?: number;
}

function fromSpherical(target: Vector3, radius: number, phi: number, theta: number): Vector3 {
  return new Vector3().setFromSpherical(new Spherical(radius, phi, theta)).add(target);
}

/** The fixed shots, framed like the art direction's frames. */
export function shotFor(name: ShotName, layout: CityLayout, busiest: number, people: readonly { x: number; z: number }[] = []): Shot {
  switch (name) {
    case "ride":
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
      // Just upstream of an embankment lamp, so the nearest lamp head is
      // behind the eye and the next one ahead stands well clear of it.
      const L = layout.plan.halfLength;
      const lamp = -L - EMBANKMENT_LAMPS.beyond + EMBANKMENT_LAMPS.step * Math.round((-53 + L + EMBANKMENT_LAMPS.beyond) / EMBANKMENT_LAMPS.step);
      const x0 = lamp - 1.2;
      const x1 = x0 - 43;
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
      // From over the water downstream, a bridge side on: arches, piers,
      // lamps and their reflections.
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
      // Zoomed right out as far and as high as the controls allow, turned
      // well off the moon: the view that shows the set's edges.
      const L = layout.plan.halfLength;
      const target = new Vector3(0, 0, -10);
      const r = L * CAMERA_LIMITS.zoom.maxPerHalfLength;
      const top = L * CAMERA_LIMITS.height.maxPerHalfLength + CAMERA_LIMITS.height.add;
      return { target, position: fromSpherical(target, r, Math.acos(Math.min(1, top / r)), MOON_THETA + 0.9), fov: USER_FOV };
    }
    case "corner": {
      // Low over one end of the city, turned as far as the controls allow.
      const L = layout.plan.halfLength;
      const target = new Vector3(L * 0.85, 2, riverZ(L * 0.85) - 20);
      return { target, position: fromSpherical(target, 150, polarFor(150), MOON_THETA - CAMERA_LIMITS.yaw), fov: USER_FOV };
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


/** Under reduced motion the ride is a still tour: each scene held this long, then a cut to the next. */
export const STILL_SCENE_S = 14;

/** The shortest glide from the visitor's camera onto the ride, seconds. */
const HANDBACK_S = 5;

/** The lens under the visitor's control, degrees; the ride widens it low down. */
const USER_FOV = 34;
/** How quickly the camera follows the visitor's input, and a fly-to, per second. */
const FOLLOW = 12;
const FLY = 2.6;
/** Mouse and touch rates: radians per pixel, and zoom e-folds per wheel pixel (a pinch arrives as a ctrl-wheel). */
const YAW_PER_PX = 0.006;
const TILT_PER_PX = 0.004;
const WHEEL_ZOOM = 0.0015;
const PINCH_ZOOM = 0.01;

export interface RigOptions {
  /** The focusable element that takes the camera keys (the city's container). */
  keys?: HTMLElement;
  reducedMotion?: boolean;
}

function typing(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement);
}

export class CameraRig {
  readonly camera: PerspectiveCamera;
  readonly #dom: HTMLElement;
  readonly #keyEl: HTMLElement | null;
  readonly #reduced: boolean;
  readonly #clock = new IdleClock(performance.now());
  readonly #held = new Set<string>();
  readonly #pointers = new Map<number, { x: number; y: number }>();
  readonly #off: (() => void)[] = [];
  #layout: CityLayout;
  #lim: Limits;
  #cur: Pose;
  #goal: Pose;
  #lambda = FOLLOW;
  #fast = false;
  #drag: "pan" | "rotate" | null = null;
  #gesture: { cx: number; cy: number; dist: number; angle: number } | null = null;
  #changed = true;
  #ride: Ride;
  #onRide = false;
  #still = 0;
  #stillLeft = 0;
  #roll = 0;
  #rollGoal = 0;
  #fovGoal = USER_FOV;
  /**
   * The glide onto the ride: where the camera was (position, a unit look
   * direction, lens and bank) and how far through the glide it is. The
   * camera is a smootherstep blend from there to the moving car, so it
   * starts and arrives with no jolt at any frame rate.
   */
  readonly #from = { pos: new Vector3(), dir: new Vector3(), fov: USER_FOV, roll: 0 };
  #glide = 1;
  #glideS = HANDBACK_S;
  /** A flight to a neighbourhood under way: the flight, seconds into it, and the lens and bank it set off with. */
  #flight: { f: Flight; t: number; fov: number; roll: number } | null = null;
  /** A flight ended: it arrived, or input stopped it. */
  onFlight: (end: "arrived" | "stopped") => void = () => {};
  readonly #dir = new Vector3();
  readonly #tmp = new Vector3();

  constructor(dom: HTMLElement, aspect: number, layout: CityLayout, opts: RigOptions = {}) {
    this.camera = new PerspectiveCamera(USER_FOV, aspect, 0.5, 4000);
    // Layer 1 holds what the planar reflections leave out (the water, the ground).
    this.camera.layers.enable(1);
    this.#dom = dom;
    this.#keyEl = opts.keys ?? null;
    this.#reduced = !!opts.reducedMotion;
    this.#layout = layout;
    this.#lim = limitsFor(layout.plan.halfLength, MOON_THETA);
    this.#ride = new Ride(layout);
    this.#cur = contain(this.#ride.frame().pose, this.#lim, true);
    this.#goal = { ...this.#cur };
    dom.style.touchAction = "none";
    this.#listen(dom, "pointerdown", (e) => this.#onDown(e as PointerEvent));
    this.#listen(dom, "pointermove", (e) => this.#onMove(e as PointerEvent));
    this.#listen(dom, "pointerup", (e) => this.#onUp(e as PointerEvent));
    this.#listen(dom, "pointercancel", (e) => this.#onUp(e as PointerEvent));
    this.#listen(dom, "wheel", (e) => this.#onWheel(e as WheelEvent), { passive: false });
    this.#listen(dom, "contextmenu", (e) => e.preventDefault());
    const k = this.#keyEl;
    if (k) {
      this.#listen(k, "keydown", (e) => this.#onKey(e as KeyboardEvent, true));
      this.#listen(k, "keyup", (e) => this.#onKey(e as KeyboardEvent, false));
      this.#listen(k, "blur", () => this.#release());
    }
  }

  #listen(el: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void {
    el.addEventListener(type, fn, opts);
    this.#off.push(() => el.removeEventListener(type, fn, opts));
  }

  set layout(l: CityLayout) {
    this.#layout = l;
    this.#lim = limitsFor(l.plan.halfLength, MOON_THETA);
    this.#goal = contain(this.#goal, this.#lim, this.#clock.attracting);
    const activity = this.#activity;
    this.#ride = new Ride(l, activity);
    this.#ride.nearest(this.camera.position);
    if (this.#reduced && this.#onRide) this.#onRide = false;
    // A new track mid-ride: glide from where the camera is onto it, never a cut.
    else if (this.#onRide) this.#startGlide();
  }

  #activity: readonly number[] = [];

  /** The ride's track, for tests and tools. */
  get ride(): Ride {
    return this.#ride;
  }

  /** How busy each neighbourhood is (0..1, by working agents): the ride holds longer at busy ones. */
  setActivity(a: readonly number[]): void {
    this.#activity = [...a];
    this.#ride.setActivity(a);
  }

  /** An agent in this neighbourhood has started waiting on the owner: make it the ride's next scene. */
  call(hood: number): void {
    this.#ride.call(hood);
    if (this.#reduced && this.#onRide) {
      const k = this.#ride.scenes.findIndex((sc) => sc.hood === hood);
      if (k >= 0) {
        this.#still = k;
        this.#stillLeft = 0;
      }
    }
  }

  /** The limits in force, for tests and tools. */
  get limits(): Limits {
    return this.#lim;
  }

  /** Jumps to a shot exactly, outside the visitor's limits (the screenshot script's fixed frames). */
  jump(s: Shot): void {
    if (s.fov && s.fov !== this.camera.fov) {
      this.camera.fov = s.fov;
      this.camera.updateProjectionMatrix();
    }
    const off = new Spherical().setFromVector3(new Vector3().subVectors(s.position, s.target));
    this.#cur = { tx: s.target.x, ty: s.target.y, tz: s.target.z, distance: off.radius, polar: off.phi, yaw: off.theta };
    this.#goal = { ...this.#cur };
    this.camera.position.copy(s.position);
    this.camera.lookAt(s.target);
    this.#changed = true;
  }

  /** The default working view: framed on the busiest neighbourhood, looking across the river at the moon. */
  home(busiest: number): void {
    const h = this.#layout.hoods[busiest];
    const pose = contain({ tx: h?.plot.x ?? 0, ty: 0, tz: (h?.plot.z ?? 0) * 0.6, distance: 170, polar: 1.1, yaw: MOON_THETA + 0.55 }, this.#lim);
    this.#cur = pose;
    this.#goal = { ...pose };
    this.#place();
  }

  /** Jumps to the ride's frame at u (0..1 along the loop), for a still. */
  rideShot(u: number): void {
    const f = this.#ride.frame(u);
    this.jump({ position: new Vector3(f.pos.x, f.pos.y, f.pos.z), target: new Vector3(f.look.x, f.look.y, f.look.z), fov: f.fov });
    this.#roll = this.#rollGoal = f.roll;
    if (f.roll) this.camera.rotateZ(f.roll);
  }

  /** Eases the camera to a point on the ground (an agent, a neighbourhood), keeping its heading. */
  focusOn(x: number, z: number, distance: number): void {
    this.#input();
    this.#goal = contain({ ...this.#goal, tx: x, ty: 2, tz: z, distance }, this.#lim);
    this.#lambda = this.#reduced ? 40 : FLY;
  }

  /**
   * Flies the camera to a pose (the neighbourhood menu, a deep link): an
   * eased move inside the limits, from wherever the camera is, the ride
   * included. Any input stops it where it is. `cut`, or reduced motion,
   * places the camera there at once.
   */
  flyTo(pose: Pose, cut = false): void {
    this.#clock.input(performance.now());
    this.#onRide = false;
    this.#lambda = FOLLOW;
    const to = contain(pose, this.#lim);
    if (cut || this.#reduced) {
      this.#flight = null;
      this.#cur = to;
      this.#goal = { ...to };
      this.#roll = this.#rollGoal = 0;
      this.#setFov(USER_FOV);
      this.#place();
      this.onFlight("arrived");
      return;
    }
    this.#flight = { f: new Flight(this.#cur, to, this.#lim), t: 0, fov: this.camera.fov, roll: this.#roll };
  }

  /** Whether a flight is under way. */
  get flying(): boolean {
    return this.#flight !== null;
  }

  /** The pose the camera holds now, for tests and tools. */
  get pose(): Pose {
    return { ...this.#cur };
  }

  /** Hands the camera back to the attract ride now (Home, Escape). */
  tour(): void {
    this.#stopFlight();
    this.#release();
    this.#clock.tour(performance.now());
  }

  /** Milliseconds since the last input on the map. */
  get idleMs(): number {
    return this.#clock.idleMs(performance.now());
  }

  /** Whether the ride is gliding in, or braking into, crawling through or leaving a scene: no time for a hitch. */
  get inRideScene(): boolean {
    return this.#onRide && (this.#glide < 1 || this.#ride.inScene);
  }

  /** Whether the attract ride has the camera. */
  get attracting(): boolean {
    return this.#clock.attracting;
  }

  /** Whether the camera moved since the last call. */
  consumeChanged(): boolean {
    const c = this.#changed;
    this.#changed = false;
    return c;
  }

  /** Advances the camera by dt seconds; `attract` allows the ride to take over when idle. */
  update(dt: number, attract = true): void {
    const now = performance.now();
    const lim = this.#lim;
    const ride = this.#ride;
    if (this.#flight) {
      this.#fly(this.#flight, dt, now);
      return;
    }
    if (this.#clock.tick(now, attract)) {
      if (!this.#onRide) {
        // Back onto the track at its nearest point.
        this.#onRide = true;
        ride.nearest(this.camera.position);
        this.#still = ride.nextScene();
        this.#stillLeft = 0;
        this.#startGlide();
      }
      if (this.#reduced) {
        // The still tour: a held scene, then a cut to the next. Nothing glides.
        this.#stillLeft -= dt;
        if (this.#stillLeft <= 0) {
          ride.toScene(this.#still);
          this.#still = (this.#still + 1) % Math.max(1, ride.scenes.length);
          this.#stillLeft = STILL_SCENE_S;
          const f = ride.frame();
          this.#cur = contain(f.pose, lim, true);
          this.camera.fov = this.#fovGoal = f.fov;
          this.camera.updateProjectionMatrix();
          this.#goal = { ...this.#cur };
          this.#roll = this.#rollGoal = 0;
          this.#place();
        }
        return;
      }
      ride.step(dt);
      this.#follow(ride.sample(), dt);
      return;
    } else {
      this.#onRide = false;
      this.#rollGoal = 0;
      this.#fovGoal = USER_FOV;
      if (this.#held.size) {
        this.#goal = stepKeys(this.#goal, keyMotion(this.#held), this.#fast, dt, lim);
        this.#clock.input(now);
      }
    }
    if (Math.abs(this.camera.fov - this.#fovGoal) > 0.01) {
      this.camera.fov = damp(this.camera.fov, this.#fovGoal, 1.2, dt);
      this.camera.updateProjectionMatrix();
      this.#changed = true;
    }
    const rolling = Math.abs(this.#roll - this.#rollGoal) > 1e-5;
    if (!rolling && poseGap(this.#cur, this.#goal) < 1e-4) return;
    this.#roll = damp(this.#roll, this.#rollGoal, 1.5, dt);
    this.#cur = dampPose(this.#cur, this.#goal, this.#lambda, dt);
    this.#place();
  }

  dispose(): void {
    for (const off of this.#off) off();
    this.#off.length = 0;
  }

  /** One step of a flight: the pose, lens and bank are functions of time, so it is smooth at any frame rate. */
  #fly(fl: { f: Flight; t: number; fov: number; roll: number }, dt: number, now: number): void {
    fl.t += dt;
    // A flight is the visitor's doing: the ride stays away while it lasts.
    this.#clock.input(now);
    const w = fl.f.weight(fl.t);
    this.#cur = fl.f.sample(fl.t);
    this.#goal = { ...this.#cur };
    this.#roll = this.#rollGoal = fl.roll * (1 - w);
    this.#setFov(fl.fov + (USER_FOV - fl.fov) * w);
    this.#place();
    if (fl.f.done(fl.t)) {
      this.#flight = null;
      this.onFlight("arrived");
    }
  }

  #setFov(fov: number): void {
    this.#fovGoal = fov;
    if (this.camera.fov === fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Stops a flight where it is: the camera holds that pose. */
  #stopFlight(): void {
    if (!this.#flight) return;
    this.#flight = null;
    this.#goal = { ...this.#cur };
    this.#fovGoal = USER_FOV;
    this.onFlight("stopped");
  }

  /** Starts the glide onto the ride from wherever the camera is now. */
  #startGlide(): void {
    this.camera.updateMatrixWorld();
    this.#from.pos.copy(this.camera.position);
    this.camera.getWorldDirection(this.#from.dir);
    this.#from.fov = this.camera.fov;
    this.#from.roll = this.#roll;
    const f = this.#ride.sample();
    // Further to go, a longer glide, so its peak acceleration (5.77·gap/T² for a smootherstep) stays near 3.
    const gap = this.#from.pos.distanceTo(this.#tmp.set(f.pos.x, f.pos.y, f.pos.z));
    this.#glideS = clamp(Math.sqrt(2 * gap), HANDBACK_S, 24);
    this.#glide = 0;
  }

  /**
   * Carries the camera on the ride car: exactly on the track once the glide
   * onto it is done. Nothing here damps towards a moving goal (that lags by
   * a frame-rate-dependent amount and wobbles when frames are uneven): the
   * track itself is smooth, and the glide is a function of time.
   */
  #follow(f: RideFrame, dt: number): void {
    const cam = this.camera;
    this.#glide = Math.min(1, this.#glide + dt / this.#glideS);
    const w = smoother(this.#glide);
    const pos = this.#tmp.set(f.pos.x, f.pos.y, f.pos.z);
    const dir = this.#dir.set(f.look.x - f.pos.x, f.look.y - f.pos.y, f.look.z - f.pos.z).normalize();
    let fov = f.fov;
    let roll = f.roll;
    if (w < 1) {
      pos.lerpVectors(this.#from.pos, pos, w);
      // The look turns the short way round, at the blend's pace.
      dir.lerpVectors(this.#from.dir, dir, w);
      if (dir.lengthSq() < 1e-6) dir.set(f.look.x - f.pos.x, 0, f.look.z - f.pos.z);
      dir.normalize();
      fov = this.#from.fov + (fov - this.#from.fov) * w;
      roll = this.#from.roll + (roll - this.#from.roll) * w;
    }
    cam.position.set(pos.x, Math.max(this.#lim.heightMin, pos.y), pos.z);
    const d = f.pose.distance;
    const c = this.#cur;
    c.tx = pos.x + dir.x * d;
    c.ty = pos.y + dir.y * d;
    c.tz = pos.z + dir.z * d;
    c.distance = d;
    c.polar = Math.acos(clamp(-dir.y, -1, 1));
    c.yaw = Math.atan2(-dir.x, -dir.z);
    this.#goal.tx = c.tx;
    this.#goal.ty = c.ty;
    this.#goal.tz = c.tz;
    this.#goal.distance = c.distance;
    this.#goal.polar = c.polar;
    this.#goal.yaw = c.yaw;
    cam.lookAt(c.tx, c.ty, c.tz);
    this.#roll = this.#rollGoal = roll;
    if (roll) cam.rotateZ(roll);
    if (Math.abs(cam.fov - fov) > 1e-3) {
      cam.fov = this.#fovGoal = fov;
      cam.updateProjectionMatrix();
    }
    this.#changed = true;
  }

  #place(): void {
    const c = cameraOf(this.#cur);
    // Never under the ground, whatever the easing does in between.
    this.camera.position.set(c.x, Math.max(this.#lim.heightMin, c.y), c.z);
    this.camera.lookAt(this.#cur.tx, this.#cur.ty, this.#cur.tz);
    // The ride car banks into its turns.
    if (this.#roll) this.camera.rotateZ(this.#roll);
    this.#changed = true;
  }

  /** Input takes the camera at once: from wherever the ride had it, inside the visitor's limits. */
  #input(): void {
    this.#stopFlight();
    if (this.#clock.attracting) this.#goal = contain(this.#cur, this.#lim);
    this.#clock.input(performance.now());
    this.#lambda = FOLLOW;
  }

  #release(): void {
    this.#held.clear();
    this.#fast = false;
  }

  #onKey(e: KeyboardEvent, down: boolean): void {
    if (e.key === "Shift") this.#fast = down;
    if (!down) {
      this.#held.delete(e.code);
      return;
    }
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    this.#fast = e.shiftKey;
    if (e.code === "Home") {
      e.preventDefault();
      this.tour();
      return;
    }
    if (!CAMERA_KEYS.has(e.code)) return;
    e.preventDefault();
    this.#input();
    this.#held.add(e.code);
  }

  /** World units per screen pixel at the orbit point. */
  #perPixel(): number {
    const h = Math.max(1, this.#dom.clientHeight);
    return (2 * this.#goal.distance * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
  }

  /** Grabs the ground: the city follows the pointer. */
  #panBy(dx: number, dy: number): void {
    const k = this.#perPixel();
    const a = groundAxes(this.#goal.yaw);
    const fwd = dy * (k / Math.max(0.35, Math.cos(this.#goal.polar)));
    this.#goal = pan(this.#goal, -a.rx * dx * k + a.fx * fwd, -a.rz * dx * k + a.fz * fwd, this.#lim);
  }

  #groundAt(clientX: number, clientY: number): { x: number; z: number } | undefined {
    const r = this.#dom.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return undefined;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    return hit ? { x: hit.x, z: hit.z } : undefined;
  }

  #onDown(e: PointerEvent): void {
    this.#keyEl?.focus({ preventScroll: true });
    this.#input();
    this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.#dom.setPointerCapture?.(e.pointerId);
    this.#drag = e.button === 2 || e.ctrlKey || e.altKey ? "rotate" : e.button === 0 ? "pan" : null;
    this.#gesture = this.#pointers.size === 2 ? this.#twoFingers() : null;
  }

  #twoFingers(): { cx: number; cy: number; dist: number; angle: number } | null {
    const [a, b] = [...this.#pointers.values()];
    if (!a || !b) return null;
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  #onMove(e: PointerEvent): void {
    const p = this.#pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!dx && !dy) return;
    this.#input();
    if (this.#pointers.size >= 2) {
      const g = this.#twoFingers();
      const was = this.#gesture;
      this.#gesture = g;
      if (!g || !was) return;
      this.#panBy(g.cx - was.cx, g.cy - was.cy);
      let turn = g.angle - was.angle;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      this.#goal = rotate(this.#goal, turn, 0, this.#lim);
      if (g.dist > 1 && was.dist > 1) this.#goal = zoom(this.#goal, was.dist / g.dist, this.#lim, this.#groundAt(g.cx, g.cy));
      return;
    }
    if (this.#drag === "pan") this.#panBy(dx, dy);
    else if (this.#drag === "rotate") this.#goal = rotate(this.#goal, -dx * YAW_PER_PX, -dy * TILT_PER_PX, this.#lim);
  }

  #onUp(e: PointerEvent): void {
    this.#pointers.delete(e.pointerId);
    this.#gesture = this.#pointers.size === 2 ? this.#twoFingers() : null;
    if (!this.#pointers.size) this.#drag = null;
  }

  #onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.#input();
    // Lines and pages to pixels, roughly.
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    const factor = Math.exp(dy * (e.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM));
    this.#goal = zoom(this.#goal, factor, this.#lim, this.#groundAt(e.clientX, e.clientY));
  }
}
