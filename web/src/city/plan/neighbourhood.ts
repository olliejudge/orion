// What stands inside one plot: the landmark, two crooked street rings, lanes
// out to the rest of the city, terraced houses facing the landmark, lamps.
// Data only (positions and sizes); the look turns it into meshes.

import { int, range, rng } from "../rand";
import { RIVER, riverZ, type Plot } from "./layout";

export interface Point {
  x: number;
  z: number;
}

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
}

export interface LocalNode extends Point {
  key: string;
}

export interface Neighbourhood {
  plot: Plot;
  /** Where the landmark stands and which way it faces. */
  landmark: Point & { rotY: number };
  /** The node agents head for: the landmark's door (or the quay, for a ship). */
  hub: string;
  /** Where working agents stand. */
  gather: Point[];
  houses: House[];
  lamps: Point[];
  /** Street centre lines, each a polyline; `closed` rings loop. */
  streets: { points: Point[]; width: number; closed: boolean }[];
  nodes: LocalNode[];
  edges: [string, string][];
  /** Lane ends at the plot edge; `river` is the lane towards the embankment. */
  exits: { key: string; river: boolean }[];
  /** Points agents may wander to. */
  wander: string[];
}

const STREET = 1.7;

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
  const at = (rad: number, a: number, j: (a: number) => number): Point => ({ x: c.x + Math.cos(a) * rad * j(a), z: c.z + Math.sin(a) * rad * j(a) });

  const nodes: LocalNode[] = [];
  const edges: [string, string][] = [];
  const key = (s: string): string => `${plot.project.id}:${s}`;
  const ship = plot.landmark === "tallShip";
  const toRiver = Math.sign(riverZ(plot.x) - plot.z);
  const landmark = ship
    ? { x: plot.x, z: riverZ(plot.x) - toRiver * (RIVER.halfWidth - 5.5), rotY: 0 }
    : { x: c.x, z: c.z, rotY: -towardRiver + Math.PI / 2 };

  // Ring nodes: lanes plus evenly spaced points between them.
  const ringAngles = (count: number): number[] => {
    const out = [...lanes];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * 2 * Math.PI + 0.2;
      if (lanes.every((l) => angDist(a, l) > 0.45)) out.push(a);
    }
    return out.sort((a, b) => norm(a) - norm(b));
  };
  const ring1 = ringAngles(7);
  const ring2 = ringAngles(11);
  const hub = key("hub");
  const square = ship ? key("square") : hub;
  const quayZ = riverZ(plot.x) - toRiver * (RIVER.halfWidth + 1.8);
  nodes.push({ key: hub, ...(ship ? { x: plot.x, z: quayZ } : c) });
  if (ship) nodes.push({ key: square, ...c });
  const ringNode = (name: string, rad: number, a: number, j: (a: number) => number): string => {
    const k = key(`${name}@${norm(a).toFixed(3)}`);
    nodes.push({ key: k, ...at(rad, a, j) });
    return k;
  };
  const ring1Keys = ring1.map((a) => ringNode("r1", r1, a, jit1));
  const ring2Keys = ring2.map((a) => ringNode("r2", r2, a, jit2));
  loop(ring1Keys, edges);
  loop(ring2Keys, edges);
  const exits: { key: string; river: boolean }[] = [];
  const laneEdges: [string, string][] = [];
  lanes.forEach((a, i) => {
    const k1 = ring1Keys[ring1.indexOf(a)];
    const k2 = ring2Keys[ring2.indexOf(a)];
    if (!k1 || !k2) return;
    const ek = key(`exit${i}`);
    nodes.push({ key: ek, ...at(R + 3, a, () => 1) });
    laneEdges.push([square, k1], [k1, k2], [k2, ek]);
    if (ship && i === 0) laneEdges.push([ek, hub]);
    exits.push({ key: ek, river: i === 0 });
  });

  // Houses in two bands: between the rings, and outside the outer ring.
  const houses: House[] = [];
  const band = (rad: number, depth: number, j: (a: number) => number, outer: boolean): void => {
    let a = range(r, 0, 0.3);
    const end = a + 2 * Math.PI - 0.15;
    // Terraces of a few houses, broken by alleys and yards.
    let run = int(r, 2, 6);
    while (a < end) {
      if (run-- <= 0) {
        a += range(r, 1.2, 3.2) / rad;
        run = int(r, 2, 6);
        continue;
      }
      const w = range(r, 2.1, 3.3);
      const da = (w + 0.1) / rad;
      const mid = a + da / 2;
      const clear = lanes.every((l) => angDist(mid, l) * rad > w / 2 + STREET * 0.9);
      const set = range(r, -0.5, 0.6);
      const p = at(rad + set, mid + range(r, -0.02, 0.02), j);
      const shipQuay = ship && angDist(mid, towardRiver) < 0.6 && outer;
      if (clear && !shipQuay) {
        const h = range(r, outer ? 3 : 3.4, outer ? 6.5 : 7.2);
        const lights: number[] = [];
        const floors = Math.max(1, Math.floor(h / 1.6));
        const cols = w > 2.8 ? 3 : 2;
        for (let i = 0; i < floors * cols; i++) lights.push(r());
        houses.push({
          ...p,
          w,
          d: depth,
          h,
          roofH: range(r, 1.4, 2.6),
          rotY: -mid - Math.PI / 2 + range(r, -0.09, 0.09),
          lean: range(r, -0.035, 0.035),
          wall: int(r, 0, 3),
          roof: int(r, 0, 2),
          chimney: r() < 0.7,
          jetty: r() < 0.18,
          lights,
        });
      }
      a += da;
    }
  };
  band((r1 + r2) / 2, Math.min(3.4, (r2 - r1) - STREET), (a) => (jit1(a) + jit2(a)) / 2, false);
  band(r2 + STREET / 2 + 1.8, 3.2, jit2, true);

  const lamps: Point[] = [];
  for (const n of nodes) {
    if (n.key === hub || n.key === square) continue;
    const dx = n.x - c.x;
    const dz = n.z - c.z;
    const d = Math.hypot(dx, dz) || 1;
    lamps.push({ x: n.x + (dx / d) * 0.9 + (dz / d) * 0.6, z: n.z + (dz / d) * 0.9 - (dx / d) * 0.6 });
  }

  const gather: Point[] = [];
  const gr = r1 - STREET * 0.9;
  for (let i = 0; i < 14; i++) {
    const a = towardRiver + (i / 14) * 2 * Math.PI + 0.15;
    gather.push({ x: c.x + Math.cos(a) * gr, z: c.z + Math.sin(a) * gr });
  }
  if (ship) {
    gather.length = 0;
    // The quay on the embankment, beside the moored ship.
    for (let i = 0; i < 12; i++) gather.push({ x: plot.x - 7 + i * 1.3, z: quayZ + (i % 2) * 0.8 * -toRiver });
  }

  const streets: Neighbourhood["streets"] = [
    { points: ring1Keys.map((k) => nodeAt(nodes, k)), width: STREET, closed: true },
    { points: ring2Keys.map((k) => nodeAt(nodes, k)), width: STREET, closed: true },
  ];
  for (const [a, b] of laneEdges) {
    edges.push([a, b]);
    if (b !== hub) streets.push({ points: [nodeAt(nodes, a), nodeAt(nodes, b)], width: a === square ? STREET * 1.3 : STREET, closed: false });
  }

  const wander = nodes.filter((n) => n.key !== hub && n.key !== square && !n.key.includes("exit")).map((n) => n.key);
  return { plot, landmark, hub, gather, houses, lamps, streets, nodes, edges, exits, wander };
}

function nodeAt(nodes: LocalNode[], k: string): Point {
  const n = nodes.find((m) => m.key === k);
  if (!n) throw new Error(`no node ${k}`);
  return { x: n.x, z: n.z };
}

function loop(keys: string[], edges: [string, string][]): void {
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i];
    const b = keys[(i + 1) % keys.length];
    if (a && b && a !== b) edges.push([a, b]);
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
