// Small 2D geometry on the ground plane (x, z) for the plan and the nav
// graph: oriented boxes for buildings, distances between points, segments
// and boxes. Rotations follow three.js: a yaw `rotY` turns local +x to
// (cos, -sin) and local +z (an object's front) to (sin, cos).

export interface Point {
  x: number;
  z: number;
}

/** An oriented box: centre, unit local-x axis (u), half extents along local x and z. */
export interface Box {
  x: number;
  z: number;
  ux: number;
  uz: number;
  hx: number;
  hz: number;
}

/** A box at (x, z) turned by `rotY`, its centre moved `dz` along its own +z. */
export function box(x: number, z: number, rotY: number, hx: number, hz: number, dz = 0): Box {
  const ux = Math.cos(rotY);
  const uz = -Math.sin(rotY);
  // Local +z is (sin, cos) = (-uz, ux).
  return { x: x - uz * dz, z: z + ux * dz, ux, uz, hx, hz };
}

/** The unit vector a yaw's local +z (the front) points along. */
export function front(rotY: number): Point {
  return { x: Math.sin(rotY), z: Math.cos(rotY) };
}

function local(b: Box, p: Point): Point {
  const dx = p.x - b.x;
  const dz = p.z - b.z;
  return { x: dx * b.ux + dz * b.uz, z: -dx * b.uz + dz * b.ux };
}

/** Distance from p to the box (0 inside). */
export function boxDist(b: Box, p: Point): number {
  const l = local(b, p);
  const dx = Math.max(0, Math.abs(l.x) - b.hx);
  const dz = Math.max(0, Math.abs(l.z) - b.hz);
  return Math.hypot(dx, dz);
}

/** Distance from p to the segment ab. */
export function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}

/** Parameter of p's projection onto ab, clamped to [0, 1]. */
export function segT(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  return l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
}

/** Distance between the segment ab and the box (0 when they touch). */
export function segBoxDist(a: Point, b: Point, bx: Box): number {
  const p = local(bx, a);
  const q = local(bx, b);
  // Liang-Barsky clip against the box: any part inside means they touch.
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  // Standard form: p_k * t <= q_k for each of the four sides.
  const clip = (pk: number, qk: number): boolean => {
    if (pk === 0) return qk >= 0;
    const t = qk / pk;
    if (pk < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (clip(-dx, p.x + bx.hx) && clip(dx, bx.hx - p.x) && clip(-dz, p.z + bx.hz) && clip(dz, bx.hz - p.z) && t0 <= t1) return 0;
  let d = Math.min(boxDist(bx, a), boxDist(bx, b));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const c = { x: bx.x + sx * bx.hx * bx.ux - sz * bx.hz * bx.uz, z: bx.z + sx * bx.hx * bx.uz + sz * bx.hz * bx.ux };
    d = Math.min(d, segDist(c, a, b));
  }
  return d;
}

/** Distance from the box's own centre line origin along `dir` (unit) to where the ray leaves the box; the origin must be inside. */
export function rayOut(b: Box, o: Point, dir: Point): number {
  const l = local(b, o);
  const dx = dir.x * b.ux + dir.z * b.uz;
  const dz = -dir.x * b.uz + dir.z * b.ux;
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (b.hx - l.x) / dx);
  if (dx < -1e-9) t = Math.min(t, (-b.hx - l.x) / dx);
  if (dz > 1e-9) t = Math.min(t, (b.hz - l.z) / dz);
  if (dz < -1e-9) t = Math.min(t, (-b.hz - l.z) / dz);
  return Math.max(0, t);
}

/** Distance between segments ab and cd (0 if they cross). */
export function segSegDist(a: Point, b: Point, c: Point, d: Point): number {
  const cross = (o: Point, p: Point, q: Point): number => (p.x - o.x) * (q.z - o.z) - (p.z - o.z) * (q.x - o.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}

/** A box's four corners, in order round it. */
export function corners(b: Box): Point[] {
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sz]) => ({ x: b.x + sx * b.hx * b.ux - sz * b.hz * b.uz, z: b.z + sx * b.hx * b.uz + sz * b.hz * b.ux }));
}

/** Distance between two boxes (0 when they overlap). */
export function boxBoxDist(a: Box, b: Box): number {
  if (boxDist(a, b) === 0 || boxDist(b, a) === 0) return 0;
  const cs = corners(a);
  let d = Infinity;
  for (let i = 0; i < 4; i++) d = Math.min(d, segBoxDist(cs[i] as Point, cs[(i + 1) % 4] as Point, b));
  return d;
}
