// Window light (windows.ts): few panes lit and unevenly, a busy
// neighbourhood lit more than an idle one.

import { Color, InstancedMesh, type Object3D, type ShaderMaterial } from "three";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../feed/testing";
import { planCity } from "../../plan/layout";
import { buildLayout } from "../../plan/streets";
import { nocturneLook } from ".";

function litShare(root: Object3D): { lit: number; all: number } {
  let lit = 0;
  let all = 0;
  const c = new Color();
  root.traverse((o) => {
    if (!(o instanceof InstancedMesh) || !(o.material as ShaderMaterial).uniforms?.motion) return;
    for (let i = 0; i < o.count; i++) {
      o.getColorAt(i, c);
      all++;
      if (c.r > 0.1) lit++;
    }
  });
  return { lit, all };
}

describe("window light", () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));

  it("lights only a few panes, and more where the neighbourhoods are busy", () => {
    const scene = nocturneLook.build(layout, { tier: "low", shadows: false, rich: false, capacity: 64 });
    layout.hoods.forEach((_, i) => scene.setActivity(i, 0.16));
    const idle = litShare(scene.root);
    expect(idle.all).toBeGreaterThan(500);
    expect(idle.lit / idle.all).toBeGreaterThan(0.03);
    expect(idle.lit / idle.all).toBeLessThan(0.25);
    layout.hoods.forEach((_, i) => scene.setActivity(i, 0.85));
    const busy = litShare(scene.root);
    expect(busy.lit).toBeGreaterThan(idle.lit);
  });

  it("is the same city every build", () => {
    const a = litShare(nocturneLook.build(layout, { tier: "low", shadows: false, rich: false, capacity: 64 }).root);
    const b = litShare(nocturneLook.build(layout, { tier: "low", shadows: false, rich: false, capacity: 64 }).root);
    expect(a).toEqual(b);
    // Two whole builds: slow on a loaded runner.
  }, 30_000);
});
