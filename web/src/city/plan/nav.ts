// Routing over the street graph: A* between two nodes, cached per pair, and
// the walking line a figure follows along a route: kept to the left of each
// pavement by its direction of travel, with its corners rounded so it never
// zig-zags at a node. Built once per layout; nothing here runs per frame.

import type { Point } from "./geom";
import type { StreetGraph } from "./streets";

/** A point on a walking line. `key`: the graph node it stands for, if any. `room`: how far sideways a figure may step from it and stay on the pavement. */
export interface PathPt extends Point {
  key?: string;
  room: number;
}

/** Routes kept, at most; past that the cache starts again. */
const CACHE = 8000;
/** Corners are rounded over at most this distance each side. */
const ROUND = 1.3;
/** A figure's own half width, kept off a pavement's edge. */
const BODY = 0.28;

export class Navigator {
  readonly graph: StreetGraph;
  /** Every door: the landmarks' (their hubs) and every house's. */
  readonly doors: string[];
  readonly #index = new Map<string, number>();
  readonly #keys: string[] = [];
  readonly #xs: Float64Array;
  readonly #zs: Float64Array;
  readonly #adj: { to: number; len: number }[][] = [];
  readonly #cache = new Map<string, readonly string[]>();
  /** A* runs since the layout was built (for tests and budgets). */
  searches = 0;

  constructor(graph: StreetGraph, doors: string[]) {
    this.graph = graph;
    this.doors = doors;
    for (const k of graph.nodes.keys()) {
      this.#index.set(k, this.#keys.length);
      this.#keys.push(k);
    }
    this.#xs = new Float64Array(this.#keys.length);
    this.#zs = new Float64Array(this.#keys.length);
    this.#keys.forEach((k, i) => {
      const n = graph.nodes.get(k);
      this.#xs[i] = n?.x ?? 0;
      this.#zs[i] = n?.z ?? 0;
      this.#adj.push((graph.adj.get(k) ?? []).map((e) => ({ to: this.#index.get(e.to) ?? 0, len: e.len })));
    });
  }

  /** The shortest route between two nodes, as node keys (empty if unreachable). Cached. */
  route(from: string, to: string): readonly string[] {
    const ck = `${from}>${to}`;
    const hit = this.#cache.get(ck);
    if (hit) return hit;
    const keys = this.#search(from, to);
    if (this.#cache.size >= CACHE) this.#cache.clear();
    this.#cache.set(ck, keys);
    return keys;
  }

  /** Half the walkable width of the edge between two adjacent nodes. */
  width(a: string, b: string): number {
    return this.graph.adj.get(a)?.find((e) => e.to === b)?.w ?? 0.5;
  }

  /** The door nearest a point. */
  nearestDoor(p: Point): string {
    let best = this.doors[0] ?? "";
    let bestD = Infinity;
    for (const k of this.doors) {
      const n = this.graph.nodes.get(k);
      if (!n) continue;
      const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  }

  point(key: string): Point {
    const i = this.#index.get(key);
    return i === undefined ? { x: 0, z: 0 } : { x: this.#xs[i] ?? 0, z: this.#zs[i] ?? 0 };
  }

  /**
   * The line a figure walks along a route. `lane` (about 0.6..1.2) is how far
   * left of the centre it keeps, as a share of the room there; `end`, a spot
   * off the graph to finish at (reached straight from the last node);
   * `skipFirst`, leave out the first node (the figure is already there).
   */
  walk(keys: readonly string[], lane: number, end: Point | null = null, skipFirst = false): PathPt[] {
    const P: Point[] = keys.map((k) => this.point(k));
    const W: number[] = [];
    for (let i = 0; i + 1 < keys.length; i++) W.push(this.width(keys[i] as string, keys[i + 1] as string));
    const K: (string | undefined)[] = [...keys];
    if (end) {
      P.push(end);
      W.push(0.6);
      K.push(undefined);
    }
    const n = P.length;
    if (n === 0) return [];
    // How far left of the centre line to keep on each edge.
    const off = W.map((w) => Math.max(0, Math.min(1.1, (w - BODY) * 0.55 * lane)));
    const left: Point[] = [];
    for (let i = 0; i + 1 < n; i++) {
      const a = P[i] as Point;
      const b = P[i + 1] as Point;
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      left.push({ x: (b.z - a.z) / l, z: -(b.x - a.x) / l });
    }
    // Offset vertices: the ends stay on their node (a door, a spot); corners mitre.
    const V: PathPt[] = P.map((p, i) => {
      const room = (w: number | undefined, o: number | undefined): number => Math.max(0, (w ?? 0.5) - BODY - (o ?? 0));
      if (i === 0 || i === n - 1) return { ...p, key: K[i], room: 0 };
      const n0 = left[i - 1] as Point;
      const n1 = left[i] as Point;
      const o0 = off[i - 1] ?? 0;
      const o1 = off[i] ?? 0;
      let mx = n0.x + n1.x;
      let mz = n0.z + n1.z;
      const ml = Math.hypot(mx, mz);
      let len: number;
      if (ml < 0.3) {
        mx = n1.x;
        mz = n1.z;
        len = o1;
      } else {
        mx /= ml;
        mz /= ml;
        len = Math.min(((o0 + o1) / 2) / Math.max(0.6, mx * n1.x + mz * n1.z), 1.6);
      }
      return { x: p.x + mx * len, z: p.z + mz * len, key: K[i], room: Math.min(room(W[i - 1], o0), room(W[i], o1)) };
    });
    // Round each corner with a short curve; the node's key rides on its middle.
    const out: PathPt[] = [V[0] as PathPt];
    for (let i = 1; i < n - 1; i++) {
      const a = V[i - 1] as PathPt;
      const v = V[i] as PathPt;
      const b = V[i + 1] as PathPt;
      const la = Math.hypot(v.x - a.x, v.z - a.z);
      const lb = Math.hypot(b.x - v.x, b.z - v.z);
      const turn = la > 1e-6 && lb > 1e-6 ? Math.acos(Math.max(-1, Math.min(1, ((v.x - a.x) * (b.x - v.x) + (v.z - a.z) * (b.z - v.z)) / (la * lb)))) : 0;
      const c = Math.min(ROUND, la * 0.45, lb * 0.45);
      if (turn < 0.12 || c < 0.05) {
        out.push(v);
        continue;
      }
      const A = { x: v.x - ((v.x - a.x) / la) * c, z: v.z - ((v.z - a.z) / la) * c };
      const B = { x: v.x + ((b.x - v.x) / lb) * c, z: v.z + ((b.z - v.z) / lb) * c };
      const q = (t: number): Point => ({ x: (1 - t) ** 2 * A.x + 2 * (1 - t) * t * v.x + t * t * B.x, z: (1 - t) ** 2 * A.z + 2 * (1 - t) * t * v.z + t * t * B.z });
      out.push({ ...A, room: v.room }, { ...q(0.25), room: v.room }, { ...q(0.5), key: v.key, room: v.room }, { ...q(0.75), room: v.room }, { ...B, room: v.room });
    }
    if (n > 1) out.push(V[n - 1] as PathPt);
    if (skipFirst) out.shift();
    return out;
  }

  #search(from: string, to: string): string[] {
    if (from === to) return this.#index.has(from) ? [from] : [];
    const s = this.#index.get(from);
    const t = this.#index.get(to);
    if (s === undefined || t === undefined) return [];
    this.searches++;
    const count = this.#keys.length;
    const g = new Float64Array(count).fill(Infinity);
    const prev = new Int32Array(count).fill(-1);
    const closed = new Uint8Array(count);
    const tx = this.#xs[t] ?? 0;
    const tz = this.#zs[t] ?? 0;
    const h = (i: number): number => Math.hypot((this.#xs[i] ?? 0) - tx, (this.#zs[i] ?? 0) - tz);
    const heap = new Heap();
    g[s] = 0;
    heap.push(s, h(s));
    while (heap.size > 0) {
      const cur = heap.pop();
      if (cur === t) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const gc = g[cur] ?? Infinity;
      for (const e of this.#adj[cur] ?? []) {
        const ng = gc + e.len;
        if (ng < (g[e.to] ?? Infinity)) {
          g[e.to] = ng;
          prev[e.to] = cur;
          heap.push(e.to, ng + h(e.to));
        }
      }
    }
    if (prev[t] === -1) return [];
    const path: string[] = [];
    for (let i = t; i !== -1; i = prev[i] ?? -1) path.push(this.#keys[i] as string);
    return path.reverse();
  }
}

/** A binary min-heap of node indices by priority. */
class Heap {
  #ids: number[] = [];
  #pri: number[] = [];

  get size(): number {
    return this.#ids.length;
  }

  push(id: number, p: number): void {
    const ids = this.#ids;
    const pri = this.#pri;
    let i = ids.length;
    ids.push(id);
    pri.push(p);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((pri[up] ?? 0) <= p) break;
      ids[i] = ids[up] as number;
      pri[i] = pri[up] as number;
      i = up;
    }
    ids[i] = id;
    pri[i] = p;
  }

  pop(): number {
    const ids = this.#ids;
    const pri = this.#pri;
    const top = ids[0] as number;
    const lastId = ids.pop() as number;
    const lastP = pri.pop() as number;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && (pri[r] ?? 0) < (pri[l] ?? 0) ? r : l;
        if ((pri[c] ?? 0) >= lastP) break;
        ids[i] = ids[c] as number;
        pri[i] = pri[c] as number;
        i = c;
      }
      ids[i] = lastId;
      pri[i] = lastP;
    }
    return top;
  }
}
