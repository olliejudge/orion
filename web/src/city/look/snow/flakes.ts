// Falling snow: one draw call. Every flake is a point whose position is
// worked out in the vertex shader from its seed and the time, inside three
// nested boxes that wrap around the camera: a small dense one close in, a
// middle one, and a large sparse one that reaches back into the mist. The
// boxes are fixed in the world (only the wrap follows the camera), so flakes
// drift with a little wind and slide past each other with real parallax as
// the camera moves; near flakes are bigger and thicker, far ones thin out
// into the haze.

import { BufferGeometry, Color, Float32BufferAttribute, NormalBlending, Points, ShaderMaterial, Vector2, Vector3, type PerspectiveCamera } from "three";
import type { Tier } from "../../view/tier";

/** Flakes per tier (high 6,000, mid 2,000, low a few hundred). */
export const FLAKES: Record<Tier, number> = { high: 6000, mid: 2000, low: 360 };

/** The three depth boxes: edge length (world units), world flake size, share of the flakes. */
const BOXES = [
  { size: 26, flake: 0.05, share: 0.42 },
  { size: 90, flake: 0.12, share: 0.36 },
  { size: 300, flake: 0.3, share: 0.22 },
] as const;

/** Moonlit blue-white, never pure white. */
export const FLAKE_COLOUR = "#c4d4ec";

const VERTEX = /* glsl */ `
attribute vec4 aSeed;
attribute float aLayer;
uniform float uTime;
uniform vec3 uCenter0;
uniform vec3 uCenter1;
uniform vec3 uCenter2;
uniform vec3 uSize;
uniform vec3 uFlake;
uniform vec2 uWind;
uniform float uPx;
varying float vAlpha;
void main() {
  float S = aLayer < 0.5 ? uSize.x : aLayer < 1.5 ? uSize.y : uSize.z;
  vec3 c = aLayer < 0.5 ? uCenter0 : aLayer < 1.5 ? uCenter1 : uCenter2;
  float flake = aLayer < 0.5 ? uFlake.x : aLayer < 1.5 ? uFlake.y : uFlake.z;
  float fall = 0.55 + 0.45 * aSeed.w;
  float ph = aSeed.w * 40.0;
  vec3 p = aSeed.xyz * S;
  p.y -= uTime * fall;
  p.x += uTime * uWind.x + sin(uTime * (0.5 + 0.4 * aSeed.w) + ph) * 0.45;
  p.z += uTime * uWind.y + cos(uTime * (0.4 + 0.3 * aSeed.x) + ph) * 0.35;
  // Wrap into the box around c, and fade at its faces so nothing pops.
  vec3 lo = c - 0.5 * S;
  vec3 f = mod(p - lo, S) / S;
  vec3 w = (lo + f * S);
  vec3 edge = min(f, 1.0 - f);
  float fade = smoothstep(0.0, 0.12, min(edge.x, min(edge.y, edge.z)));
  vec4 mv = modelViewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.1);
  float px = flake * (0.75 + 0.5 * aSeed.y) * uPx / dist;
  // Sub-pixel flakes keep one pixel and lose opacity instead, so the far
  // snow thins into the mist rather than shimmering.
  gl_PointSize = clamp(px, 1.0, 5.5);
  float haze = exp(-dist * 0.0065);
  vAlpha = fade * haze * clamp(px, 0.15, 1.0) * smoothstep(0.3, 2.0, dist);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uAmount;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.25, r) * vAlpha * uAmount * 0.8;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColour, a);
}`;

/** Spreads n flakes over the three boxes, so any prefix (a lower tier's count) keeps the same mix. */
function layerOf(i: number): number {
  const u = (i * 0.6180339887) % 1;
  return u < (BOXES[0]?.share ?? 0) ? 0 : u < (BOXES[0]?.share ?? 0) + (BOXES[1]?.share ?? 0) ? 1 : 2;
}

export class Flakes {
  readonly points: Points;
  readonly material: ShaderMaterial;
  #time = 0;
  readonly #fwd = new Vector3();

  constructor(max = FLAKES.high, seed = 1) {
    const seeds = new Float32Array(max * 4);
    const layers = new Float32Array(max);
    let s = seed >>> 0 || 1;
    const rnd = (): number => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
    for (let i = 0; i < max; i++) {
      for (let k = 0; k < 4; k++) seeds[i * 4 + k] = rnd();
      layers[i] = layerOf(i);
    }
    const g = new BufferGeometry();
    // Positions are made in the shader; three still wants a position attribute.
    g.setAttribute("position", new Float32BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute("aSeed", new Float32BufferAttribute(seeds, 4));
    g.setAttribute("aLayer", new Float32BufferAttribute(layers, 1));
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uCenter0: { value: new Vector3() },
        uCenter1: { value: new Vector3() },
        uCenter2: { value: new Vector3() },
        uSize: { value: new Vector3(...BOXES.map((b) => b.size)) },
        uFlake: { value: new Vector3(...BOXES.map((b) => b.flake)) },
        uWind: { value: new Vector2(0.35, 0.12) },
        uPx: { value: 800 },
        uColour: { value: new Color(FLAKE_COLOUR) },
        uAmount: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    // Layer 1: the main camera sees it, the planar reflections don't, so the
    // snow costs one draw call on every tier.
    this.points.layers.set(1);
    this.points.renderOrder = 5;
    this.points.name = "snow:flakes";
    this.setTier("low");
  }

  setTier(t: Tier): void {
    this.points.geometry.setDrawRange(0, Math.min(FLAKES[t], this.points.geometry.getAttribute("position").count));
  }

  /** Advances the fall and recentres the boxes ahead of the camera. */
  update(dt: number, camera: PerspectiveCamera, viewportHeight: number, amount: number): void {
    this.#time += dt;
    const u = this.material.uniforms;
    if (u.uTime) u.uTime.value = this.#time;
    if (u.uAmount) u.uAmount.value = amount;
    const fov = camera.fov ?? 35;
    if (u.uPx) u.uPx.value = viewportHeight / (2 * Math.tan(((fov / 2) * Math.PI) / 180));
    camera.getWorldDirection(this.#fwd);
    const at = camera.getWorldPosition(new Vector3());
    BOXES.forEach((b, i) => {
      const c = u[`uCenter${i}`]?.value as Vector3 | undefined;
      // Each box sits mostly in front of the camera, so few flakes are wasted behind it.
      c?.copy(at).addScaledVector(this.#fwd, b.size * 0.4);
    });
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
