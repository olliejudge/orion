// The walkable network: every plot's streets, the roads along both
// embankments, the bridges, and lanes between neighbouring plots. Agents
// route along it with A* (plan/nav.ts). Every edge carries the half width
// figures may walk in; every house and landmark has a door node on its street.

import { boxBoxDist, segBoxDist } from "./geom";
import { BRIDGE, EMBANKMENT_ROAD, RIVER, ROAD_WALK, riverZ, VANISHING_STREET, type Bank, type CityPlan } from "./layout";
import { Navigator } from "./nav";
import { houseBox, planNeighbourhood, type Neighbourhood, type Point } from "./neighbourhood";

export interface GraphNode extends Point {
  key: string;
}

export interface StreetGraph {
  nodes: Map<string, GraphNode>;
  /** `w`: half the width figures may walk in along the edge. */
  adj: Map<string, { to: string; len: number; w: number }[]>;
}

export interface CityLayout {
  plan: CityPlan;
  hoods: Neighbourhood[];
  graph: StreetGraph;
  /** Embankment road centre lines (north, south), as polylines. */
  roads: Record<Bank, Point[]>;
  /** Lanes between plots and from plots to the road: drawn like streets. */
  links: [Point, Point][];
  /** Routes, doors and walking paths over `graph`. */
  nav: Navigator;
}

const ROAD_STEP = 10;
const LINK_REACH = 34;
/** Half width of a lane between plots (drawn 1.9 wide). */
const LINK_WALK = 0.85;
/** Half width of the step from a house's door to its street. */
export const DOOR_WALK = 0.5;

export function roadZ(x: number, bank: Bank): number {
  return riverZ(x) + (bank === "north" ? -1 : 1) * (RIVER.halfWidth + EMBANKMENT_ROAD / 2 + 0.3);
}

export function buildLayout(plan: CityPlan): CityLayout {
  const hoods = plan.plots.map(planNeighbourhood);
  const nodes = new Map<string, GraphNode>();
  const adj = new Map<string, { to: string; len: number; w: number }[]>();
  const add = (n: GraphNode): void => {
    nodes.set(n.key, n);
    if (!adj.has(n.key)) adj.set(n.key, []);
  };
  const links: [Point, Point][] = [];
  const connect = (a: string, b: string, w: number, draw = false): void => {
    const na = nodes.get(a);
    const nb = nodes.get(b);
    if (!na || !nb || a === b) return;
    const len = Math.hypot(na.x - nb.x, na.z - nb.z);
    adj.get(a)?.push({ to: b, len, w });
    adj.get(b)?.push({ to: a, len, w });
    if (draw) links.push([na, nb]);
  };

  const roads: Record<Bank, Point[]> = { north: [], south: [] };
  for (const bank of ["north", "south"] as const) {
    let prev: string | null = null;
    for (let x = -plan.halfLength; x <= plan.halfLength + 0.01; x += ROAD_STEP) {
      const k = `road:${bank}:${Math.round(x)}`;
      add({ key: k, x, z: roadZ(x, bank) });
      roads[bank].push({ x, z: roadZ(x, bank) });
      if (prev) connect(prev, k, ROAD_WALK);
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
    connect(n, s, BRIDGE.walk);
    connect(n, nearestRoad({ x: bx - ROAD_STEP / 2, z: 0 }, "north"), ROAD_WALK);
    connect(n, nearestRoad({ x: bx + ROAD_STEP / 2, z: 0 }, "north"), ROAD_WALK);
    connect(s, nearestRoad({ x: bx - ROAD_STEP / 2, z: 0 }, "south"), ROAD_WALK);
    connect(s, nearestRoad({ x: bx + ROAD_STEP / 2, z: 0 }, "south"), ROAD_WALK);
  }

  for (const h of hoods) {
    for (const n of h.nodes) add(n);
    for (const [a, b, w] of h.edges) connect(a, b, w);
  }
  // Plots facing the river join the road; the rest join their nearest neighbour.
  const exits = hoods.flatMap((h) => h.exits.map((e) => ({ ...e, hood: h, node: nodes.get(e.key) as GraphNode })));
  for (const e of exits) {
    if (e.river && e.hood.plot.row === 0) {
      connect(e.key, nearestRoad(e.node, e.hood.plot.bank), LINK_WALK, true);
      continue;
    }
    let best: (typeof exits)[number] | null = null;
    let bestD = LINK_REACH;
    for (const o of exits) {
      if (o.hood === e.hood || o.hood.plot.bank !== e.hood.plot.bank) continue;
      // No lane across the vanishing street (layout.ts, VANISHING_STREET).
      if (e.hood.plot.bank === "north" && (o.node.x - VANISHING_STREET.x) * (e.node.x - VANISHING_STREET.x) < 0) continue;
      const d = Math.hypot(o.node.x - e.node.x, o.node.z - e.node.z);
      if (d < bestD) {
        best = o;
        bestD = d;
      }
    }
    if (best) connect(e.key, best.key, LINK_WALK, true);
    else if (e.river) connect(e.key, nearestRoad(e.node, e.hood.plot.bank), LINK_WALK, true);
  }
  // Any plot still cut off from the roads gets a lane to the nearest one.
  for (const h of hoods) {
    const reach = reachable({ nodes, adj }, h.hub);
    if ([...reach].some((k) => k.startsWith("road:"))) continue;
    const e = h.exits.find((x) => x.river) ?? h.exits[0];
    const n = e && nodes.get(e.key);
    if (e && n) connect(e.key, nearestRoad(n, h.plot.bank), LINK_WALK, true);
  }
  cullHouses(hoods, roads, links);
  const graph = { nodes, adj };
  const doors = attachDoors(graph, hoods);
  return { plan, hoods, graph, roads, links, nav: new Navigator(graph, doors) };
}

/** The shortest route between two nodes, as node keys (empty if unreachable). Uncached: use `layout.nav`. */
export function route(g: StreetGraph, from: string, to: string): string[] {
  return [...new Navigator(g, []).route(from, to)];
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

/**
 * Takes out houses that stand on a road, on a lane between plots, on another
 * plot's street or in another plot's landmark: where plots crowd each other
 * the terraces give way to the streets.
 */
function cullHouses(hoods: Neighbourhood[], roads: Record<Bank, Point[]>, links: [Point, Point][]): void {
  const roadHalf = EMBANKMENT_ROAD / 2 + 0.15;
  for (const h of hoods) {
    const near = hoods.filter((o) => o !== h && Math.hypot(o.plot.x - h.plot.x, o.plot.z - h.plot.z) < o.plot.radius + h.plot.radius + 24);
    const segs: { a: Point; b: Point; w: number }[] = [];
    for (const o of near) {
      const pos = new Map(o.nodes.map((n) => [n.key, n]));
      for (const [a, b, w] of o.edges) {
        const pa = pos.get(a);
        const pb = pos.get(b);
        if (pa && pb) segs.push({ a: pa, b: pb, w });
      }
    }
    for (const [a, b] of links) segs.push({ a, b, w: LINK_WALK + 0.1 });
    for (const bank of ["north", "south"] as const) {
      const line = roads[bank];
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1] as Point;
        const b = line[i] as Point;
        if (Math.abs(a.x - h.plot.x) < h.plot.radius + 30) segs.push({ a, b, w: roadHalf });
      }
    }
    const reach = h.plot.radius + 24;
    const close = segs.filter((sg) => segDistTo(h.plot, sg.a, sg.b) < reach);
    h.houses = h.houses.filter((hs) => {
      const hb = houseBox(hs);
      const r = Math.hypot(hb.hx, hb.hz);
      for (const sg of close) if (segDistTo(hb, sg.a, sg.b) < r + sg.w + 0.1 && segBoxDist(sg.a, sg.b, hb) < sg.w + 0.1) return false;
      for (const o of near) if (o.footprint && boxBoxDist(o.footprint, hb) < 0.4) return false;
      return true;
    });
  }
}

/**
 * Gives every house a door node on its own street: the street edge nearest
 * the door is split where the door meets it, and a short step joins the two.
 * Returns every door's key, the landmarks' (their hubs) first.
 */
function attachDoors(g: StreetGraph, hoods: Neighbourhood[]): string[] {
  const doors: string[] = hoods.map((h) => h.hub);
  const link = (a: string, b: string, w: number): void => {
    const na = g.nodes.get(a);
    const nb = g.nodes.get(b);
    if (!na || !nb) return;
    const len = Math.hypot(na.x - nb.x, na.z - nb.z);
    g.adj.get(a)?.push({ to: b, len, w });
    g.adj.get(b)?.push({ to: a, len, w });
  };
  const unlink = (a: string, b: string): void => {
    g.adj.set(a, (g.adj.get(a) ?? []).filter((e) => e.to !== b));
    g.adj.set(b, (g.adj.get(b) ?? []).filter((e) => e.to !== a));
  };
  for (const h of hoods) {
    const edges = h.edges.map(([a, b, w]) => ({ a, b, w, pa: g.nodes.get(a) as GraphNode, pb: g.nodes.get(b) as GraphNode }));
    const splits = new Map<number, { t: number; key: string; door: string }[]>();
    // Each door steps onto the nearest street it can reach without cutting
    // across another house; a house with no such street is left out.
    const boxes = h.houses.map(houseBox);
    if (h.footprint) boxes.push(h.footprint);
    const choice = h.houses.map((hs, i) => {
      const options = edges
        .map((e, j) => ({ e, j, d: segDistTo(hs.door, e.pa, e.pb) }))
        .filter(({ e }) => e.a !== h.hub && e.b !== h.hub)
        .sort((p, q) => p.d - q.d)
        .slice(0, 4);
      for (const o of options) {
        const len = Math.hypot(o.e.pb.x - o.e.pa.x, o.e.pb.z - o.e.pa.z) || 1;
        const t = Math.max(0, Math.min(1, ((hs.door.x - o.e.pa.x) * (o.e.pb.x - o.e.pa.x) + (hs.door.z - o.e.pa.z) * (o.e.pb.z - o.e.pa.z)) / (len * len)));
        const meet = t * len < 0.5 ? o.e.pa : (1 - t) * len < 0.5 ? o.e.pb : { x: o.e.pa.x + (o.e.pb.x - o.e.pa.x) * t, z: o.e.pa.z + (o.e.pb.z - o.e.pa.z) * t };
        const reach = Math.hypot(meet.x - hs.door.x, meet.z - hs.door.z) + 1;
        if (boxes.every((b, k) => k === i || Math.hypot(b.x - hs.door.x, b.z - hs.door.z) > reach + Math.hypot(b.hx, b.hz) || segBoxDist(hs.door, meet, b) > 0.05)) return { ...o, t, len };
      }
      return null;
    });
    h.houses = h.houses.filter((_, i) => choice[i]);
    choice
      .filter((c) => c !== null)
      .forEach((c, i) => {
        const hs = h.houses[i];
        if (!hs) return;
        const key = `${h.plot.project.id}:door${i}`;
        g.nodes.set(key, { key, x: hs.door.x, z: hs.door.z });
        g.adj.set(key, []);
        doors.push(key);
        const { e, t, len, j } = c;
        if (t * len < 0.5) link(key, e.a, DOOR_WALK);
        else if ((1 - t) * len < 0.5) link(key, e.b, DOOR_WALK);
        else {
          const list = splits.get(j) ?? [];
          list.push({ t, key: `${key}:step`, door: key });
          splits.set(j, list);
        }
      });
    for (const [j, list] of splits) {
      const e = edges[j];
      if (!e) continue;
      list.sort((p, q) => p.t - q.t);
      unlink(e.a, e.b);
      let prev = e.a;
      for (const s of list) {
        g.nodes.set(s.key, { key: s.key, x: e.pa.x + (e.pb.x - e.pa.x) * s.t, z: e.pa.z + (e.pb.z - e.pa.z) * s.t });
        g.adj.set(s.key, []);
        link(prev, s.key, e.w);
        link(s.key, s.door, DOOR_WALK);
        prev = s.key;
      }
      link(prev, e.b, e.w);
    }
  }
  return doors;
}

function segDistTo(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}
