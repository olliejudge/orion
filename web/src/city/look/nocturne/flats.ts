// The painted backdrops: the last two skylines of the set are not built at
// all. Each is a band with a skyline painted on a canvas (thin leaning
// spires over a ragged band of rooftops), coloured by its depth layer, like
// the painted cloth at the back of a stage. The cloth hangs on a curve that
// wraps round the back and both sides of the set, far beyond the rows, so the
// skyline goes on at any yaw the camera allows. A flat only works seen from
// low and square on: it fades out as the camera rises over it or turns to
// see it edge on, and the rim's mist and the far spires take over.

import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, RepeatWrapping, SRGBColorSpace, Vector2 } from "three";
import { MOON_DIR } from "./atmo";
import type { Kit } from "./kit";
import { RIM, tone } from "./style";

export interface BackdropOpts {
  /** Half widths of the ellipse the cloth hangs on: across the city (x) and back from the river (z). */
  rx: number;
  rz: number;
  height: number;
  layer: number;
  /** Brightness within the layer. */
  k: number;
  /** Spires painted on one width of cloth. */
  count: number;
}

/** How far round the cloth wraps either side of straight back (radians from -z). */
export const BACKDROP_WRAP = 1.95;
/** World units of cloth per painted width. */
const CLOTH = 1100;

/** The cloth's surface: an elliptical band from angle -wrap to +wrap, uv.x in painted widths. */
export function clothGeometry(rx: number, rz: number, height: number, wrap = BACKDROP_WRAP, segments = 72): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let run = 0;
  let px = 0;
  let pz = 0;
  for (let i = 0; i <= segments; i++) {
    const a = -wrap + (2 * wrap * i) / segments;
    const x = rx * Math.sin(a);
    const z = -rz * Math.cos(a);
    if (i > 0) run += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
    pos.push(x, -2, z, x, height - 2, z);
    uv.push(run / CLOTH, 0, run / CLOTH, 1);
    if (i > 0) {
      const b = (i - 1) * 2;
      index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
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
    // Kept clear of the cloth's seam, so the repeat never cuts a spire.
    const cx = kit.rr(40, W - 40);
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
  t.wrapS = RepeatWrapping;
  const mat = new MeshBasicMaterial({ map: t, color: tone(o.layer, o.k), transparent: true, depthWrite: false, alphaTest: 0.02 });
  const fade = { value: [o.rx, o.rz] };
  const mist = { value: new Color(RIM.color) };
  const moon = { value: new Vector2(MOON_DIR.x, MOON_DIR.z).normalize() };
  mat.onBeforeCompile = (s) => {
    s.uniforms.uCloth = fade;
    s.uniforms.uMist = mist;
    s.uniforms.uMoon = moon;
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec2 uCloth; uniform vec3 uMist; uniform vec2 uMoon;").replace(
      "#include <alphatest_fragment>",
      /* glsl */ `{
        // Square on and from low only: fade as the camera climbs over the
        // cloth (its elevation seen from here) or turns to see it edge on.
        vec3 V = normalize(cameraPosition - vFogW);
        vec2 n = -normalize(vFogW.xz / (uCloth * uCloth));
        float square = dot(normalize(V.xz + vec2(1e-5)), n);
        diffuseColor.a *= smoothstep(0.12, 0.35, square) * (1.0 - smoothstep(0.12, 0.24, V.y));
        // Away from the moon there is no bright sky behind the cloth to keep
        // it pale: paint it in the rim's mist, a shade darker, so it reads as
        // a far skyline over the mist bank rather than dark rocks.
        float side = 1.0 - smoothstep(0.35, 0.9, dot(normalize(vFogW.xz), uMoon));
        diffuseColor.rgb = mix(diffuseColor.rgb, uMist * 0.82, side * 0.85);
      }
      #include <alphatest_fragment>`,
    );
  };
  mat.customProgramCacheKey = () => "cloth";
  const m = new Mesh(clothGeometry(o.rx, o.rz, o.height), mat);
  m.renderOrder = -5;
  m.frustumCulled = false;
  kit.extras.push(m);
}
