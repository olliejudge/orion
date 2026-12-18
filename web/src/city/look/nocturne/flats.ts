// The painted backdrops: the last two skylines of the set are not built at
// all. Each is one plane with a skyline painted on a canvas (thin leaning
// spires over a ragged band of rooftops), cut out with an alpha test and
// coloured by its depth layer, like the painted cloth at the back of a stage.

import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from "three";
import type { Kit } from "./kit";
import { tone } from "./style";

export interface BackdropOpts {
  /** World z of the plane. */
  z: number;
  width: number;
  height: number;
  layer: number;
  /** Brightness within the layer. */
  k: number;
  /** Spires painted on it. */
  count: number;
}

export function backdrop(kit: Kit, o: BackdropOpts): void {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const x = c?.getContext("2d") ?? null;
  if (!c || !x) return;
  const W = 2048;
  const H = 256;
  c.width = W;
  c.height = H;
  x.fillStyle = "#fff";
  for (let i = 0; i < o.count; i++) {
    const cx = kit.rr(0, W);
    const w = kit.rr(8, 27);
    const h = kit.rr(55, 165);
    const lean = kit.rr(-0.16, 0.16) * h;
    const cap = kit.rr(25, 60);
    x.beginPath();
    x.moveTo(cx - w / 2, H);
    x.lineTo(cx - w * 0.44 + lean, H - h);
    x.lineTo(cx + lean * 1.3, H - h - cap);
    x.lineTo(cx + w * 0.44 + lean, H - h);
    x.lineTo(cx + w / 2, H);
    x.fill();
  }
  // The band of roofs: uneven, gabled, with the odd chimney.
  for (let px = 0; px < W; ) {
    const w = kit.rr(7, 16);
    const h = kit.rr(30, 55);
    x.beginPath();
    x.moveTo(px, H);
    x.lineTo(px, H - h);
    if (kit.r() < 0.6) x.lineTo(px + w / 2 + kit.rr(-2, 2), H - h - kit.rr(8, 22));
    x.lineTo(px + w, H - h + kit.rr(-4, 4));
    x.lineTo(px + w, H);
    x.fill();
    if (kit.r() < 0.3) x.fillRect(px + kit.rr(1, w - 3), H - h - kit.rr(8, 18), 2.5, 20);
    px += w - 0.5;
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  const m = new Mesh(new PlaneGeometry(o.width, o.height).translate(0, o.height / 2 - 2, o.z), new MeshBasicMaterial({ map: t, color: tone(o.layer, o.k), alphaTest: 0.5 }));
  m.renderOrder = -5;
  m.frustumCulled = false;
  kit.extras.push(m);
}
