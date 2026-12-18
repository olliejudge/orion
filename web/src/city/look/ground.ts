// The ground the city stands on: both banks, the river and its embankments,
// the roads along them, bridges, streets and plazas, and the street lamps.

import { BufferAttribute, BufferGeometry, CircleGeometry, Color, CylinderGeometry, BoxGeometry, InstancedMesh, Matrix4, Mesh, Object3D, Vector3, type Material } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RIVER, riverZ } from "../plan/layout";
import type { Point } from "../plan/neighbourhood";
import type { CityLayout } from "../plan/streets";
import { Kit } from "./kit";
import type { Materials } from "./materials";
import { PALETTE as P } from "./palette";

const FAR = 650;

/** A flat strip along a polyline, at height y. */
export function ribbon(points: Point[], width: number, y: number, closed = false): BufferGeometry {
  const pts = closed && points.length > 0 ? [...points, points[0] as Point] : points;
  const pos: number[] = [];
  const side = (i: number): [number, number] => {
    const a = pts[Math.max(0, i - 1)] as Point;
    const b = pts[Math.min(pts.length - 1, i + 1)] as Point;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1;
    return [(-dz / d) * (width / 2), (dx / d) * (width / 2)];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i] as Point;
    const b = pts[i + 1] as Point;
    const [ax, az] = side(i);
    const [bx, bz] = side(i + 1);
    pos.push(a.x + ax, y, a.z + az, b.x + bx, y, b.z + bz, a.x - ax, y, a.z - az);
    pos.push(a.x - ax, y, a.z - az, b.x + bx, y, b.z + bz, b.x - bx, y, b.z - bz);
  }
  return withUpNormals(pos);
}

function withUpNormals(pos: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute("normal", new BufferAttribute(n, 3));
  // World-planar UVs: one texture tile per 12 units.
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length / 3; i++) {
    uv[i * 2] = (pos[i * 3] ?? 0) / 12;
    uv[i * 2 + 1] = (pos[i * 3 + 2] ?? 0) / 12;
  }
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  // Strips may wind either way; make every triangle face up.
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i), az = p.getZ(i), bx = p.getX(i + 1), bz = p.getZ(i + 1), cx = p.getX(i + 2), cz = p.getZ(i + 2);
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross > 0) {
      const tx = p.getX(i + 1), ty = p.getY(i + 1), tz = p.getZ(i + 1);
      p.setXYZ(i + 1, cx, p.getY(i + 2), cz);
      p.setXYZ(i + 2, tx, ty, tz);
    }
  }
  return g;
}

/** A vertical wall face along a polyline, from y0 to y1. */
function wallStrip(points: Point[], y0: number, y1: number, faceSign: number): BufferGeometry {
  const pos: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    pos.push(a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  if (faceSign < 0) g.scale(1, 1, 1);
  g.computeVertexNormals();
  return g;
}

export interface GroundLayer {
  root: Object3D;
  /** Lamp head positions. */
  lamps: Vector3[];
  water: Mesh;
  /** Called every frame. */
  update(t: number): void;
}

export function buildGround(layout: CityLayout, m: Materials, shadows: boolean): GroundLayer {
  const root = new Object3D();
  const L = layout.plan.halfLength + 260;
  const edge = (sign: number, off: number): Point[] => {
    const pts: Point[] = [];
    for (let x = -L; x <= L; x += 5) pts.push({ x, z: riverZ(x) + sign * off });
    return pts;
  };

  // Banks: strips from the river's edge out to the horizon.
  const banks: number[] = [];
  for (const sign of [-1, 1]) {
    const inner = edge(sign, RIVER.halfWidth);
    for (let i = 0; i < inner.length - 1; i++) {
      const a = inner[i] as Point;
      const b = inner[i + 1] as Point;
      const fz = sign * FAR;
      banks.push(a.x, 0, a.z, b.x, 0, b.z, a.x, 0, fz, a.x, 0, fz, b.x, 0, b.z, b.x, 0, fz);
    }
  }
  const ground = new Mesh(withUpNormals(banks), m.surface(P.ground, 0.95));
  ground.receiveShadow = shadows;
  root.add(ground);

  // The river: one long strip below the embankments.
  const centre = edge(1, 0);
  const water = new Mesh(ribbon(centre, RIVER.halfWidth * 2 + 2, RIVER.waterY), m.surface(P.river, 0.3));
  water.receiveShadow = shadows;
  root.add(water);

  // Embankment walls and parapets.
  const stone: BufferGeometry[] = [];
  for (const sign of [-1, 1]) {
    const e = edge(sign, RIVER.halfWidth);
    stone.push(wallStrip(e, RIVER.waterY - 1, 0, sign));
    stone.push(ribbon(edge(sign, RIVER.halfWidth + 0.25), 0.5, 0.55));
    stone.push(wallStrip(edge(sign, RIVER.halfWidth), 0, 0.55, sign), wallStrip(edge(sign, RIVER.halfWidth + 0.5), 0, 0.55, sign));
  }
  for (const g of stone) g.deleteAttribute("uv");
  const walls = new Mesh(mergeGeometries(stone.map((g) => (g.index ? g.toNonIndexed() : g))), m.surface(P.stone, 0.8));
  walls.material.side = 2;
  walls.castShadow = shadows;
  walls.receiveShadow = shadows;
  root.add(walls);

  // Roads, lanes, streets and plazas.
  const streets: BufferGeometry[] = [];
  for (const bank of ["north", "south"] as const) streets.push(ribbon(layout.roads[bank], 5, 0.02));
  for (const [a, b] of layout.links) streets.push(ribbon([a, b], 1.6, 0.025));
  for (const h of layout.hoods) {
    for (const s of h.streets) streets.push(ribbon(s.points, s.width, 0.03, s.closed));
    for (const n of h.nodes) streets.push(new CircleGeometry(1.1, 10).rotateX(-Math.PI / 2).translate(n.x, 0.035, n.z).toNonIndexed());
    if (h.plot.landmark !== "tallShip") streets.push(new CircleGeometry(h.plot.radius * 0.4, 20).rotateX(-Math.PI / 2).translate(h.plot.x, 0.028, h.plot.z).toNonIndexed());
  }
  for (const g of streets) if (!g.getAttribute("uv")) g.setAttribute("uv", new BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
  const streetMesh = new Mesh(mergeGeometries(streets), m.surface(P.street, 0.5));
  streetMesh.receiveShadow = shadows;
  root.add(streetMesh);

  // Bridges: a shallow arch from road to road, with piers and parapets.
  const bk = new Kit();
  for (const bx of layout.plan.bridges) {
    const zn = riverZ(bx) - RIVER.halfWidth - 2.5;
    const zs = riverZ(bx) + RIVER.halfWidth + 2.5;
    const n = 10;
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      const y0 = Math.sin(Math.PI * t0) * 2.4;
      const y1 = Math.sin(Math.PI * t1) * 2.4;
      const z0 = zn + (zs - zn) * t0;
      const z1 = zn + (zs - zn) * t1;
      const len = Math.hypot(z1 - z0, y1 - y0);
      const rx = Math.atan2(y1 - y0, z1 - z0);
      const cz = (z0 + z1) / 2;
      const cy = (y0 + y1) / 2;
      bk.add(new BoxGeometry(5, 0.6, len + 0.1), P.stoneLight, { x: bx, y: cy - 0.1, z: cz, rx: -rx });
      for (const s of [-1, 1]) bk.add(new BoxGeometry(0.35, 0.7, len + 0.1), P.stone, { x: bx + s * 2.4, y: cy + 0.45, z: cz, rx: -rx });
    }
    for (const t of [0.33, 0.67]) {
      const z = zn + (zs - zn) * t;
      bk.box(3.2, Math.sin(Math.PI * t) * 2.4 - RIVER.waterY + 0.6, 1.6, P.stone, { x: bx, y: RIVER.waterY - 1, z });
    }
  }
  root.add(bk.build({ solid: m.solid, lit: m.lit }, shadows));

  // Street lamps: at street corners, along both embankments, on bridges.
  const lampAt: Vector3[] = [];
  for (const h of layout.hoods) for (const l of h.lamps) lampAt.push(new Vector3(l.x, 2.7, l.z));
  for (const sign of [-1, 1]) for (let x = -layout.plan.halfLength; x <= layout.plan.halfLength; x += 12) lampAt.push(new Vector3(x, 3.25, riverZ(x) + sign * (RIVER.halfWidth + 0.25)));
  for (const bx of layout.plan.bridges) for (const s of [-1, 1]) for (const t of [0.2, 0.5, 0.8]) {
    const zn = riverZ(bx) - RIVER.halfWidth - 2.5;
    const zs = riverZ(bx) + RIVER.halfWidth + 2.5;
    lampAt.push(new Vector3(bx + s * 2.4, Math.sin(Math.PI * t) * 2.4 + 3.4, zn + (zs - zn) * t));
  }
  const posts = new InstancedMesh(new CylinderGeometry(0.07, 0.11, 1, 5).translate(0, 0.5, 0), m.instanced, lampAt.length);
  const heads = new InstancedMesh(new BoxGeometry(0.32, 0.42, 0.32), m.litInstanced, lampAt.length);
  const mtx = new Matrix4();
  const headColor = new Color(P.gas).multiplyScalar(3);
  const postColor = new Color(P.iron);
  lampAt.forEach((p, i) => {
    const base = p.y - 2.7;
    mtx.makeScale(1, 2.55, 1).setPosition(p.x, base, p.z);
    posts.setMatrixAt(i, mtx);
    posts.setColorAt(i, postColor);
    mtx.makeTranslation(p.x, p.y, p.z);
    heads.setMatrixAt(i, mtx);
    heads.setColorAt(i, headColor);
  });
  posts.castShadow = shadows;
  root.add(posts, heads);
  return {
    root,
    lamps: lampAt,
    water,
    update: (t) => {
      const normal = (water.material as Material & { normalMap?: { offset: { set(x: number, y: number): void } } | null }).normalMap;
      if (normal) normal.offset.set(t * 0.012, t * 0.004);
    },
  };
}
