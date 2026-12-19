// Lamps never flood the frame: no lamp head comes up close or big on screen
// along the attract ride or in the street shot, and the materials hold any
// lit surface or halo that does under the bloom threshold.

import { BufferAttribute, Mesh, ShaderLib, Vector3, type WebGLProgramParametersWithUniforms } from "three";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../feed/testing";
import { planCity } from "../../plan/layout";
import { buildLayout } from "../../plan/streets";
import { shotFor } from "../../view/camera";
import { Ride } from "../../view/ride";
import { nocturneLook } from "./index";
import { LIT_BIG, LIT_CAP, litMaterial } from "./sprites";

describe("lamp glare", () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));
  const scene = nocturneLook.build(layout, { tier: "high", shadows: false, rich: true, capacity: 64 });

  it("keeps lamp heads and lit landmark tops small on screen along the whole ride and in the street shot", () => {
    // Every lit piece's corners and radius; lamp-sized ones (a lantern box, a lamp head) apart.
    const heads: { p: Vector3; r: number }[] = [];
    const big: { p: Vector3; r: number }[] = [];
    scene.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const r = o.geometry.getAttribute("litR") as BufferAttribute | undefined;
      if (!r) return;
      const p = o.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i += 3) (r.getX(i) < 0.5 ? heads : big).push({ p: new Vector3(p.getX(i), p.getY(i), p.getZ(i)), r: r.getX(i) });
    });
    expect(heads.length).toBeGreaterThan(100);
    const ride = new Ride(layout);
    const street = shotFor("street", layout, 0);
    const eyes: { at: Vector3; look: Vector3 }[] = [{ at: street.position, look: street.target }];
    for (let i = 0; i < 1500; i++) {
      const f = ride.frame(i / 1500);
      eyes.push({ at: new Vector3(f.pos.x, f.pos.y, f.pos.z), look: new Vector3(f.look.x, f.look.y, f.look.z) });
    }
    const axis = new Vector3();
    const to = new Vector3();
    const worst = (pieces: { p: Vector3; r: number }[], within = Infinity): number => {
      let w = 0;
      for (const e of eyes) {
        axis.subVectors(e.look, e.at).normalize();
        for (const h of pieces) {
          if (Math.abs(h.p.x - e.at.x) + Math.abs(h.p.z - e.at.z) > 60) continue;
          const d = to.subVectors(h.p, e.at).length();
          // Only what is in view: within 50 degrees of where the eye looks.
          if (d > within || to.dot(axis) < d * Math.cos((50 * Math.PI) / 180)) continue;
          w = Math.max(w, h.r / Math.max(0.1, d));
        }
      }
      return w;
    };
    // A lamp head stays under the size at which the lit material starts to
    // hold it back. A lantern room or lit door in the foreground (within 25
    // units; a scene's lit subject is framed from further off) stays under
    // the size at which it is held right under the bloom threshold.
    expect(worst(heads)).toBeLessThan(LIT_BIG[0]);
    expect(worst(big, 25)).toBeLessThan(LIT_BIG[1]);
  });

  it("holds a lit surface that fills the frame under the bloom threshold", () => {
    const m = litMaterial();
    const shader = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(shader, undefined as never);
    expect(shader.vertexShader).toContain("vAng = litR /");
    expect(shader.fragmentShader).toContain(`${LIT_CAP.toFixed(2)} / max(peak`);
    expect(LIT_CAP).toBeLessThan(0.92);
  });
});
