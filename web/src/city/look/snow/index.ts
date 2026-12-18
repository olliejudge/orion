// The snowy theme: falling snow (flakes.ts) and settled snow (settled.ts),
// switched by one setting (state.ts) and faded in and out over a second and
// a half, without rebuilding the city.
//
// The view owns one Snow: it adds `snow.object` to its scene once, calls
// `attach` after every look build (the look's materials are new then), and
// `update` every frame. Falling snow costs one draw call (the reflections
// don't see it); settled snow costs none, because it patches the look's own
// materials. Nothing is patched until snow is first switched on.

import type { Object3D, PerspectiveCamera } from "three";
import type { CityLayout } from "../../plan/streets";
import type { Tier } from "../../view/tier";
import { Flakes, FLAKES } from "./flakes";
import { lampMap, patchLook, snowUniforms } from "./settled";
import type { SnowSetting } from "./state";

export { snow, SnowSetting, initialSnow, inSeason } from "./state";
export { patchSnow, patchLook, snowUniforms } from "./settled";

/** Seconds a switch takes to fade. */
export const FADE_S = 1.5;

export interface SnowOptions {
  /** prefers-reduced-motion: settled snow only, nothing falls. */
  reducedMotion?: boolean;
  /** Jump straight to the setting (screenshots). */
  instant?: boolean;
}

export class Snow {
  readonly #flakes = new Flakes(FLAKES.high);
  readonly #opts: SnowOptions;
  readonly #unsubscribe: () => void;
  #target = 0;
  #amount = 0;
  #root: Object3D | null = null;
  #layout: CityLayout | null = null;
  #tier: Tier = "low";
  #patchedRoot: Object3D | null = null;
  #lamps: readonly { x: number; z: number }[] | undefined;
  #lampKey: object | null = null;

  constructor(setting: SnowSetting, opts: SnowOptions = {}) {
    this.#opts = opts;
    this.#flakes.points.visible = false;
    this.#unsubscribe = setting.subscribe((on) => {
      this.#target = on ? 1 : 0;
      if (opts.instant) this.#amount = this.#target;
      if (on) this.#patch();
    });
  }

  /** The falling snow, to add to the scene once. */
  get object(): Object3D {
    return this.#flakes.points;
  }

  /** How much snow there is now (0..1), mid-fade included. */
  get amount(): number {
    return this.#amount;
  }

  /**
   * After each look build: the look's materials are new, so patch them (when
   * snow is or was on). `lamps` is the look's lamp feet (CityScene.lampFeet).
   */
  attach(root: Object3D, layout: CityLayout, tier: Tier, lamps?: readonly { x: number; z: number }[]): void {
    this.#root = root;
    this.#lamps = lamps;
    this.#layout = layout;
    this.#tier = tier;
    this.#flakes.setTier(tier);
    if (this.#target > 0 || this.#amount > 0) this.#patch();
  }

  update(dt: number, camera: PerspectiveCamera, viewportHeight: number): void {
    const step = dt / FADE_S;
    this.#amount = this.#target > this.#amount ? Math.min(this.#target, this.#amount + step) : Math.max(this.#target, this.#amount - step);
    const eased = this.#amount * this.#amount * (3 - 2 * this.#amount);
    snowUniforms.uSnow.value = eased;
    const hidden = typeof document !== "undefined" && document.hidden;
    const falling = eased > 0 && !this.#opts.reducedMotion && !hidden;
    this.#flakes.points.visible = falling;
    if (falling) this.#flakes.update(dt, camera, viewportHeight, eased);
  }

  dispose(): void {
    this.#unsubscribe();
    this.#flakes.dispose();
  }

  #patch(): void {
    const root = this.#root;
    const layout = this.#layout;
    if (!root || !layout || this.#patchedRoot === root) return;
    this.#patchedRoot = root;
    const lampKey = this.#lamps ?? layout;
    if (this.#lampKey !== lampKey) {
      this.#lampKey = lampKey;
      const { texture, rect } = lampMap(layout, 5.5, this.#lamps);
      snowUniforms.uSnowLamps.value.dispose();
      snowUniforms.uSnowLamps.value = texture;
      snowUniforms.uSnowLampRect.value.copy(rect);
    }
    patchLook(root, this.#tier === "high");
  }
}
