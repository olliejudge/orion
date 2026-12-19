// The look: everything about how the city appears, behind one interface so
// the art direction can replace it (palette, shapes, lighting) without
// touching layout, simulation, feed or camera. The current look is the
// nocturne (./nocturne); its tunable choices live in nocturne/style.ts.

import type { Camera, DirectionalLight, Object3D, Scene, Vector3, WebGLRenderer } from "three";
import type { EventKind } from "../feed/wire";
import type { CityLayout } from "../plan/streets";
import type { Figure } from "../sim/crowd";
import type { Tier } from "../view/tier";

export interface LookOptions {
  tier: Tier;
  shadows: boolean;
  /** Ambient extras that cost frame time (drifting fog, trails). */
  rich: boolean;
  /** Figures to make room for. */
  capacity: number;
  /** The viewer asked for reduced motion: no flicker, cycles or drifting effects. */
  reducedMotion?: boolean;
}

export interface Moment {
  kind: EventKind;
  /** Index into layout.hoods, when the event is about a project on the map. */
  hood: number | null;
  /** Where the agent is, when there is one. */
  at: Vector3 | null;
  bot: string | null;
}

export interface CityScene {
  root: Object3D;
  moonLight: DirectionalLight;
  /** Every lamp's foot in the city (world x, z), for the snow's gaslight map. */
  lampFeet?: readonly { x: number; z: number }[];
  update(t: number, dt: number, camera: Camera, figures: Iterable<Figure>, viewportHeight: number): void;
  /** Runs before each render (planar reflections). */
  beforeRender?(renderer: WebGLRenderer, scene: Scene, camera: Camera): void;
  /**
   * How busy a neighbourhood is (0..1, its share of lit windows) and the bots
   * working there, whose colours its windows take.
   */
  setActivity(hood: number, ratio: number, bots?: string[]): void;
  /** Every bot in the city, so each keeps its lantern colour for the session. */
  setBots?(ids: string[]): void;
  moment(m: Moment): void;
  lanternOf(f: Figure): Vector3;
  /** World position of a neighbourhood's landmark top. */
  landmarkTop(hood: number): Vector3;
}

export interface CityLook {
  build(layout: CityLayout, opts: LookOptions): CityScene;
}
