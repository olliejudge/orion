// The snowy theme against the per-tier frame budgets: settled snow adds no
// draw calls (it patches the look's materials), falling snow adds one (the
// main camera sees it, the planar reflections don't). Triangles are the
// look's own budget (look/budget.test.ts): snow must add none.

import { Frustum, InstancedMesh, LineSegments, Matrix4, Mesh, MeshLambertMaterial, PerspectiveCamera, Points, Scene, Sphere, type Object3D, type WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../feed/testing";
import { planCity } from "../../plan/layout";
import { buildLayout } from "../../plan/streets";
import { shotFor, type ShotName } from "../../view/camera";
import { FRAME_BUDGETS, TIERS, type Tier } from "../../view/tier";
import { nocturneLook } from "../nocturne";
import { FLAKES } from "./flakes";
import { lampMap, patchLook, snowUniforms } from "./settled";
import { SnowSetting } from "./state";
import { Snow } from "./index";

/** Draw calls and triangles one pass submits; `reflected` leaves out what the mirrors' camera (layer 0 only) can't see. */
function cost(root: Object3D, frustum: Frustum | null, opts: { casters?: boolean; reflected?: boolean } = {}): { drawCalls: number; triangles: number } {
  let drawCalls = 0;
  let triangles = 0;
  const sphere = new Sphere();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.visible) return;
    if (!(o instanceof Mesh || o instanceof Points || o instanceof LineSegments)) return;
    if (opts.casters && !o.castShadow) return;
    if (opts.reflected && !o.layers.isEnabled(0)) return;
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
    if (o instanceof Mesh) {
      const g = o.geometry;
      const n = Math.min(g.index ? g.index.count : (g.getAttribute("position")?.count ?? 0), g.drawRange.count);
      triangles += (n / 3) * (o instanceof InstancedMesh ? o.count : 1);
    }
  });
  return { drawCalls, triangles: Math.round(triangles) };
}

describe("snow", { timeout: 30_000 }, () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));

  for (const tier of ["low", "mid", "high"] as Tier[]) {
    it(`adds at most one draw call and no triangles on the ${tier} tier, inside its draw-call budget`, () => {
      const s = TIERS[tier];
      const city = nocturneLook.build(layout, { tier, shadows: s.shadows, rich: s.rich, capacity: snap.agents.length + 32 });
      const frameOf = (root: Object3D, frustum: Frustum): { drawCalls: number; triangles: number } => {
        const main = cost(root, frustum);
        const refl = cost(root, frustum, { reflected: true });
        const f = { drawCalls: main.drawCalls + refl.drawCalls * s.reflections, triangles: main.triangles + refl.triangles * s.reflections };
        if (s.shadows) {
          const sh = cost(root, null, { casters: true });
          f.drawCalls += sh.drawCalls;
          f.triangles += sh.triangles;
        }
        return f;
      };
      const frustums = (["overview", "river", "neighbourhood"] as ShotName[]).map((name) => {
        const shot = shotFor(name, layout, 0);
        const cam = new PerspectiveCamera(shot.fov ?? 34, 16 / 9, 0.5, 4000);
        cam.position.copy(shot.position);
        cam.lookAt(shot.target);
        cam.updateMatrixWorld();
        return new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      });
      const before = frustums.map((f) => frameOf(city.root, f));

      const snow = new Snow(new SnowSetting(true), { instant: true });
      snow.attach(city.root, layout, tier);
      city.root.add(snow.object);
      snow.update(1 / 60, new PerspectiveCamera(), 900);
      expect(snow.object.visible).toBe(true);
      expect((snow.object as Points).geometry.drawRange.count).toBe(FLAKES[tier]);

      frustums.forEach((f, i) => {
        const after = frameOf(city.root, f);
        const was = before[i] ?? after;
        expect(after.drawCalls - was.drawCalls).toBeLessThanOrEqual(1);
        expect(after.triangles).toBe(was.triangles);
        expect(after.drawCalls).toBeLessThanOrEqual(FRAME_BUDGETS[tier].drawCalls);
      });
      snow.dispose();
    });
  }

  it("patches the solids and the ground once, and nothing else", () => {
    const city = nocturneLook.build(layout, { tier: "mid", shadows: false, rich: true, capacity: 64 });
    const n = patchLook(city.root, false);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(patchLook(city.root, false)).toBe(n);
    const keys = new Set<string>();
    city.root.traverse((o) => {
      const m = (o as Mesh).material;
      if (m instanceof MeshLambertMaterial && m.vertexColors) {
        expect(m.userData.snowPatched).toBe(true);
        keys.add(m.customProgramCacheKey());
      }
    });
    // The ground and the solids compile to different programs.
    expect(keys.size).toBeGreaterThanOrEqual(2);
  });

  it("compiles snow's programs ahead of the first snow from copies, leaving the look's materials alone", async () => {
    const city = nocturneLook.build(layout, { tier: "mid", shadows: false, rich: true, capacity: 64 });
    const snow = new Snow(new SnowSetting(false));
    snow.attach(city.root, layout, "mid");
    const compiled: Object3D[] = [];
    const renderer = { compileAsync: (scene: Object3D) => (compiled.push(scene), Promise.resolve()) } as unknown as WebGLRenderer;
    await snow.prewarm(renderer, new PerspectiveCamera(), new Scene());
    const warm = new Set<string>();
    compiled[0]?.traverse((o) => {
      const m = (o as Mesh).material;
      if (m instanceof MeshLambertMaterial) warm.add(m.customProgramCacheKey());
    });
    const real: MeshLambertMaterial[] = [];
    city.root.traverse((o) => {
      const m = (o as Mesh).material;
      if (m instanceof MeshLambertMaterial && m.vertexColors) real.push(m);
    });
    expect(real.every((m) => !m.userData.snowPatched)).toBe(true);
    // When snow comes, each of the look's materials asks for a program already compiled.
    patchLook(city.root, false);
    expect(real.length).toBeGreaterThan(0);
    for (const m of real) expect(warm.has(m.customProgramCacheKey()), m.customProgramCacheKey()).toBe(true);
    snow.dispose();
  });

  it("patches nothing while snow stays off, and fades in when switched on", () => {
    const city = nocturneLook.build(layout, { tier: "low", shadows: false, rich: false, capacity: 64 });
    const setting = new SnowSetting(false);
    const snow = new Snow(setting);
    snow.attach(city.root, layout, "low");
    let patched = 0;
    city.root.traverse((o) => {
      if ((o as Mesh).material && ((o as Mesh).material as MeshLambertMaterial).userData?.snowPatched) patched++;
    });
    expect(patched).toBe(0);
    setting.set(true);
    const cam = new PerspectiveCamera();
    snow.update(0.5, cam, 900);
    expect(snow.amount).toBeGreaterThan(0.2);
    expect(snow.amount).toBeLessThan(0.5);
    for (let i = 0; i < 10; i++) snow.update(0.2, cam, 900);
    expect(snow.amount).toBe(1);
    expect(snowUniforms.uSnow.value).toBe(1);
    setting.set(false);
    for (let i = 0; i < 10; i++) snow.update(0.2, cam, 900);
    expect(snowUniforms.uSnow.value).toBe(0);
    expect(snow.object.visible).toBe(false);
    snow.dispose();
  });

  it("maps gaslight where the lamps are", () => {
    const { texture, rect } = lampMap(layout);
    const lamp = layout.hoods[0]?.lamps[0];
    expect(lamp).toBeDefined();
    if (!lamp) return;
    const img = texture.image as { data: Uint8Array; width: number; height: number };
    const at = (x: number, z: number): number => img.data[Math.floor((z - rect.y) * rect.w * img.height) * img.width + Math.floor((x - rect.x) * rect.z * img.width)] ?? 0;
    expect(at(lamp.x, lamp.z)).toBeGreaterThan(150);
    expect(at(lamp.x + 40, 140)).toBe(0);
  });
});
