import { BoxGeometry, InstancedMesh, Mesh, MeshBasicMaterial, Object3D } from "three";
import { describe, expect, it } from "vitest";
import { RIVER, riverZ } from "../../plan/layout";
import { markSolids, Skyline, SKYLINE_LAYER, skylineBounds } from "./skyline";

describe("skyline", () => {
  it("marks only opaque solids for the top-down render", () => {
    const root = new Object3D();
    const house = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    const glow = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ transparent: true }));
    const water = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    water.layers.set(1);
    const windows = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 4);
    root.add(house, glow, water, windows);
    expect(markSolids(root)).toBe(1);
    expect(house.layers.isEnabled(SKYLINE_LAYER) && house.layers.isEnabled(0)).toBe(true);
    for (const o of [glow, water, windows]) expect(o.layers.isEnabled(SKYLINE_LAYER)).toBe(false);
  });

  it("covers the river and the city north of it, where the moon's rays from the water pass", () => {
    const half = 224;
    const b = skylineBounds(half);
    for (const x of [-half, 0, half]) {
      expect(b.z1).toBeGreaterThanOrEqual(riverZ(x) + RIVER.halfWidth);
      expect(b.z0).toBeLessThan(riverZ(x) - RIVER.halfWidth - 300);
    }
    // The map's corners land on the texture's corners.
    const s = new Skyline(half);
    const uv = (x: number, z: number): [number, number] => [(x - s.rect.x) * s.rect.z, (z - s.rect.y) * s.rect.w];
    expect(uv(b.x0, b.z1)).toEqual([0, -0]);
    const [u, v] = uv(b.x1, b.z0);
    expect(u).toBeCloseTo(1);
    expect(v).toBeCloseTo(1);
    s.dispose();
  });
});
