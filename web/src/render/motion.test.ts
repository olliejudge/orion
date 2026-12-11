import { afterEach, describe, expect, it, vi } from "vitest";
import { BREATHE_FOR_MS, BREATH_MS, BreathClock, STATIC_FLASH_ALPHA, changesData, motionPolicy, watchReducedMotion } from "./motion";

describe("motionPolicy", () => {
  it("animates by default: springs move, the merge shimmer pulses and grows", () => {
    const m = motionPolicy(false);
    expect(m.snap).toBe(false);
    expect(m.shimmer(0)).toEqual({ alpha: 0, scale: 1 });
    expect(m.shimmer(0.5).alpha).toBeCloseTo(0.55);
    expect(m.shimmer(0.5).scale).toBeCloseTo(1.125);
  });

  it("with reduced motion: springs snap and the shimmer is a static, brief highlight", () => {
    const m = motionPolicy(true);
    expect(m.snap).toBe(true);
    for (const p of [0, 0.3, 0.99]) expect(m.shimmer(p)).toEqual({ alpha: STATIC_FLASH_ALPHA, scale: 1 });
    expect(m.fades).toBe(true);
  });

  it("with software WebGL: one frame per change, so nothing animates and labels appear at once", () => {
    const m = motionPolicy(false, true);
    expect(m.snap).toBe(true);
    expect(m.breathes).toBe(false);
    expect(m.breath(600)).toEqual({ alpha: 1, scale: 1 });
    expect(m.ping(0.2)).toBeNull();
    expect(m.shimmer(0.3)).toEqual({ alpha: STATIC_FLASH_ALPHA, scale: 1 });
    expect(m.fades).toBe(false);
    expect(motionPolicy(false).fades).toBe(true);
  });
});

describe("live glow and ping", () => {
  it("a live glow breathes: dim and full size between breaths, full and swollen mid-breath", () => {
    const m = motionPolicy(false);
    expect(m.breathes).toBe(true);
    expect(m.breath(0).alpha).toBeCloseTo(0.55);
    expect(m.breath(0).scale).toBeCloseTo(1);
    expect(m.breath(BREATH_MS / 2).alpha).toBeCloseTo(1);
    expect(m.breath(BREATH_MS / 2).scale).toBeCloseTo(1.1);
    expect(m.breath(BREATH_MS).alpha).toBeCloseTo(m.breath(0).alpha);
  });

  it("a ping rings out from the bubble and fades to nothing", () => {
    const m = motionPolicy(false);
    expect(m.ping(0)).toEqual({ alpha: 0.8, scale: 1 });
    const mid = m.ping(0.5)!;
    expect(mid.alpha).toBeGreaterThan(0);
    expect(mid.scale).toBeGreaterThan(1.5);
    expect(m.ping(1)!.alpha).toBeCloseTo(0);
    expect(m.ping(1)!.scale).toBeCloseTo(2.6);
  });

  it("with reduced motion the glow holds still and there is no ping", () => {
    const m = motionPolicy(true);
    expect(m.breathes).toBe(false);
    for (const t of [0, 600, 1200]) expect(m.breath(t)).toEqual({ alpha: 1, scale: 1 });
    expect(m.ping(0.2)).toBeNull();
  });
});

describe("watchReducedMotion", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports the current preference and later changes, until stopped", () => {
    let listener: ((e: { matches: boolean }) => void) | null = null;
    const mql = {
      matches: true,
      addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => (listener = fn),
      removeEventListener: () => (listener = null),
    };
    vi.stubGlobal("matchMedia", (q: string) => (q === "(prefers-reduced-motion: reduce)" ? mql : null));
    const seen: boolean[] = [];
    const stop = watchReducedMotion((r) => seen.push(r));
    listener!({ matches: false });
    stop();
    expect(seen).toEqual([true, false]);
    expect(listener).toBeNull();
  });

  it("assumes full motion where matchMedia is unavailable", () => {
    vi.stubGlobal("matchMedia", undefined);
    const seen: boolean[] = [];
    watchReducedMotion((r) => seen.push(r))();
    expect(seen).toEqual([false]);
  });
});

describe("BreathClock", () => {
  it("holds glows still until the data changes", () => {
    const c = new BreathClock();
    expect(c.active(10_000)).toBe(false);
    // Held at a breath's peak: full glow.
    expect(motionPolicy(false).breath(c.at(10_000))).toEqual({ alpha: 1, scale: 1.1 });
  });

  it("breathes for a bounded time after a change, then holds at a peak", () => {
    const c = new BreathClock();
    c.poke(10_000);
    expect(c.active(10_000)).toBe(true);
    expect(c.at(11_000)).toBe(11_000);
    const end = 10_000 + BREATHE_FOR_MS + BREATH_MS; // the window, rounded up to the next peak
    expect(c.active(end)).toBe(false);
    const held = motionPolicy(false).breath(c.at(end));
    expect(held.alpha).toBeCloseTo(1);
    expect(held.scale).toBeCloseTo(1.1);
    expect(c.at(end + 60_000)).toBe(c.at(end));
  });
});

describe("changesData", () => {
  it("is true for snapshots and patches that change what the map shows, not for relayouts or activity alone", () => {
    expect(changesData({ kind: "snapshot" })).toBe(true);
    expect(changesData({ kind: "patch", patch: { overlays: {} } })).toBe(true);
    expect(changesData({ kind: "patch", patch: { base: {} } })).toBe(true);
    expect(changesData({ kind: "patch" })).toBe(false);
    expect(changesData({ kind: "patch", patch: {} })).toBe(false);
  });
});
