// Seeded randomness. Everything in the city that must look the same on every
// reload (where a neighbourhood sits, which houses it has) draws from these,
// never from Math.random.

/** FNV-1a hash of a string, as an unsigned 32-bit integer. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A hash of a string mapped to [0, 1). */
export function unit(s: string): number {
  return hash(s) / 4294967296;
}

/** A seeded generator (mulberry32). Returns values in [0, 1). */
export type Rng = () => number;

export function rng(seed: number | string): Rng {
  let a = (typeof seed === "string" ? hash(seed) : seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A value in [a, b). */
export function range(r: Rng, a: number, b: number): number {
  return a + r() * (b - a);
}

/** An integer in [a, b]. */
export function int(r: Rng, a: number, b: number): number {
  return a + Math.floor(r() * (b - a + 1));
}

export function pick<T>(r: Rng, items: readonly T[]): T {
  const v = items[Math.floor(r() * items.length)];
  if (v === undefined) throw new Error("pick from an empty list");
  return v;
}
