/**
 * Motion policy for the canvas. With `prefers-reduced-motion: reduce`,
 * springs (nodes and camera) jump straight to their targets, and a merge is
 * marked by a brief static highlight instead of the growing shimmer pulse.
 * Live work's glow breathes, and a fresh touch sends out a ping; with reduced
 * motion the glow holds still and there is no ping. CSS animations are
 * already switched off by theme.css under the same media query.
 *
 * WebGL that runs in software (see gpu.ts) gets the reduced policy too, and
 * labels appear without fading in: there each frame costs 70 ms or more of
 * blocked main thread, so the map draws one frame per change instead of a
 * second or more of animation.
 */

export const STATIC_FLASH_ALPHA = 0.3;
const SHIMMER_PEAK = 0.55;
const SHIMMER_GROWTH = 0.25;
/** One breath of a live glow, ms: slow enough to read as calm activity. */
export const BREATH_MS = 2400;
const BREATH_DIP = 0.45; // the glow's alpha dips to 1 - BREATH_DIP
const BREATH_SWELL = 0.1; // and swells this much past its size
const PING_PEAK = 0.8;
const PING_REACH = 1.6; // the ring travels out to 1 + PING_REACH times the bubble's radius

export interface Motion {
  /** Springs snap to their targets instead of animating. */
  snap: boolean;
  /** The merge flash at shimmer progress p (0..1): its alpha and scale relative to the bubble. */
  shimmer(p: number): { alpha: number; scale: number };
  /** Whether live glows breathe (so the canvas keeps drawing while any is on screen). */
  breathes: boolean;
  /** A live glow at time t (ms): its alpha and size factors. */
  breath(t: number): { alpha: number; scale: number };
  /** A fresh touch's ping at progress p (0..1), as a ring around the bubble; null draws none. */
  ping(p: number): { alpha: number; scale: number } | null;
  /** Labels fade in once placed (false: they appear at once). */
  fades: boolean;
}

const STILL = { alpha: 1, scale: 1 };

/** The motion policy for the reduced-motion preference and for software WebGL (`software`). */
export function motionPolicy(reduced: boolean, software = false): Motion {
  if (reduced || software) {
    return { snap: true, shimmer: () => ({ alpha: STATIC_FLASH_ALPHA, scale: 1 }), breathes: false, breath: () => STILL, ping: () => null, fades: !software };
  }
  return {
    snap: false,
    shimmer: (p) => ({ alpha: SHIMMER_PEAK * Math.sin(Math.PI * p), scale: 1 + SHIMMER_GROWTH * p }),
    breathes: true,
    breath: (t) => {
      const s = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / BREATH_MS); // 0 → 1 → 0 each breath
      return { alpha: 1 - BREATH_DIP * (1 - s), scale: 1 + BREATH_SWELL * s };
    },
    ping: (p) => {
      const e = 1 - (1 - p) ** 3; // fast out, slow settle
      return { alpha: PING_PEAK * (1 - p) ** 1.5, scale: 1 + PING_REACH * e };
    },
    fades: true,
  };
}

const QUERY = "(prefers-reduced-motion: reduce)";

/** Calls `fn` with the current preference now and on every change; returns a stop function. */
export function watchReducedMotion(fn: (reduced: boolean) => void): () => void {
  const mql = typeof matchMedia === "function" ? matchMedia(QUERY) : null;
  if (!mql) {
    fn(false);
    return () => {};
  }
  const onChange = (e: { matches: boolean }): void => fn(e.matches);
  fn(mql.matches);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

/** How long live glows keep breathing after the data last changed, ms: two breaths, then they hold. */
export const BREATHE_FOR_MS = 2 * BREATH_MS;

/**
 * When live glows breathe. A glow only breathes for BREATHE_FOR_MS after a
 * change to the map's data (see `poke`), ending on a full breath, then holds
 * that look so the canvas can stop drawing: a quiet map costs no frames.
 */
export class BreathClock {
  // A breath peaks at every half-odd multiple of BREATH_MS; start held at the first.
  #until = BREATH_MS / 2;

  /** The data changed at `now`: breathe for a while, ending at a peak. */
  poke(now: number): void {
    const end = now + BREATHE_FOR_MS;
    this.#until = Math.ceil((end - BREATH_MS / 2) / BREATH_MS) * BREATH_MS + BREATH_MS / 2;
  }

  /** Whether glows are breathing at `now`. */
  active(now: number): boolean {
    return now < this.#until;
  }

  /** The time to evaluate a breath at: `now` while breathing, else the held peak. */
  at(now: number): number {
    return Math.min(now, this.#until);
  }
}

/** Whether a renderer update carries a change to the map's data (not just a relayout, zoom or resize). */
export function changesData(change: { kind: string; patch?: { overlays?: unknown; base?: unknown; worktrees?: unknown } }): boolean {
  if (change.kind === "snapshot") return true;
  const p = change.patch;
  return p !== undefined && (p.overlays !== undefined || p.base !== undefined || p.worktrees !== undefined);
}

/** Calls `fn` with whether the page is hidden, on every change; returns a stop function. */
export function watchHidden(fn: (hidden: boolean) => void): () => void {
  if (typeof document === "undefined") return () => {};
  const onChange = (): void => fn(document.hidden);
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
