// Everything the art direction may still change, in one place: the palette,
// the fog, the depth layers and the silhouette proportions. The generators
// read only from here, so a new palette or shape language is an edit to this
// file (docs/city/art-direction.md, "Palette" and "Shape language").
//
// Current palette: three colour families. Sky and fog are green-gold toward
// the moon and teal away from it, everything solid is a dark blue-grey
// silhouette, and only gaslight, windows, the moon and lanterns shine.

import { Color } from "three";
import { hash } from "../../rand";

export const P = {
  skyTop: "#07131c",
  skyMid: "#173a3c",
  hazeCool: "#2f5a58",
  hazeWarm: "#b9b56a",
  moonGlow: "#f1e3a0",
  moon: "#fff7d6",
  roofs: ["#1b2931", "#22323a", "#1a262d", "#263338"],
  walls: ["#1b222b", "#232831", "#2b262c", "#30282a", "#262b2a", "#1f2a2e", "#352b28"],
  stone: "#3a4648",
  trim: "#4a5552",
  iron: "#0b0e11",
  ground: "#141b1f",
  street: "#1b2326",
  quay: "#26302f",
  pots: "#3b2a26",
  win: ["#ffb347", "#ff9d3c", "#ffc867", "#ffd98a", "#ff8a2e"],
  seaGlass: "#7fe6c4",
  darkGlass: "#1d3238",
  gaslight: "#ffae45",
  furnace: "#ff6a2a",
  coat: "#07090b",
  haze: "#4f6a5c",
} as const;

export const pickOf = <T>(list: readonly T[], u: number): T => list[Math.min(list.length - 1, Math.floor(u * list.length))] as T;

/**
 * A bot's lantern colour: stable per bot id. Hues avoid the gaslight band
 * (orange to gold), so a lantern never reads as a street lamp, and are
 * fully saturated, so it is the most saturated thing near its figure.
 */
export function botColor(bot: string): Color {
  const h = hash(bot);
  // 80°..340°: lime, green, sea-glass, cyan, blue, violet, magenta, rose.
  const hue = 80 + ((h >>> 3) % 260);
  return new Color().setHSL(hue / 360, 1, 0.6);
}

/** Fog, in world units (see atmo.ts for the model). */
export const FOG = {
  /** Clear air around the camera. */
  start: 30,
  /** Distance fog per unit. */
  density: 0.0019,
  /** Extra fog at water level, thinning with height. */
  heightDensity: 0.012,
  heightFalloff: 0.11,
} as const;

/** Look units per style-frame unit: the city is drawn at half the frames' scale. */
export const K = 0.5;

/** Silhouette proportions of the houses. */
export const SHAPE = {
  /** Storey height. */
  floor: 3.1 * K,
  /** Frontage and depth of a terrace house. */
  width: [5.2 * K, 8.6 * K],
  depth: [9 * K, 11.5 * K],
  /** Lean (shear per unit height) and twist, radians. */
  lean: 0.035,
  twist: 0.03,
  /** Share of gable, then mansard; the rest are hipped. */
  gable: 0.62,
  mansard: 0.24,
  /** Roof pitch as a share of the depth. */
  pitch: [0.55, 0.8],
  chimney: [1.1, 2.3],
} as const;

/**
 * The depth structure: the city recedes in layers like flats on a stage,
 * each further one taller (forced perspective), lighter toward the haze, and
 * separated from the next by a bank of fog. `offset` is the distance of a
 * layer's first row from the river's edge; near layers are full houses,
 * far ones are cut-out skyline flats.
 */
export const LAYERS = [
  { offset: 4, rows: 3, spacing: 10.5, floors: [3, 4.8], kind: "houses", haze: 0 },
  { offset: 37, rows: 2, spacing: 12, floors: [3.4, 5.6], kind: "houses", haze: 0.05 },
  { offset: 72, rows: 2, spacing: 14, floors: [4, 6.5], kind: "flat", haze: 0.12 },
  { offset: 118, rows: 2, spacing: 20, floors: [5, 8], kind: "flat", haze: 0.22 },
  { offset: 175, rows: 2, spacing: 26, floors: [6, 10], kind: "flat", haze: 0.36 },
  { offset: 250, rows: 1, spacing: 0, floors: [8, 13], kind: "flat", haze: 0.5 },
] as const;

/** Fog banks between layers: opacity and height of the cards. */
export const FOG_BANKS = { opacity: [0.08, 0.18], height: [4, 9] } as const;
