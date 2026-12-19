// Rendering tiers and the budgets they are held to (docs/city/art-direction.md,
// "Tiers and budgets"). Every tier draws the same set; higher tiers add
// effects on top.
//
// - low, "Poster": no reflections or post-processing, painted streaks on the
//   water, lower resolution and a capped frame rate. Must hold frame 04.
// - mid, "Lantern": a half-resolution planar reflection of the river, bloom,
//   and a grade with vignette and grain.
// - high, "Nocturne": moon shadows, reflections in the river and the wet
//   streets, bloom, the grade, SMAA.
//
// Every visit starts on the tier this device settled on last time (low the
// first time). A touch-only device (a phone, a tablet without a trackpad)
// stays low: its GPU shares a small power and heat budget, and a fast first
// second there says little about the tenth minute. QualityGovernor then measures the median frame cost over a
// second and steps up below 9 ms or down above 20 ms, so nobody needs strong
// hardware and a strong GPU is not wasted.

import { softwareWebGL } from "../../render/gpu";

export type Tier = "high" | "mid" | "low";
export const TIER_ORDER: readonly Tier[] = ["low", "mid", "high"];

export interface TierSettings {
  shadows: boolean;
  /** Planar reflections: 0 none, 1 the river, 2 the river and the streets. */
  reflections: 0 | 1 | 2;
  bloom: boolean;
  /** Tone map, teal-and-gold grade, vignette and grain as a pass (else CSS vignette and grain). */
  grade: boolean;
  smaa: boolean;
  /** Multiplies devicePixelRatio, capped at maxPixelRatio. */
  resolution: number;
  maxPixelRatio: number;
  /** Frames per second at most; 0 = every animation frame. */
  fpsCap: number;
  /** Ambient extras that cost frame time. */
  rich: boolean;
}

export const TIERS: Record<Tier, TierSettings> = {
  high: { shadows: true, reflections: 2, bloom: true, grade: true, smaa: true, resolution: 1, maxPixelRatio: 2, fpsCap: 0, rich: true },
  mid: { shadows: false, reflections: 1, bloom: true, grade: true, smaa: false, resolution: 1, maxPixelRatio: 1.5, fpsCap: 0, rich: true },
  low: { shadows: false, reflections: 0, bloom: false, grade: false, smaa: false, resolution: 0.55, maxPixelRatio: 1, fpsCap: 10, rich: false },
};

/** What each tier may draw, per frame (checked in budget.test.ts on the demo city). */
export const FRAME_BUDGETS: Record<Tier, { drawCalls: number; triangles: number }> = {
  low: { drawCalls: 150, triangles: 300_000 },
  mid: { drawCalls: 250, triangles: 600_000 },
  high: { drawCalls: 400, triangles: 1_200_000 },
};

/** What the page may download: gzip to the first 3D frame, and in all. */
export const LOAD_BUDGET = { firstFrameGzipBytes: 600 * 1024, totalBytes: 3 * 1024 * 1024 } as const;

/** Frame cost (ms) below which the governor steps up, and above which it steps down. */
export const STEP_UP_MS = 9;
export const STEP_DOWN_MS = 20;

const KEY = "orion.city.tier";

function remembered(): Tier | null {
  try {
    const t = globalThis.localStorage?.getItem(KEY);
    return t === "low" || t === "mid" || t === "high" ? t : null;
  } catch {
    return null;
  }
}

/** Saves the tier this device settled on. */
export function rememberTier(t: Tier): void {
  try {
    globalThis.localStorage?.setItem(KEY, t);
  } catch {
    // Private mode: start low next time.
  }
}

/** A device whose only pointer is a finger: a phone, or a tablet with no trackpad or mouse. */
export function touchOnly(): boolean {
  if (typeof matchMedia !== "function") return false;
  return matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
}

/**
 * `?tier=` forces a tier and turns the governor off. Otherwise: the tier this
 * device settled on last time, or low. Software WebGL and touch-only devices
 * stay low.
 */
export function pickTier(search: string, software: () => boolean = softwareWebGL, mobile: () => boolean = touchOnly): { tier: Tier; forced: boolean; ceiling: Tier } {
  const forced = new URLSearchParams(search).get("tier");
  if (forced === "high" || forced === "mid" || forced === "low") return { tier: forced, forced: true, ceiling: forced };
  if (software() || mobile()) return { tier: "low", forced: false, ceiling: "low" };
  return { tier: remembered() ?? "low", forced: false, ceiling: "high" };
}

/**
 * Collects frame costs and, once a second's worth is in, compares the median
 * with STEP_UP_MS and STEP_DOWN_MS. A tier it steps down from is never tried
 * again this visit.
 */
export class QualityGovernor {
  #samples: number[] = [];
  #spent = 0;
  /** Slow windows in a row: one slow second (a hitch, a burst of work) is not enough to step down. */
  #slow = 0;
  #tier: Tier;
  readonly #ceiling: Tier;
  readonly #banned = new Set<Tier>();

  constructor(tier: Tier, ceiling: Tier = "high") {
    this.#tier = tier;
    this.#ceiling = ceiling;
  }

  get tier(): Tier {
    return this.#tier;
  }

  /**
   * Records one frame: its cost in ms, and the wall time it stands for (ms
   * since the last sample). Returns a new tier when it should change.
   */
  sample(cost: number, wall = cost): Tier | null {
    this.#samples.push(cost);
    this.#spent += wall;
    if (this.#spent < 1000 || this.#samples.length < 5) return null;
    const sorted = [...this.#samples].sort((a, b) => a - b);
    this.#samples = [];
    this.#spent = 0;
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const i = TIER_ORDER.indexOf(this.#tier);
    this.#slow = median > STEP_DOWN_MS ? this.#slow + 1 : 0;
    // Two slow windows in a row, or one so slow there is no doubt.
    if ((this.#slow >= 2 || median > STEP_DOWN_MS * 4) && i > 0) {
      this.#slow = 0;
      this.#banned.add(this.#tier);
      return (this.#tier = TIER_ORDER[i - 1] ?? this.#tier);
    }
    if (this.#slow > 0) return null;
    const up = TIER_ORDER[i + 1];
    if (up && median < STEP_UP_MS && !this.#banned.has(up) && TIER_ORDER.indexOf(up) <= TIER_ORDER.indexOf(this.#ceiling)) return (this.#tier = up);
    return null;
  }
}
