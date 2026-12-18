// The walkable network: every plot's streets, the roads along both
// embankments, the bridges, and lanes between neighbouring plots. Agents
// route along it with Dijkstra.

import { EMBANKMENT_ROAD, RIVER, riverZ, type Bank, type CityPlan } from "./layout";
import { planNeighbourhood, type Neighbourhood, type Point } from "./neighbourhood";

export interface GraphNode extends Point {
  key: string;
}

export interface StreetGraph {
  nodes: Map<string, GraphNode>;
  adj: Map<string, { to: string; len: number }[]>;
}

export interface CityLayout {
  plan: CityPlan;
  hoods: Neighbourhood[];
  graph: StreetGraph;
  /** Embankment road centre lines (north, south), as polylines. */
  roads: Record<Bank, Point[]>;
  /** Lanes between plots and from plots to the road: drawn like streets. */
  links: [Point, Point][];
}

const ROAD_STEP = 10;
const LINK_REACH = 34;

export function roadZ(x: number, bank: Bank): number {
  return riverZ(x) + (bank === "north" ? -1 : 1) * (RIVER.halfWidth + EMBANKMENT_ROAD / 2 + 0.3);
}

export function buildLayout(plan: CityPlan): CityLayout {
  const hoods = plan.plots.map(planNeighbourhood);
  const nodes = new Map<string, GraphNode>();
  const adj = new Map<string, { to: string; len: number }[]>();
  const add = (n: GraphNode): void => {
    nodes.set(n.key, n);
    if (!adj.has(n.key)) adj.set(n.key, []);
  };
  const links: [Point, Point][] = [];
  const connect = (a: string, b: string, draw = false): void => {
    const na = nodes.get(a);
    const nb = nodes.get(b);
    if (!na || !nb || a === b) return;
    const len = Math.hypot(na.x - nb.x, na.z - nb.z);
    adj.get(a)?.push({ to: b, len });
    adj.get(b)?.push({ to: a, len });
    if (draw) links.push([na, nb]);
  };

  const roads: Record<Bank, Point[]> = { north: [], south: [] };
  for (const bank of ["north", "south"] as const) {
    let prev: string | null = null;
    for (let x = -plan.halfLength; x <= plan.halfLength + 0.01; x += ROAD_STEP) {
      const k = `road:${bank}:${Math.round(x)}`;
      add({ key: k, x, z: roadZ(x, bank) });
      roads[bank].push({ x, z: roadZ(x, bank) });
      if (prev) connect(prev, k);
      prev = k;
    }
  }
  const nearestRoad = (p: Point, bank: Bank): string => {
    const x = Math.round((p.x + plan.halfLength) / ROAD_STEP) * ROAD_STEP - plan.halfLength;
    const clamped = Math.max(-plan.halfLength, Math.min(plan.halfLength, x));
    return `road:${bank}:${Math.round(clamped)}`;
  };
  for (const bx of plan.bridges) {
    const n = `bridge:${Math.round(bx)}:n`;
    const s = `bridge:${Math.round(bx)}:s`;
    add({ key: n, x: bx, z: roadZ(bx, "north") });
    add({ key: s, x: bx, z: roadZ(bx, "south") });
    connect(n, s);
    connect(n, nearestRoad({ x: bx - ROAD_STEP / 2, z: 0 }, "north"));
    connect(n, nearestRoad({ x: bx + ROAD_STEP / 2, z: 0 }, "north"));
    connect(s, nearestRoad({ x: bx - ROAD_STEP / 2, z: 0 }, "south"));
    connect(s, nearestRoad({ x: bx + ROAD_STEP / 2, z: 0 }, "south"));
  }

  for (const h of hoods) {
    for (const n of h.nodes) add(n);
    for (const [a, b] of h.edges) connect(a, b);
  }
  // Plots facing the river join the road; the rest join their nearest neighbour.
  const exits = hoods.flatMap((h) => h.exits.map((e) => ({ ...e, hood: h, node: nodes.get(e.key) as GraphNode })));
  for (const e of exits) {
    if (e.river && e.hood.plot.row === 0) {
      connect(e.key, nearestRoad(e.node, e.hood.plot.bank), true);
      continue;
    }
    let best: (typeof exits)[number] | null = null;
    let bestD = LINK_REACH;
    for (const o of exits) {
      if (o.hood === e.hood || o.hood.plot.bank !== e.hood.plot.bank) continue;
      const d = Math.hypot(o.node.x - e.node.x, o.node.z - e.node.z);
      if (d < bestD) {
        best = o;
        bestD = d;
      }
    }
    if (best) connect(e.key, best.key, true);
    else if (e.river) connect(e.key, nearestRoad(e.node, e.hood.plot.bank), true);
  }
  // Any plot still cut off from the roads gets a lane to the nearest one.
  for (const h of hoods) {
    const reach = reachable({ nodes, adj }, h.hub);
    if ([...reach].some((k) => k.startsWith("road:"))) continue;
    const e = h.exits.find((x) => x.river) ?? h.exits[0];
    const n = e && nodes.get(e.key);
    if (e && n) connect(e.key, nearestRoad(n, h.plot.bank), true);
  }
  return { plan, hoods, graph: { nodes, adj }, roads, links };
}

/** The shortest route between two nodes, as node keys (empty if unreachable). */
export function route(g: StreetGraph, from: string, to: string): string[] {
  if (from === to) return [from];
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, string>();
  const open = new Set<string>([from]);
  while (open.size > 0) {
    let cur = "";
    let best = Infinity;
    for (const k of open) {
      const d = dist.get(k) ?? Infinity;
      if (d < best) {
        best = d;
        cur = k;
      }
    }
    open.delete(cur);
    if (cur === to) break;
    for (const { to: n, len } of g.adj.get(cur) ?? []) {
      const nd = best + len;
      if (nd < (dist.get(n) ?? Infinity)) {
        dist.set(n, nd);
        prev.set(n, cur);
        open.add(n);
      }
    }
  }
  if (!prev.has(to)) return [];
  const path = [to];
  let k = to;
  while (k !== from) {
    k = prev.get(k) ?? from;
    path.push(k);
  }
  return path.reverse();
}

/** The graph node nearest a point. */
export function nearestNode(g: StreetGraph, p: Point): string {
  let best = "";
  let bestD = Infinity;
  for (const n of g.nodes.values()) {
    const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = n.key;
    }
  }
  return best;
}

function reachable(g: StreetGraph, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length > 0) {
    const k = stack.pop() as string;
    for (const { to } of g.adj.get(k) ?? [])
      if (!seen.has(to)) {
        seen.add(to);
        stack.push(to);
      }
  }
  return seen;
}
