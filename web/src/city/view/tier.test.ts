import { describe, expect, it } from "vitest";
import { pickTier, QualityGovernor, rememberTier } from "./tier";

describe("pickTier", () => {
  it("starts low, stays low on software WebGL, and obeys ?tier=", () => {
    localStorage.clear();
    expect(pickTier("", () => true)).toEqual({ tier: "low", forced: false, ceiling: "low" });
    expect(pickTier("", () => false, () => false)).toEqual({ tier: "low", forced: false, ceiling: "high" });
    expect(pickTier("?tier=mid", () => true)).toEqual({ tier: "mid", forced: true, ceiling: "mid" });
  });

  it("keeps a touch-only device on low, even where it settled higher before", () => {
    rememberTier("high");
    expect(pickTier("", () => false, () => true)).toEqual({ tier: "low", forced: false, ceiling: "low" });
    expect(pickTier("?tier=mid", () => false, () => true)).toEqual({ tier: "mid", forced: true, ceiling: "mid" });
    localStorage.clear();
  });

  it("starts where this device settled last time", () => {
    rememberTier("mid");
    expect(pickTier("", () => false, () => false).tier).toBe("mid");
    localStorage.clear();
  });
});

describe("QualityGovernor", () => {
  const second = (g: QualityGovernor, ms: number): string | null => {
    let changed: string | null = null;
    for (let i = 0; i < 60; i++) changed = g.sample(ms, 17) ?? changed;
    return changed;
  };

  it("steps up after a second under 9 ms", () => {
    const g = new QualityGovernor("low");
    expect(second(g, 5)).toBe("mid");
    expect(second(g, 5)).toBe("high");
  });

  it("steps down after two seconds above 20 ms in a row and never climbs back into that tier", () => {
    const g = new QualityGovernor("high");
    expect(second(g, 30)).toBeNull();
    expect(second(g, 30)).toBe("mid");
    expect(second(g, 4)).toBeNull();
    expect(g.tier).toBe("mid");
  });

  it("holds between the thresholds and under its ceiling", () => {
    const g = new QualityGovernor("low", "mid");
    expect(second(g, 14)).toBeNull();
    expect(second(g, 3)).toBe("mid");
    expect(second(g, 3)).toBeNull();
  });

  it("rides out one slow second between fast ones", () => {
    const g = new QualityGovernor("mid", "mid");
    expect(second(g, 30)).toBeNull();
    expect(second(g, 12)).toBeNull();
    expect(second(g, 30)).toBeNull();
    expect(g.tier).toBe("mid");
  });

  it("decides within a few frames when frames are very slow", () => {
    const g = new QualityGovernor("mid");
    let changed = null;
    for (let i = 0; i < 5; i++) changed = g.sample(400, 400) ?? changed;
    expect(changed).toBe("low");
  });
});
