// Everything the art direction may still change, in one place: the palette,
// the fog, the depth staging and the shape language (docs/city/art-direction.md,
// round 3: "a crooked blue city built as a stage set"). The generators read
// only from here.
//
// Every solid is a blue, and its blue is its depth layer: six steps from ink
// at the front to cold haze at the back. Warm light (gaslight and windows) is
// the only warm colour; agent lanterns use black-light colours nothing else
// may use; the ghost-light is the one uncanny accent.

import { Color } from "three";
import { hash } from "../../rand";

/** The depth ladder, front to back: ink, midnight, indigo, slate blue, moonlit cobalt, cold haze. */
export const LADDER = ["#03050c", "#0a1024", "#131c3a", "#1d2c55", "#2c4273", "#44689c"] as const;
export type Layer = 0 | 1 | 2 | 3 | 4 | 5;

/** A tone within a layer: walls 0.8–1.25, roofs 1.3–1.7, trim 1.9. */
export function tone(layer: number, k: number): Color {
  return new Color(LADDER[Math.max(0, Math.min(5, Math.round(layer)))] ?? LADDER[0]).multiplyScalar(k);
}

export const P = {
  skyTop: "#040716",
  skyMid: "#0d1a3f",
  hazeCool: "#1d3766",
  hazeWarm: "#7fb6de",
  moonGlow: "#bfe2f5",
  moon: "#eef8ff",
  moonlight: "#a9cbff",
  fill: "#4468b8",
  iron: "#03050c",
  ground: "#0b1226",
  street: "#0e1630",
  quay: "#141f3d",
  stone: "#26365c",
  trim: "#34497a",
  win: ["#ffb347", "#ff9d3c", "#ffc867", "#ffd98a", "#ff8a2e"],
  darkGlass: "#0c1836",
  gaslight: "#ffb04a",
  furnace: "#ff6a2a",
  ghost: "#dff4ff",
  coat: "#020308",
  mist: "#5f8fc6",
  sail: ["#6c7fa6", "#6f82ad", "#5d709c"],
  /** Black-light lantern colours, one per bot. Nothing else in the city may use them. */
  bots: ["#ff4fa3", "#b6ff3a", "#4df3ff", "#fff04a", "#c08cff"],
  /** Status marks: waiting on a person, and stuck. */
  waiting: "#ffb04a",
  stuck: "#ff3b3b",
  /** A wait on something other than the owner (CI, a review, a bot): a quiet mist blue. */
  quietWait: "#8fa6cc",
} as const;

export const pickOf = <T>(list: readonly T[], u: number): T => list[Math.min(list.length - 1, Math.floor(u * list.length))] as T;

let botOrder: string[] = [];

/** Fixes which bot gets which lantern colour: the first five (sorted) get the five colours. */
export function setBots(ids: Iterable<string>): void {
  botOrder = [...new Set(ids)].sort();
}

/**
 * A bot's lantern colour. The first five bots get the five black-light
 * colours; beyond that colours repeat at a different brightness, so two bots
 * in the same colour still differ.
 */
export function botColor(bot: string): Color {
  let i = botOrder.indexOf(bot);
  if (i < 0) i = hash(bot) % 15;
  const n = P.bots.length;
  const c = new Color(P.bots[i % n] ?? P.bots[0]);
  const round = Math.floor(i / n) % 3;
  return round === 0 ? c : round === 1 ? c.lerp(new Color("#ffffff"), 0.35) : c.multiplyScalar(0.7);
}

/** Fog, in world units (see atmo.ts for the model). */
export const FOG = {
  /** Clear air around the camera. */
  start: 35,
  /** Distance fog per unit. */
  density: 0.0026,
  /** Extra fog at water level, thinning with height. */
  heightDensity: 0.017,
  heightFalloff: 0.1,
  /** Height above which the air is clear (the distance fog counts only the ray below it). */
  top: 48,
} as const;

/** The mist bank at the set's rim (atmo.ts, rimMist). */
export const RIM = {
  /** How far past the dressed set the mist takes to close in, in world units. */
  depth: 50,
  /** Farthest distance outside the set the rim's map records. */
  range: 160,
  /** How high the bank stands above the water (thinning from a third of this). */
  height: 16,
  /** The mist's colour away from the moon (written raw, like the sky). */
  color: "#5a6f8f",
} as const;

/** Look units per style-frame unit: the city is drawn at half the frames' scale. */
export const K = 0.5;

/** The shape language, as numbers (art direction, "Shape language"). */
export const SHAPE = {
  /** Storey height. */
  floor: 3.1 * K,
  /** Frontage and depth of a house: tall and thin. */
  width: [3.8 * K, 6.6 * K],
  depth: [7.5 * K, 9.5 * K],
  floors: [4, 7],
  /** Walls widen toward the top by up to this share. */
  topHeavy: [0.92, 1.22],
  /** Sideways and forward lean (shear per unit height). */
  lean: 0.1,
  leanForward: 0.04,
  twist: 0.05,
  /** Shares of narrow gable, then witch hat; the rest are mansards. */
  gable: 0.55,
  witch: 0.3,
  /** Roof height. */
  roof: [5.5 * K, 11 * K],
  /** Chimneys: two sections, kinked. */
  chimney: [2.5 * K, 5 * K],
  kink: 0.16,
  /** Windows: tall, narrow, never straight. */
  window: [0.85 * K, 1.95 * K],
  windowTilt: 0.07,
} as const;

/**
 * Depth staging, in world units from the river's centre line (the frames'
 * metres times K). Rows step back from the river; each is one layer of the
 * ladder; mist stands in every gap.
 */
export const STAGE = {
  /** Built rows on the north bank: distance from the river's centre, layer, floors. */
  rows: [
    { z: 29, layer: 1, floors: [3, 5] },
    { z: 40, layer: 1, floors: [3.3, 5.6] },
    { z: 52, layer: 2, floors: [3.6, 6.2] },
    { z: 65, layer: 2, floors: [3.9, 6.8] },
    { z: 79, layer: 3, floors: [4.2, 7.4] },
    { z: 93, layer: 3, floors: [4.5, 8] },
  ],
  /** Far rows: house shapes without windows worth counting. */
  far: [
    { z: 111, layer: 4, floors: [5.7, 10.1] },
    { z: 131, layer: 4, floors: [7, 12] },
    { z: 155, layer: 4, floors: [8.7, 14.5] },
  ],
  /** Painted backdrops. */
  backdrops: [
    { z: 186, layer: 4, k: 1.15, height: 42, count: 60 },
    { z: 235, layer: 5, k: 1.0, height: 56, count: 54 },
  ],
  /** Mist scrims: distance, then opacity and tint growing with each step back. */
  scrims: [34.5, 46, 58.5, 72, 86, 102, 121, 143, 170],
  /** The Crooked Hour and the vanishing street that runs up to it. */
  tower: 112,
  street: { near: 46, far: 102, halfWidth: [8.5, 2.3], scale: [1, 0.5] },
  /** The south bank: rows facing the river, all ink. */
  south: [28, 38.5, 49.5],
} as const;

/** Mist scrims: base opacity and height, growing with each step back. */
export const SCRIM = { opacity: [0.06, 0.11], perStep: 0.012, height: [4.5, 8], heightStep: 1.1, tintStep: 0.16 } as const;

/** How many follow spots may stand at once before they merge by neighbourhood. */
export const MAX_SPOTS = 12;
