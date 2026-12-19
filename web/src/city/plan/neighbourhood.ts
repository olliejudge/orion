// What stands inside one plot: the landmark, two crooked street rings, lanes
// out to the rest of the city, terraced houses facing the landmark, lamps.
// Data only (positions and sizes); the look turns it into meshes.

import { int, range, rng } from "../rand";
import { box, boxBoxDist, boxDist, front, rayOut, segBoxDist, segDist, type Box, type Point } from "./geom";
import { FOOTPRINT } from "./landmarks";
import { EMBANKMENT_ROAD, RIVER, riverZ, type Plot } from "./layout";

export type { Point } from "./geom";

export interface House {
  x: number;
  z: number;
  /** Frontage, depth and wall height. */
  w: number;
  d: number;
  h: number;
  roofH: number;
  /** Rotation about y; the front faces the plot centre. */
  rotY: number;
  /** Lean in radians (about the frontage axis). */
  lean: number;
  wall: number;
  roof: number;
  chimney: boolean;
  /** Upper storey overhangs the lower. */
  jetty: boolean;
  /** 0..1, compared against the plot's lit ratio for each window. */
  lights: number[];
  /** Its front door, just outside the front wall: where figures go in and come out. */
  door: Point;
}

export interface LocalNode extends Point {
  key: string;
}

/** A walkable edge between two nodes, with the half width figures may use. */
export type Edge = [string, string, number];

export interface Neighbourhood {
  plot: Plot;
  /** Where the landmark stands and which way it faces. */
  landmark: Point & { rotY: number };
  /** The landmark's ground footprint (null for the ship, which is in the water). */
  footprint: Box | null;
  /** The landmark's door: the hub node stands there (for the ship, the gangway on the quay). */
  door: Point;
  /** The node agents head for: the landmark's door (or the quay, for a ship). */
  hub: string;
  /** The street corner in front of the door, from which working agents step to their spot. */
  approach: string;
  /** Where working agents stand: in the forecourt in front of the door, nearest first. */
  gather: Point[];
  houses: House[];
  lamps: Point[];
  /** Street centre lines, each a polyline; `closed` rings loop. */
  streets: { points: Point[]; width: number; closed: boolean }[];
  nodes: LocalNode[];
  edges: Edge[];
  /** Lane ends at the plot edge; `river` is the lane towards the embankment. */
  exits: { key: string; river: boolean }[];
  /** Points agents may wander to. */
  wander: string[];
}

/** Width of a neighbourhood street. */
export const STREET = 1.7;
const HALF = STREET / 2;
/** Depth of the forecourt kept clear in front of a landmark's door. */
const FORECOURT = 3.2;
/** How far the look may push a house past its plan box (lean, twist, trim). */
const HOUSE_SLOP = 0.2;

/** A house's ground box as the look draws it (it never draws one shallower than 3). */
export function houseBox(h: House): Box {
  return box(h.x, h.z, h.rotY, h.w / 2 + HOUSE_SLOP, Math.max(3, h.d) / 2 + HOUSE_SLOP);
}

export function planNeighbourhood(plot: Plot): Neighbourhood {
  const r = rng(plot.seed ^ 0x5bd1e995);
  const R = plot.radius;
  const c = { x: plot.x, z: plot.z };
  const towardRiver = Math.atan2(riverZ(plot.x) - plot.z, 0); // angle in the xz plane, x = cos, z = sin
  const lanes = [towardRiver];
  const extra = int(r, 2, 3);
  for (let i = 0; i < extra; i++) lanes.push(towardRiver + ((i + 1) * 2 * Math.PI) / (extra + 1) + range(r, -0.35, 0.35));
  const r1 = R * 0.47;
  const r2 = R * 0.86;
  const jit1 = wobble(r, 0.13);
  const jit2 = wobble(r, 0.15);
  const dirAt = (a: number): Point => ({ x: Math.cos(a), z: Math.sin(a) });
  const at = (rad: number, a: number): Point => ({ x: c.x + Math.cos(a) * rad, z: c.z + Math.sin(a) * rad });

  const nodes: LocalNode[] = [];
  const edges: Edge[] = [];
  const key = (s: string): string => `${plot.project.id}:${s}`;
  const ship = plot.landmark === "tallShip";
  const toRiver = Math.sign(riverZ(plot.x) - plot.z);
  const landmark = ship
    ? { x: plot.x, z: riverZ(plot.x) - toRiver * (RIVER.halfWidth - 5.5), rotY: 0 }
    : { x: c.x, z: c.z, rotY: -towardRiver + Math.PI / 2 };
  const fp = ship ? null : FOOTPRINT[plot.landmark];
  const building = fp ? box(c.x, c.z, landmark.rotY, fp.halfWidth, (fp.front + fp.back) / 2, (fp.front - fp.back) / 2) : null;
  // The rings go round the landmark and its forecourt, however big it is.
  const court = fp ? box(c.x, c.z, landmark.rotY, Math.max(fp.halfWidth, 3.2), (fp.front + FORECOURT + fp.back) / 2, (fp.front + FORECOURT - fp.back) / 2) : null;
  // Clear of the court by a street's half width and a margin, square to its
  // walls: outside the court grown by that much on every side.
  const clear = court ? { ...court, hx: court.hx + HALF + 0.5, hz: court.hz + HALF + 0.5 } : null;
  const rho1 = (a: number): number => Math.max(r1 * jit1(a), clear ? rayOut(clear, c, dirAt(a)) : 0);
  // How far the plot may reach toward the river: up to the embankment road's back edge.
  const bankGap = Math.abs(plot.z - riverZ(plot.x)) - (RIVER.halfWidth + EMBANKMENT_ROAD + 0.3);
  const bank = (a: number): number => {
    const v = Math.sin(a) * toRiver;
    return v > 0.05 ? bankGap / v : Infinity;
  };
  // Room between the rings for a row of houses at least 3 deep, but short of the road.
  const rho2 = (a: number): number => Math.max(rho1(a) + STREET + 0.6, Math.min(bank(a) - HALF - 0.4, Math.max(r2 * jit2(a), rho1(a) + STREET + 4.8)));

  // Ring nodes: lanes plus evenly spaced points between them, then more
  // wherever a chord would cut a corner of the landmark.
  const ringAngles = (count: number, rho: (a: number) => number): { a: number; extra: boolean }[] => {
    let out = lanes.map((a) => ({ a: norm(a), extra: false }));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * 2 * Math.PI + 0.2;
      if (lanes.every((l) => angDist(a, l) > 0.45)) out.push({ a: norm(a), extra: false });
    }
    out.sort((p, q) => p.a - q.a);
    if (!building) return out;
    for (let pass = 0; pass < 5; pass++) {
      const next: typeof out = [];
      let added = false;
      out.forEach((p, i) => {
        next.push(p);
        const q = out[(i + 1) % out.length] as { a: number };
        const qa = q.a <= p.a ? q.a + 2 * Math.PI : q.a;
        if (segBoxDist(at(rho(p.a), p.a), at(rho(q.a), q.a), building) < HALF + 0.45) {
          next.push({ a: norm((p.a + qa) / 2), extra: true });
          added = true;
        }
      });
      out = next.sort((p, q) => p.a - q.a);
      if (!added) break;
    }
    return out;
  };
  const ring1 = ringAngles(7, rho1);
  const ring2 = ringAngles(11, rho2);
  const hub = key("hub");
  const square = ship ? key("square") : null;
  const quayZ = riverZ(plot.x) - toRiver * (RIVER.halfWidth + 1.8);
  const doorPt = ship ? { x: plot.x, z: quayZ } : { x: c.x + Math.cos(towardRiver) * ((fp?.front ?? 0) + 0.35), z: c.z + Math.sin(towardRiver) * ((fp?.front ?? 0) + 0.35) };
  nodes.push({ key: hub, ...doorPt });
  if (square) nodes.push({ key: square, ...c });
  const extraNodes = new Set<string>();
  const ringNode = (name: string, rad: number, a: number, extra: boolean): string => {
    const k = key(`${name}@${norm(a).toFixed(4)}`);
    nodes.push({ key: k, ...at(rad, a) });
    if (extra) extraNodes.add(k);
    return k;
  };
  const ring1Keys = ring1.map((p) => ringNode("r1", rho1(p.a), p.a, p.extra));
  const ring2Keys = ring2.map((p) => ringNode("r2", rho2(p.a), p.a, p.extra));
  loop(ring1Keys, edges);
  loop(ring2Keys, edges);
  const laneKey = (ring: { a: number }[], keys: string[], a: number): string | undefined => keys[ring.findIndex((p) => Math.abs(p.a - norm(a)) < 1e-9)];
  const exits: { key: string; river: boolean }[] = [];
  const laneEdges: Edge[] = [];
  let approach = hub;
  lanes.forEach((a, i) => {
    const k1 = laneKey(ring1, ring1Keys, a);
    const k2 = laneKey(ring2, ring2Keys, a);
    if (!k1 || !k2) return;
    const ek = key(`exit${i}`);
    // Lane ends: just past the outer houses, or on the embankment road, never in the water.
    nodes.push({ key: ek, ...at(Math.min(Math.max(R + 3, rho2(a) + 3.5), bank(a) + 1.6), a) });
    if (square) laneEdges.push([square, k1, HALF * 1.3]);
    else if (i === 0) {
      laneEdges.push([hub, k1, HALF * 1.3]);
      approach = k1;
    }
    laneEdges.push([k1, k2, HALF], [k2, ek, HALF]);
    if (ship && i === 0) laneEdges.push([ek, hub, HALF]);
    exits.push({ key: ek, river: i === 0 });
  });
  edges.push(...laneEdges);

  // Every street segment, for keeping houses off them.
  const pos = new Map(nodes.map((n) => [n.key, n]));
  const segs = edges.map(([a, b, w]) => ({ a: pos.get(a) as Point, b: pos.get(b) as Point, w }));
  const blocked = (hb: Box): boolean => {
    if (building && boxBoxDist(building, hb) < 0.4) return true;
    const r = Math.hypot(hb.hx, hb.hz);
    for (const sg of segs) if (segDist(hb, sg.a, sg.b) < r + sg.w + 0.1 && segBoxDist(sg.a, sg.b, hb) < sg.w + 0.1) return true;
    return false;
  };

  // Houses in two bands: between the rings, and outside the outer ring.
  const houses: House[] = [];
  const band = (radAt: (a: number) => number, depthAt: (a: number) => number, outer: boolean): void => {
    let a = range(r, 0, 0.3);
    const end = a + 2 * Math.PI - 0.15;
    // Terraces of a few houses, broken by alleys and yards.
    let run = int(r, 2, 6);
    while (a < end) {
      const rad = radAt(a);
      if (run-- <= 0) {
        a += range(r, 1.2, 3.2) / rad;
        run = int(r, 2, 6);
        continue;
      }
      const w = range(r, 2.1, 3.3);
      const da = (w + 0.1) / rad;
      const mid = a + da / 2;
      const depth = depthAt(mid);
      const set = range(r, -0.5, 0.6);
      const p = at(radAt(mid) + set * (outer ? 1 : 0.2), mid + range(r, -0.02, 0.02));
      const shipQuay = ship && angDist(mid, towardRiver) < 0.6 && outer;
      const h = range(r, outer ? 3 : 3.4, outer ? 6.5 : 7.2);
      const rotY = -mid - Math.PI / 2 + range(r, -0.09, 0.09);
      const lights: number[] = [];
      const floors = Math.max(1, Math.floor(h / 1.6));
      const cols = w > 2.8 ? 3 : 2;
      for (let i = 0; i < floors * cols; i++) lights.push(r());
      const fd = front(rotY);
      const house: House = {
        ...p,
        w,
        d: depth,
        h,
        roofH: range(r, 1.4, 2.6),
        rotY,
        lean: range(r, -0.035, 0.035),
        wall: int(r, 0, 3),
        roof: int(r, 0, 2),
        chimney: r() < 0.7,
        jetty: r() < 0.18,
        lights,
        door: { x: p.x + fd.x * (Math.max(3, depth) / 2 + 0.3), z: p.z + fd.z * (Math.max(3, depth) / 2 + 0.3) },
      };
      if (!shipQuay && depth >= 2.4 && !blocked(houseBox(house))) houses.push(house);
      a += da;
    }
  };
  band((a) => (rho1(a) + rho2(a)) / 2, (a) => Math.min(3.2, rho2(a) - rho1(a) - STREET - 1.4), false);
  band((a) => rho2(a) + HALF + 1.95, () => 3.2, true);

  const lamps: Point[] = [];
  for (const n of nodes) {
    if (n.key === hub || n.key === square || extraNodes.has(n.key)) continue;
    const dx = n.x - c.x;
    const dz = n.z - c.z;
    const d = Math.hypot(dx, dz) || 1;
    lamps.push({ x: n.x + (dx / d) * 0.9 + (dz / d) * 0.6, z: n.z + (dz / d) * 0.9 - (dx / d) * 0.6 });
  }

  const gather: Point[] = [];
  if (ship) {
    // The quay on the embankment, beside the moored ship.
    for (let i = 0; i < 12; i++) gather.push({ x: plot.x - 7 + i * 1.3, z: quayZ + (i % 2) * 0.8 * -toRiver });
  } else if (fp && building) {
    // The forecourt: two loose rows in front of the door, the door's own line left clear.
    const v = dirAt(towardRiver);
    const u = { x: -v.z, z: v.x };
    const spots: Point[] = [];
    for (const [depth, lats] of [
      [1.1, [-0.85, 0.85, -1.7, 1.7, -2.55, 2.55, -3.4, 3.4]],
      [2.15, [-0.45, 0.45, -1.3, 1.3, -2.15, 2.15, -3.0, 3.0]],
    ] as const)
      for (const lat of lats) {
        const d = fp.front + depth;
        spots.push({ x: c.x + v.x * d + u.x * lat, z: c.z + v.z * d + u.z * lat });
      }
    const clearOf = (p: Point): boolean => boxDist(building, p) > 0.5 && houses.every((hs) => boxDist(houseBox(hs), p) > 0.45);
    for (const p of spots) if (clearOf(p)) gather.push(p);
    gather.sort((p, q) => Math.hypot(p.x - doorPt.x, p.z - doorPt.z) - Math.hypot(q.x - doorPt.x, q.z - doorPt.z));
    if (gather.length === 0) gather.push({ x: doorPt.x + v.x * 0.8, z: doorPt.z + v.z * 0.8 });
  }

  const streets: Neighbourhood["streets"] = [
    { points: ring1Keys.map((k) => nodeAt(nodes, k)), width: STREET, closed: true },
    { points: ring2Keys.map((k) => nodeAt(nodes, k)), width: STREET, closed: true },
  ];
  for (const [a, b, w] of laneEdges) if (b !== hub || !ship) streets.push({ points: [nodeAt(nodes, a), nodeAt(nodes, b)], width: w * 2, closed: false });

  const wander = nodes.filter((n) => n.key !== hub && n.key !== square && !n.key.includes("exit") && !extraNodes.has(n.key)).map((n) => n.key);
  return { plot, landmark, footprint: building, door: doorPt, hub, approach, gather, houses, lamps, streets, nodes, edges, exits, wander };
}

function nodeAt(nodes: LocalNode[], k: string): Point {
  const n = nodes.find((m) => m.key === k);
  if (!n) throw new Error(`no node ${k}`);
  return { x: n.x, z: n.z };
}

function loop(keys: string[], edges: Edge[]): void {
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i];
    const b = keys[(i + 1) % keys.length];
    if (a && b && a !== b) edges.push([a, b, HALF]);
  }
}

/** A smooth radius multiplier around a ring, so streets are crooked. */
function wobble(r: () => number, amount: number): (a: number) => number {
  const p1 = r() * 6.28;
  const p2 = r() * 6.28;
  return (a) => 1 + amount * (Math.sin(a * 2 + p1) * 0.6 + Math.sin(a * 3 + p2) * 0.4);
}

function norm(a: number): number {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}

export function angDist(a: number, b: number): number {
  const d = Math.abs(norm(a) - norm(b));
  return Math.min(d, 2 * Math.PI - d);
}
