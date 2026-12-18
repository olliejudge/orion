// Holds the look to the per-tier frame budgets (view/tier.ts) on the demo
// city, from each of the fixed camera shots: counts the draw calls and
// triangles a frame submits after frustum culling, as renderer.info would,
// for the main pass, each planar reflection (the scene again, mirrored) and
// the shadow pass (every shadow caster).

import { Frustum, InstancedMesh, LineSegments, Matrix4, Mesh, PerspectiveCamera, Points, Sphere, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import { planCity } from "../plan/layout";
import { buildLayout } from "../plan/streets";
import { shotFor, type ShotName } from "../view/camera";
import { FRAME_BUDGETS, TIERS, type Tier } from "../view/tier";
import { nocturneLook } from "./nocturne";

interface Cost {
  drawCalls: number;
  triangles: number;
}

function trianglesOf(o: Mesh): number {
  const g = o.geometry;
  const count = Math.min(g.index ? g.index.count : (g.getAttribute("position")?.count ?? 0), g.drawRange.count);
  const instances = o instanceof InstancedMesh ? o.count : ((g as { instanceCount?: number }).instanceCount ?? 1);
  return (count / 3) * (Number.isFinite(instances) ? instances : 1);
}

/** What one pass submits: objects in the frustum (or all, without one), optionally only shadow casters. */
export function passCost(root: Object3D, frustum: Frustum | null, casters = false): Cost {
  let drawCalls = 0;
  let triangles = 0;
  const sphere = new Sphere();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.visible) return;
    const drawable = o instanceof Mesh || o instanceof Points || o instanceof LineSegments;
    if (!drawable) return;
    if (casters && !o.castShadow) return;
    if (frustum && o.frustumCulled) {
      const g = (o as Mesh).geometry;
      if (o instanceof InstancedMesh) {
        if (!o.boundingSphere) o.computeBoundingSphere();
        if (o.boundingSphere) sphere.copy(o.boundingSphere).applyMatrix4(o.matrixWorld);
      } else {
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (g.boundingSphere) sphere.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
      }
      if (!frustum.intersectsSphere(sphere)) return;
    }
    drawCalls++;
    if (o instanceof Mesh) triangles += trianglesOf(o);
  });
  return { drawCalls, triangles: Math.round(triangles) };
}

describe("frame budgets", () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));
  for (const tier of ["low", "mid", "high"] as Tier[]) {
    it(`the ${tier} tier fits its draw-call and triangle budget from every shot`, () => {
      const s = TIERS[tier];
      const scene = nocturneLook.build(layout, { tier, shadows: s.shadows, rich: s.rich, capacity: snap.agents.length + 32 });
      for (const name of ["overview", "river", "neighbourhood"] as ShotName[]) {
        const shot = shotFor(name, layout, 0);
        const cam = new PerspectiveCamera(shot.fov ?? 34, 16 / 9, 0.5, 4000);
        cam.position.copy(shot.position);
        cam.lookAt(shot.target);
        cam.updateMatrixWorld();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
        const main = passCost(scene.root, frustum);
        // Reflections see about what the camera sees.
        const frame = { drawCalls: main.drawCalls * (1 + s.reflections), triangles: main.triangles * (1 + s.reflections) };
        if (s.shadows) {
          const shadow = passCost(scene.root, null, true);
          frame.drawCalls += shadow.drawCalls;
          frame.triangles += shadow.triangles;
        }
        console.info(`${tier} ${name}: ${frame.drawCalls} draw calls, ${frame.triangles} triangles (main pass ${main.drawCalls} / ${main.triangles})`);
        expect(frame.drawCalls).toBeLessThanOrEqual(FRAME_BUDGETS[tier].drawCalls);
        expect(frame.triangles).toBeLessThanOrEqual(FRAME_BUDGETS[tier].triangles);
      }
    }, 60_000);
  }
});
