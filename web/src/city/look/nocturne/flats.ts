// Skyline flats: the far layers of the city as cut-out profiles, like the
// painted flats at the back of a stage. One extruded outline per stretch of
// row (roofs, chimney stacks, the odd spire or dome), with a scatter of lit
// windows on its face. A few hundred triangles stand in for a hundred houses.

import { Color, ExtrudeGeometry, Shape, Vector2 } from "three";
import { FH, K, Kit, T } from "./kit";
import { P, SHAPE } from "./style";

export interface FlatOpts {
  z: number;
  x0: number;
  x1: number;
  floors: readonly [number, number];
  /** 0..1: how far the colour is pushed toward the haze. */
  haze: number;
  /** Leave gaps where something stands in front (a landmark that must read). */
  skip?: (x: number) => boolean;
}

const STRETCH = 80;

/** Builds one flat along x at depth z, facing +z (the river). */
export function flat(kit: Kit, o: FlatOpts): void {
  const haze = new Color(P.hazeCool).lerp(new Color(P.hazeWarm), 0.25);
  for (let s0 = o.x0; s0 < o.x1; s0 += STRETCH) {
    const s1 = Math.min(o.x1, s0 + STRETCH);
    const pts: Vector2[] = [new Vector2(s0, 0)];
    let x = s0;
    const wins: [number, number, number][] = [];
    while (x < s1) {
      const w = Math.min(s1 - x, kit.rr(SHAPE.width[0], SHAPE.width[1] * 1.3));
      if (o.skip?.(x + w / 2)) {
        pts.push(new Vector2(x, 0.5), new Vector2(x + w, 0.5));
        x += w;
        continue;
      }
      const fl = kit.rr(o.floors[0], o.floors[1]);
      const h = fl * FH;
      const kind = kit.r();
      pts.push(new Vector2(x, h));
      if (kind < 0.5) {
        // Gable end on.
        pts.push(new Vector2(x + w / 2 + kit.rr(-0.3, 0.3), h + w * kit.rr(0.35, 0.6)));
      } else if (kind < 0.8) {
        // Flat-topped with stacks.
        const n = 1 + Math.floor(kit.r() * 2);
        for (let i = 0; i < n; i++) {
          const cx = x + (w * (i + 1)) / (n + 1);
          const ch = kit.rr(SHAPE.chimney[0], SHAPE.chimney[1] * 1.3);
          pts.push(new Vector2(cx - 0.3, h), new Vector2(cx - 0.3, h + ch), new Vector2(cx + 0.3, h + ch), new Vector2(cx + 0.3, h));
        }
      } else if (kind < 0.985) {
        // Mansard.
        pts.push(new Vector2(x + 0.5, h + 1.6), new Vector2(x + w - 0.5, h + 1.6));
      } else {
        // A spire: tall, thin, not quite straight.
        const sx = x + w / 2;
        const sh = h * kit.rr(0.7, 1.3);
        pts.push(new Vector2(sx - 1.2, h), new Vector2(sx - 1.2, h + 2), new Vector2(sx + kit.rr(-0.6, 0.6), h + sh), new Vector2(sx + 1.2, h + 2), new Vector2(sx + 1.2, h));
      }
      pts.push(new Vector2(x + w, h));
      for (let f = 0; f < Math.floor(fl); f++) for (let b = 0; b < Math.floor(w / (1.2 * K * 2)); b++) if (kit.r() < 0.22) wins.push([x + 0.6 + b * 1.2, 1.05 + f * FH, 0]);
      x += w;
    }
    pts.push(new Vector2(s1, 0));
    const shape = new Shape(pts);
    const g = new ExtrudeGeometry(shape, { depth: 2, bevelEnabled: false });
    const col = new Color(kit.pick(P.walls)).lerp(haze, o.haze);
    kit.add(g, T(0, 0, o.z - 2), col, 0.6);
    g.dispose();
    const hm = T(0, 0, o.z);
    for (const [wx, wy] of wins) kit.win(hm, 0, 0, wx, wy, 0.5, 0.75, true);
  }
}
