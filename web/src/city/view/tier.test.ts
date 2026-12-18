import { describe, expect, it } from "vitest";
import { pickTier, QualityGovernor } from "./tier";

describe("pickTier", () => {
  it("starts low on software WebGL, high on a GPU, and obeys ?tier=", () => {
    expect(pickTier("", () => true)).toEqual({ tier: "low", forced: false });
    expect(pickTier("", () => false)).toEqual({ tier: "high", forced: false });
    expect(pickTier("?tier=mid", () => true)).toEqual({ tier: "mid", forced: true });
  });
});

describe("QualityGovernor", () => {
  it("steps down when frames are over budget and never climbs back", () => {
    const g = new QualityGovernor("high");
    let changed = null;
    for (let i = 0; i < 90; i++) changed = g.sample(30) ?? changed;
    expect(changed).toBe("mid");
    for (let i = 0; i < 90 * 20; i++) g.sample(4);
    expect(g.tier).toBe("mid");
  });

  it("reacts within seconds when frames are very slow", () => {
    const g = new QualityGovernor("high");
    let changed = null;
    for (let i = 0; i < 5; i++) changed = g.sample(1500) ?? changed;
    expect(changed).toBe("mid");
  });

  it("steps up after a long calm stretch", () => {
    const g = new QualityGovernor("low");
    for (let i = 0; i < 90 * 8; i++) g.sample(10);
    expect(g.tier).toBe("mid");
  });
});
