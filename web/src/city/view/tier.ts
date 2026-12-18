// Rendering tiers and the budgets they are held to.
//
// - high: a real GPU. PBR, moon shadows, the post-processing chain (bloom,
//   ambient occlusion, depth of field). The look's design target.
// - mid: a modest laptop GPU. Same scene and materials, no shadows, bloom only.
// - low: software WebGL (render/gpu.ts). No shadows or post-processing,
//   lower resolution, a capped frame rate.
//
// The start tier comes from the GPU probe; after that QualityGovernor moves
// between tiers from measured frame time, so nobody needs strong hardware.

import { softwareWebGL } from "../../render/gpu";

export type Tier = "high" | "mid" | "low";
export const TIER_ORDER: readonly Tier[] = ["low", "mid", "high"];

export interface TierSettings {
  shadows: boolean;
  /** Bloom (and, in high, ambient occlusion and depth of field). */
  bloom: boolean;
  ao: boolean;
  dof: boolean;
  /** Multiplies devicePixelRatio, capped at maxPixelRatio. */
  resolution: number;
  maxPixelRatio: number;
  /** Frames per second at most; 0 = every animation frame. */
  fpsCap: number;
  /** Frame-time budget in ms: above it for a while, the governor steps down. */
  budgetMs: number;
  /** Drifting fog banks, lantern trails, real lamp lights. */
  rich: boolean;
}

export const TIERS: Record<Tier, TierSettings> = {
  high: { shadows: true, bloom: true, ao: true, dof: true, resolution: 1, maxPixelRatio: 2, fpsCap: 0, budgetMs: 16.7, rich: true },
  mid: { shadows: false, bloom: true, ao: false, dof: false, resolution: 1, maxPixelRatio: 1.5, fpsCap: 0, budgetMs: 16.7, rich: true },
  low: { shadows: false, bloom: false, ao: false, dof: false, resolution: 0.55, maxPixelRatio: 1, fpsCap: 10, budgetMs: 90, rich: false },
};

/** `?tier=` forces a tier (and turns the governor off); otherwise the GPU probe picks the start. */
export function pickTier(search: string, software: () => boolean = softwareWebGL): { tier: Tier; forced: boolean } {
  const forced = new URLSearchParams(search).get("tier");
  if (forced === "high" || forced === "mid" || forced === "low") return { tier: forced, forced: true };
  return { tier: software() ? "low" : "high", forced: false };
}

/**
 * Watches frame times and asks for a lower tier when the current one is over
 * budget (median of the last 90 frames, or of the last 3 s when frames are
 * that slow, above budget × 1.25), or for one step
 * up when it has been far under budget for a long time. It never climbs
 * back into a tier it has already left for being slow.
 */
export class QualityGovernor {
  #samples: number[] = [];
  #tier: Tier;
  #banned = new Set<Tier>();
  #calm = 0;
  #spent = 0;

  constructor(tier: Tier) {
    this.#tier = tier;
  }

  get tier(): Tier {
    return this.#tier;
  }

  /** Records one frame's CPU+GPU time (ms between frames). Returns a new tier when it should change. */
  sample(ms: number): Tier | null {
    this.#samples.push(ms);
    this.#spent += ms;
    if (this.#samples.length < 90 && !(this.#spent >= 3000 && this.#samples.length >= 5)) return null;
    this.#spent = 0;
    const sorted = [...this.#samples].sort((a, b) => a - b);
    this.#samples = [];
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const budget = TIERS[this.#tier].budgetMs;
    const i = TIER_ORDER.indexOf(this.#tier);
    if (median > budget * 1.25 && i > 0) {
      this.#banned.add(this.#tier);
      this.#calm = 0;
      return (this.#tier = TIER_ORDER[i - 1] ?? this.#tier);
    }
    const up = TIER_ORDER[i + 1];
    if (up && median < budget * 0.5) {
      if (++this.#calm >= 8 && !this.#banned.has(up)) {
        this.#calm = 0;
        return (this.#tier = up);
      }
    } else this.#calm = 0;
    return null;
  }
}
