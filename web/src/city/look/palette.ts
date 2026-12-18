// The placeholder look's colours (docs/city/art-direction.md, "Palette").
// The look is meant to be replaced; keep colour choices here.

import { Color } from "three";
import { hash } from "../rand";

export const PALETTE = {
  skyTop: 0x070b1c,
  skyMid: 0x16284a,
  fog: 0x2b4a5e,
  haze: 0x6f9a94,
  moon: 0xf4eecb,
  moonLight: 0x9db9ee,
  hemiSky: 0x5b78b0,
  hemiGround: 0x0a0d18,
  roofs: [0x161c2b, 0x1b2434, 0x231d2c],
  walls: [0x2b2433, 0x3a2e3a, 0x413845, 0x4a3a3a],
  stone: 0x3a4658,
  stoneLight: 0x4a5870,
  ground: 0x121824,
  street: 0x232d40,
  river: 0x163a50,
  gas: 0xff9a3a,
  window: 0xffa733,
  furnace: 0xff6a2a,
  seaGlass: 0x7fe6c4,
  coat: 0x1a2030,
  smoke: 0x5d6f86,
  wood: 0x2a2224,
  iron: 0x1c2230,
} as const;

const LANTERNS = [0x7fe6c4, 0xff8fb0, 0xffd76b, 0x9fb8ff, 0xc79bff];

/** A bot's lantern colour: stable per bot id, distinct enough across ~20 bots. */
export function botColor(bot: string): Color {
  const h = hash(bot);
  if (h % 4 === 0) return new Color(LANTERNS[(h >>> 3) % LANTERNS.length] ?? LANTERNS[0]);
  return new Color().setHSL(((h >>> 5) % 360) / 360, 0.85, 0.72);
}
