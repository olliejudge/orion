// The bridges: solid Victorian river bridges, a little crooked. Three
// elliptical stone arches on two piers that stand in the water with
// pointed cutwaters, a cornice under a road deck that humps over the river
// to plan BRIDGE (so figures walk on it), stone parapets with coping, short
// ramps down onto the embankment roads, and gas lamps on pedestals over the
// piers and at the ends, whose light the river reflects. Every bridge reuses
// one set of geometry (built once, placed by a matrix); only the lamps and
// the parapets' small irregularities differ. No curls.

import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Path, Shape } from "three";
import { BRIDGE, RIVER, riverZ } from "../../plan/layout";
import { Kit, mul, noise, RY, T } from "./kit";
import { P, tone } from "./style";

/** Half the bridge's width, outside the parapets (the plan's walk plus parapet). */
export const BRIDGE_HALF_WIDTH = BRIDGE.walk + 0.4;
/** How far the ramp runs past each end of the span, down to the road. */
const RAMP = 1.3;
/** Pier centres either side of the middle, and half a pier's length along the span. */
const PIER = 8;
const PIER_HALF = 1.1;
/** How far a cutwater's point stands out from the bridge's face. */
const NOSE = 1.6;
/** Deck slab: from the road down to the cornice. */
const DECK = 0.55;
const SPRING = RIVER.waterY + 0.5;
const PARAPET = 0.95;

/** Height of the road at `u` along the span (0 = the river's centre line): the plan's hump, then a ramp to the road. */
export function deckY(u: number): number {
  const a = Math.abs(u);
  if (a <= BRIDGE.halfSpan) return BRIDGE.deck + BRIDGE.rise * (1 - (u / BRIDGE.halfSpan) ** 2);
  return BRIDGE.deck + (0.03 - BRIDGE.deck) * Math.min(1, (a - BRIDGE.halfSpan) / RAMP);
}

const END = BRIDGE.halfSpan + RAMP;

interface Arch {
  /** Centre along the span, half its width, its crown above the springing line. */
  c: number;
  a: number;
  b: number;
}

function arches(): Arch[] {
  const sideA = (RIVER.halfWidth - 1 - (PIER + PIER_HALF)) / 2;
  const sideC = PIER + PIER_HALF + sideA;
  const crown = (u: number, ring: number): number => deckY(u) - DECK - ring - SPRING;
  return [
    { c: 0, a: PIER - PIER_HALF, b: crown(0, 0.5) },
    { c: -sideC, a: sideA, b: crown(sideC, 0.45) },
    { c: sideC, a: sideA, b: crown(sideC, 0.45) },
  ];
}

/** The half ellipse of an arch, springing to springing, as points in the span's (u, y) plane. */
function archCurve(ar: Arch, grow: number, n: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = Math.PI * (1 - i / n);
    pts.push([ar.c + (ar.a + grow) * Math.cos(t), SPRING + (ar.b + grow) * Math.sin(t)]);
  }
  return pts;
}

/** Extrudes a profile drawn in the span's (u, y) plane across the bridge, from v0 to v1, and turns it so u runs along world z and v along world x. */
function across(shape: Shape, v0: number, v1: number, curveSegments = 12): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: v1 - v0, bevelEnabled: false, curveSegments });
  g.translate(0, 0, v0);
  // (u, y, v) -> world (x = v, y, z = u).
  g.rotateY(-Math.PI / 2);
  g.scale(-1, 1, 1);
  return flipWinding(g);
}

/** Mirroring turns faces inside out: put them back. */
function flipWinding(g: BufferGeometry): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const p = ng.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const x = p.getX(i + 1);
    const y = p.getY(i + 1);
    const z = p.getZ(i + 1);
    p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    p.setXYZ(i + 2, x, y, z);
  }
  ng.deleteAttribute("normal");
  ng.deleteAttribute("uv");
  return ng;
}

/**
 * A box swept along the span, from u0 to u1 in n steps, across from v0 to
 * v1, between bottom(u) and top(u): parapets, coping, cornices, the road.
 */
export function sweepAlong(u0: number, u1: number, n: number, v0: number, v1: number, bottom: (u: number) => number, top: (u: number) => number): BufferGeometry {
  const pos: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  // world: x = v, z = u
  const P4 = (u: number): number[][] => [
    [v0, bottom(u), u],
    [v1, bottom(u), u],
    [v1, top(u), u],
    [v0, top(u), u],
  ];
  for (let i = 0; i < n; i++) {
    const ua = u0 + ((u1 - u0) * i) / n;
    const ub = u0 + ((u1 - u0) * (i + 1)) / n;
    const [a0, a1, a2, a3] = P4(ua) as [number[], number[], number[], number[]];
    const [b0, b1, b2, b3] = P4(ub) as [number[], number[], number[], number[]];
    quad(a3, a2, b2, b3); // top
    quad(a1, a0, b0, b1); // bottom
    quad(a2, a1, b1, b2); // +v side
    quad(a0, a3, b3, b0); // -v side
  }
  const [s0, s1, s2, s3] = P4(u0) as [number[], number[], number[], number[]];
  const [e0, e1, e2, e3] = P4(u1) as [number[], number[], number[], number[]];
  quad(s0, s1, s2, s3);
  quad(e1, e0, e3, e2);
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  return g;
}

/** A pier's plan: long along the span, pointed both ways across it. */
function pierPlan(nose: number): [number, number][] {
  const w = BRIDGE_HALF_WIDTH;
  return [
    [-PIER_HALF, -w],
    [0, -w - nose],
    [PIER_HALF, -w],
    [PIER_HALF, w],
    [0, w + nose],
    [-PIER_HALF, w],
  ];
}

/** A solid between two plans (u, v) at y0 and y1 with the same number of corners: a prism, or a sloped cap. */
function loft(lo: [number, number][], y0: number, hi: [number, number][], y1: number): BufferGeometry {
  const pos: number[] = [];
  const n = lo.length;
  const L = (i: number): number[] => {
    const [u, v] = lo[i % n] as [number, number];
    return [v, y0, u];
  };
  const H = (i: number): number[] => {
    const [u, v] = hi[i % n] as [number, number];
    return [v, y1, u];
  };
  for (let i = 0; i < n; i++) pos.push(...L(i), ...H(i + 1), ...L(i + 1), ...L(i), ...H(i), ...H(i + 1));
  for (let i = 1; i < n - 1; i++) pos.push(...H(0), ...H(i + 1), ...H(i), ...L(0), ...L(i), ...L(i + 1));
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  return g;
}

interface BridgeGeo {
  stone: BufferGeometry[];
  trim: BufferGeometry[];
  road: BufferGeometry;
}

let cached: BridgeGeo | null = null;

/** The bridge's geometry, once, in its own frame (x across, z along the span, centred on the river). */
function geometry(): BridgeGeo {
  if (cached) return cached;
  const w = BRIDGE_HALF_WIDTH;
  const bottom = RIVER.waterY - 2;
  // The body: spandrels up to the road, solid over the banks, the arches cut out.
  const body = new Shape();
  const bank = RIVER.halfWidth - 0.4;
  body.moveTo(-END, -0.6);
  body.lineTo(-END, deckY(-END));
  for (let i = 1; i <= 40; i++) {
    const u = -END + (2 * END * i) / 40;
    body.lineTo(u, deckY(u));
  }
  body.lineTo(END, -0.6);
  body.lineTo(bank, -0.6);
  body.lineTo(bank, bottom);
  body.lineTo(-bank, bottom);
  body.lineTo(-bank, -0.6);
  body.closePath();
  const archList = arches();
  for (const ar of archList) {
    const hole = new Path();
    hole.moveTo(ar.c - ar.a, bottom + 0.8);
    for (const [u, y] of archCurve(ar, 0, 18)) hole.lineTo(u, y);
    hole.lineTo(ar.c + ar.a, bottom + 0.8);
    hole.closePath();
    body.holes.push(hole);
  }
  const stone: BufferGeometry[] = [across(body, -w + 0.12, w - 0.12)];
  // Piers with cutwaters, each capped by a sloped starling that meets the face.
  const capY = SPRING + 0.25;
  for (const c of [-PIER, PIER]) {
    const plan = pierPlan(NOSE).map(([u, v]) => [u + c, v] as [number, number]);
    const flat = pierPlan(0.05).map(([u, v]) => [u * 0.8 + c, v] as [number, number]);
    stone.push(loft(plan, bottom, plan, capY), loft(plan, capY, flat, capY + 1.25));
  }
  // Trim: voussoir rings and keystones on both faces, the cornice under the deck, the coping.
  const trim: BufferGeometry[] = [];
  for (const ar of archList) {
    const ring = new Shape();
    const outer = archCurve(ar, 0.42, 18);
    const inner = archCurve(ar, 0, 18).reverse();
    ring.moveTo(...(outer[0] as [number, number]));
    for (const p of outer.slice(1)) ring.lineTo(...p);
    for (const p of inner) ring.lineTo(...p);
    ring.closePath();
    const key = new Shape();
    const ky = SPRING + ar.b;
    key.moveTo(ar.c - 0.28, ky - 0.05);
    key.lineTo(ar.c + 0.28, ky - 0.05);
    key.lineTo(ar.c + 0.36, ky + 0.62);
    key.lineTo(ar.c - 0.36, ky + 0.62);
    key.closePath();
    for (const s of [-1, 1]) {
      trim.push(across(ring, s > 0 ? w - 0.12 : -w - 0.02, s > 0 ? w + 0.02 : -w + 0.12));
      trim.push(across(key, s > 0 ? w - 0.12 : -w - 0.1, s > 0 ? w + 0.1 : -w + 0.12));
    }
  }
  const span = BRIDGE.halfSpan;
  trim.push(sweepAlong(-span, span, 32, -w - 0.12, w + 0.12, (u) => deckY(u) - DECK - 0.22, (u) => deckY(u) - DECK + 0.02));
  // Parapets: solid stone walls just outside the walk, with a coping and end posts.
  for (const s of [-1, 1]) {
    const v0 = s > 0 ? BRIDGE.walk + 0.05 : -w;
    const v1 = s > 0 ? w : -BRIDGE.walk - 0.05;
    stone.push(sweepAlong(-END + 0.3, END - 0.3, 36, v0, v1, (u) => deckY(u) - 0.2, (u) => deckY(u) + PARAPET));
    trim.push(sweepAlong(-END + 0.3, END - 0.3, 36, v0 - 0.07, v1 + 0.07, (u) => deckY(u) + PARAPET, (u) => deckY(u) + PARAPET + 0.13));
  }
  const road = sweepAlong(-END, END, 40, -BRIDGE.walk - 0.05, BRIDGE.walk + 0.05, (u) => deckY(u) - 0.05, (u) => deckY(u) + 0.012);
  cached = { stone, trim, road };
  return cached;
}

/** A lamp the bridge carries: on a pedestal in the parapet, its foot at deck height. */
export interface BridgeLamp {
  x: number;
  y: number;
  z: number;
  s: number;
  yaw: number;
}

/**
 * Builds the bridge at x = bx across the river, and returns the lamps on it
 * (the look plants them with its lamp posts).
 */
export function bridge(kit: Kit, bx: number): BridgeLamp[] {
  const g = geometry();
  const zc = riverZ(bx);
  const m = T(bx, 0, zc);
  for (const part of g.stone) kit.add(part, m, P.stone, 0);
  for (const part of g.trim) kit.add(part, m, tone(4, 1.25), 0);
  kit.add(g.road, m, P.street, 0);
  // Pedestals and lamps over the piers and at the ends, both sides; each
  // pedestal a touch out of true.
  const lamps: BridgeLamp[] = [];
  const w = BRIDGE_HALF_WIDTH;
  for (const u of [-BRIDGE.halfSpan + 0.6, -PIER, PIER, BRIDGE.halfSpan - 0.6])
    for (const s of [-1, 1]) {
      const y = deckY(u);
      const tilt = (noise(bx * 0.37 + u * 1.3 + s) - 0.5) * 0.06;
      const pm = mul(T(bx + s * (w - 0.2), y - 0.2, zc + u), RY(tilt));
      kit.box(mul(pm, T(0, (PARAPET + 0.75) / 2, 0)), 0.75, PARAPET + 0.75, 0.75, P.stone, 0);
      kit.box(mul(pm, T(0, PARAPET + 0.82, 0)), 0.92, 0.16, 0.92, P.trim, 0);
      lamps.push({ x: bx + s * (w - 0.2), y: y + PARAPET + 0.7, z: zc + u, s: 0.62, yaw: s > 0 ? Math.PI : 0 });
    }
  return lamps;
}
