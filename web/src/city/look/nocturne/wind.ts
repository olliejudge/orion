// One wind for the whole city: smoke, fog banks, clouds and their shadows
// all drift with it. It blows from the west (+x), veering a little and
// gusting over minutes; never fast.

/** The wind at time t (seconds): a direction in xz scaled by its strength (about 1). */
export function windAt(t: number, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
  const veer = 0.35 * Math.sin(t * 0.011) + 0.15 * Math.sin(t * 0.037 + 1.7);
  const gust = 0.85 + 0.15 * Math.sin(t * 0.023 + 0.4) * Math.sin(t * 0.061);
  out.x = Math.cos(veer) * gust;
  out.z = Math.sin(veer) * gust * 0.6;
  return out;
}

/** How much of the moon the cloud covers at time t (0 clear .. 1 veiled), slow. */
export function cloudOver(t: number): number {
  const a = Math.sin(t * 0.017 + 0.6) * 0.6 + Math.sin(t * 0.0071 + 2.1) * 0.4;
  return Math.min(1, Math.max(0, 0.45 + 0.75 * a));
}
