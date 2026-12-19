// Painted light, no real lights: additive glow points, light pools on the
// ground, streaks of reflected light on the water, and billboard cards for
// fog banks and chimney smoke. Each kind is one draw call; flicker, drift
// and the smoke's rise run in the shaders.

import {
  AdditiveBlending,
  MeshBasicMaterial,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Euler,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  Points,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  type Texture,
  Vector2,
  type Vector3,
} from "three";
import { RIVER, riverZ } from "../../plan/layout";
import { ATMO, RAW_OUT } from "./atmo";
import type { CardRec, GlowRec, PoolRec, ShaftRec } from "./kit";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { K, P } from "./style";

/** A soft round falloff, drawn once (a flat fallback where there is no canvas). */
export function radialTexture(stops: [number, number][], size = 64): Texture {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const x = c?.getContext("2d") ?? null;
  if (!c || !x) {
    const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
    t.needsUpdate = true;
    return t;
  }
  c.width = c.height = size;
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, a] of stops) g.addColorStop(o, `rgba(255,255,255,${a})`);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** A soft cloud of blobs, for fog banks and smoke. */
function blobTexture(seed: () => number): Texture {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const x = c?.getContext("2d") ?? null;
  if (!c || !x) return radialTexture([[0, 0.3], [1, 0]]);
  c.width = 256;
  c.height = 128;
  for (let i = 0; i < 26; i++) {
    const px = 40 + seed() * 176;
    const py = 44 + seed() * 40;
    const r = 22 + seed() * 34;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, "rgba(255,255,255,0.22)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 128);
  }
  const t = new CanvasTexture(c);
  t.minFilter = LinearFilter;
  return t;
}

/** Angular size (radius over distance) at which a lit surface is held under the bloom threshold, and by which it is dimmed too. */
export const LIT_BIG = [0.035, 0.09, 0.3] as const;
/** The bloom threshold's stand-in: a lit surface big on screen keeps its brightest channel under this (post.ts blooms above 0.92). */
export const LIT_CAP = 0.8;

/**
 * Self-lit solids (lamp heads, lantern rooms, lit doors): their vertex colour
 * as is, above 1 so they bloom, until one comes up close or grows big on
 * screen (its radius over its distance, attribute litR from Kit.addLit). Then
 * it is held under the bloom threshold, as the water's glitter and the moon
 * are, and dimmed a little more as it fills the frame, so a lamp passing the
 * camera never floods the frame with orange.
 */
export function litMaterial(): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float litR;\nvarying float vAng;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvAng = litR / max(distance((modelMatrix * vec4(transformed, 1.0)).xyz, cameraPosition), 0.1);",
      );
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vAng;").replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      {
        float peak = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
        vec3 held = diffuseColor.rgb * min(1.0, ${LIT_CAP.toFixed(2)} / max(peak, 1e-3)) * (1.0 - 0.4 * smoothstep(${LIT_BIG[1].toFixed(3)}, ${LIT_BIG[2].toFixed(3)}, vAng));
        diffuseColor.rgb = mix(diffuseColor.rgb, held, smoothstep(${LIT_BIG[0].toFixed(3)}, ${LIT_BIG[1].toFixed(3)}, vAng));
      }`,
    );
  };
  m.customProgramCacheKey = () => "orion-lit";
  return m;
}

/** On-screen size (px) at which a halo starts to fade, and by which it has all but gone. */
export const GLOW_BIG_PX = [110, 420] as const;

const GLOW_VERTEX = /* glsl */ `
  attribute float size;
  attribute vec3 color;
  attribute float flicker;
  uniform float pxScale;
  uniform float time;
  varying vec3 vC;
  varying float vFade;
  ${ATMO}
  void main() {
    vC = color;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mv = viewMatrix * wp;
    float d = -mv.z;
    float raw = size * pxScale / max(d, 0.5) * (1.0 + 0.9 * smoothstep(${(60 * 0.5).toFixed(1)}, ${(420 * 0.5).toFixed(1)}, d));
    gl_PointSize = min(raw, 150.0);
    float ph = position.x * 0.37 + position.z * 0.71;
    // Gas: a slight, uneven waver (each lamp its own), and now and then a
    // soft dip as the mantle gutters. Never a blink.
    float n = sin(time * 2.3 + ph * 17.0) * sin(time * 0.71 + ph * 5.0) + 0.4 * sin(time * 6.1 + ph * 9.0) * sin(time * 0.13 + ph);
    float gutter = smoothstep(0.97, 1.0, sin(time * 0.093 + ph * 31.0)) * (0.6 + 0.4 * sin(time * 13.0 + ph));
    vFade = (1.0 - flicker * (0.05 + 0.05 * n + 0.22 * gutter)) * (1.0 - 0.8 * fogAmount(cameraPosition, wp.xyz)) * (1.0 - 0.4 * smoothstep(60.0, 300.0, d));
    // A halo the eye comes right up to, or one that would fill a good part of
    // the frame, fades instead of flooding it (and its bloom) with light.
    vFade *= smoothstep(1.5, 6.0, d) * (1.0 - 0.9 * smoothstep(${GLOW_BIG_PX[0].toFixed(1)}, ${GLOW_BIG_PX[1].toFixed(1)}, raw));
    // In the mist a lamp wears a wider halo: the point grows with the fog around it.
    gl_PointSize *= 1.0 + 0.35 * flicker * fogAmount(cameraPosition, wp.xyz + vec3(0.0, -40.0, 0.0));
    gl_Position = projectionMatrix * mv;
  }`;

const GLOW_FRAGMENT = /* glsl */ `
  ${RAW_OUT}
  uniform sampler2D map;
  varying vec3 vC;
  varying float vFade;
  void main() {
    // Round and soft to the sprite's edge, never its square.
    float a = texture2D(map, gl_PointCoord).a * (1.0 - smoothstep(0.4, 0.5, length(gl_PointCoord - 0.5)));
    gl_FragColor = vec4(rawOut(vC * a * vFade), 1.0);
  }`;

const glowTex = (): Texture => radialTexture([[0, 1], [0.08, 0.85], [0.22, 0.28], [0.5, 0.07], [1, 0]]);

/** Glowing points: lamps, windows' halos, lanterns. Static or rewritten every frame. */
export class Glows {
  readonly points: Points;
  readonly material: ShaderMaterial;
  readonly #pos: BufferAttribute;
  readonly #col: BufferAttribute;
  readonly #size: BufferAttribute;
  readonly #flicker: BufferAttribute;

  constructor(capacity: number, dynamic = false) {
    const g = new BufferGeometry();
    this.#pos = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#col = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#size = new BufferAttribute(new Float32Array(capacity), 1);
    this.#flicker = new BufferAttribute(new Float32Array(capacity), 1);
    if (dynamic) for (const a of [this.#pos, this.#col, this.#size]) a.setUsage(DynamicDrawUsage);
    g.setAttribute("position", this.#pos);
    g.setAttribute("color", this.#col);
    g.setAttribute("size", this.#size);
    g.setAttribute("flicker", this.#flicker);
    g.setDrawRange(0, 0);
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { map: { value: glowTex() }, pxScale: { value: 500 }, time: { value: 0 } },
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  set(i: number, x: number, y: number, z: number, c: Color, size: number, flicker = 0): void {
    this.#pos.setXYZ(i, x, y, z);
    this.#col.setXYZ(i, c.r, c.g, c.b);
    this.#size.setX(i, size);
    this.#flicker.setX(i, flicker);
  }

  fill(list: readonly GlowRec[]): void {
    list.forEach((o, i) => this.set(i, o.x, o.y, o.z, o.c, o.size, o.flicker));
    this.commit(list.length);
  }

  commit(n: number): void {
    this.points.geometry.setDrawRange(0, n);
    for (const a of [this.#pos, this.#col, this.#size, this.#flicker]) a.needsUpdate = true;
  }

  update(time: number, pxScale: number): void {
    const u = this.material.uniforms;
    if (u.time) u.time.value = time;
    if (u.pxScale) u.pxScale.value = pxScale;
  }
}

/** Light pools: additive discs on the ground. */
export class Pools {
  readonly mesh: InstancedMesh;
  readonly #m = new Matrix4();

  constructor(capacity: number) {
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { map: { value: radialTexture([[0, 0.9], [0.35, 0.35], [1, 0]]) } },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vC; varying float vFade;
        ${ATMO}
        void main() {
          vUv = uv;
          vC = instanceColor;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vFade = 1.0 - fogAmount(cameraPosition, wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; varying vec2 vUv; varying vec3 vC; varying float vFade;
        ${RAW_OUT}
        void main() { gl_FragColor = vec4(rawOut(vC * texture2D(map, vUv).a * vFade), 1.0); }`,
    });
    this.mesh = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  set(i: number, x: number, y: number, z: number, r: number, c: Color): void {
    this.#m.makeScale(r * 2, 1, r * 2).setPosition(x, y, z);
    this.mesh.setMatrixAt(i, this.#m);
    this.mesh.setColorAt(i, c);
  }

  /** A pool stretched into a streak: `w` wide, `len` long, its long axis along yaw (radians about y, 0 = +z). */
  streak(i: number, x: number, y: number, z: number, w: number, len: number, yaw: number, c: Color): void {
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    this.#m.set(w * cs, 0, len * sn, x, 0, 1, 0, y, -w * sn, 0, len * cs, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(i, this.#m);
    this.mesh.setColorAt(i, c);
  }

  fill(list: readonly PoolRec[]): void {
    list.forEach((p, i) => this.set(i, p.x, p.y, p.z, p.r, p.c));
    this.commit(list.length);
  }

  commit(n: number): void {
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/**
 * Reflected light on the river: a narrow streak under each light near the
 * water, laid on the surface and stretched toward the camera, broken into
 * dashes by the ripples (Grimshaw's gold streaks). The low tier's stand-in
 * for the planar reflection, and its top layer on the others.
 */
export function buildStreaks(list: readonly GlowRec[]): Mesh | null {
  const near = list.filter((g) => g.y > RIVER.waterY && g.y < 12 && Math.abs(g.z - riverZ(g.x)) < RIVER.halfWidth + 3);
  if (near.length === 0) return null;
  const base = new PlaneGeometry(1, 1);
  const g = new InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("uv", base.getAttribute("uv"));
  const at = new Float32Array(near.length * 4);
  const col = new Float32Array(near.length * 3);
  near.forEach((o, i) => {
    at.set([o.x, o.z, o.y - RIVER.waterY, o.size], i * 4);
    col.set([o.c.r, o.c.g, o.c.b], i * 3);
  });
  g.setAttribute("at", new InstancedBufferAttribute(at, 4));
  g.setAttribute("tint", new InstancedBufferAttribute(col, 3));
  g.instanceCount = near.length;
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, strength: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec4 at; attribute vec3 tint;
      uniform float time;
      varying vec2 vUv; varying vec3 vC; varying vec3 vW; varying float vH;
      ${ATMO}
      void main() {
        // Long axis: from the light's foot toward the camera, along the water.
        vec2 foot = at.xy;
        vec2 toCam = cameraPosition.xz - foot;
        float dc = length(toCam);
        vec2 fwd = toCam / max(dc, 1e-3);
        vec2 side = vec2(-fwd.y, fwd.x);
        float len = clamp(at.z * 3.0 + at.w * 0.8, 2.0, 22.0);
        float wid = clamp(at.w * 0.12, 0.25, 0.9);
        vec2 p = foot + fwd * ((position.y + 0.5) * len - 1.0) + side * position.x * wid * (1.0 + (position.y + 0.5) * 0.6);
        vUv = uv; vC = tint; vH = at.z;
        vW = vec3(p.x, ${RIVER.waterY.toFixed(2)} + 0.02, p.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float time; uniform float strength;
      varying vec2 vUv; varying vec3 vC; varying vec3 vW; varying float vH;
      ${ATMO}
      ${RAW_OUT}
      void main() {
        if (abs(vW.z - ${RIVER.amplitude.toFixed(2)} * sin(vW.x / ${RIVER.wavelength.toFixed(2)})) > ${(RIVER.halfWidth - 0.2).toFixed(2)}) discard;
        float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
        float along = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
        float wob = 0.12 * sin(vUv.y * 40.0 - time * 1.6) * vUv.y;
        across = 1.0 - min(1.0, abs(vUv.x - 0.5 + wob) * 2.0);
        float dash = smoothstep(0.42, 0.6, fbm(vec2(vW.x * 0.6 + sin(time * 0.4 + vW.z) * 0.3, vW.z * 2.6 + time * 0.25)));
        float a = across * across * along * (0.25 + 0.95 * dash) * strength;
        float fade = 1.0 - fogAmount(cameraPosition, vW);
        gl_FragColor = vec4(rawOut(vC * a * 0.55 * fade), 1.0);
      }`,
  });
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** Fog banks: camera-facing cards, one draw call. */
export function buildCards(list: readonly CardRec[], seed: () => number): Mesh | null {
  if (list.length === 0) return null;
  const base = new PlaneGeometry(1, 1);
  const g = new InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("uv", base.getAttribute("uv"));
  const at = new Float32Array(list.length * 4);
  const shape = new Float32Array(list.length * 4);
  list.forEach((c, i) => {
    at.set([c.x, c.y, c.z, c.phase], i * 4);
    shape.set([c.sx, c.sy, c.opacity * c.tint, c.smoke ? 1 : 0], i * 4);
  });
  g.setAttribute("at", new InstancedBufferAttribute(at, 4));
  g.setAttribute("shape", new InstancedBufferAttribute(shape, 4));
  g.instanceCount = list.length;
  const haze = new Color(P.mist).multiplyScalar(0.5);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: { map: { value: blobTexture(seed) }, time: { value: 0 }, tint: { value: haze }, wind: { value: new Vector2(1, 0) } },
    vertexShader: /* glsl */ `
      attribute vec4 at; attribute vec4 shape;
      uniform float time; uniform vec2 wind;
      varying vec2 vUv; varying float vA; varying vec3 vW;
      ${ATMO}
      void main() {
        vec3 c = at.xyz;
        float a = shape.z;
        vec2 size = shape.xy;
        // Fog banks sway with the wind, slowly, and thicken and thin as they go.
        c.xz += wind * sin(time * 0.017 + at.w * 6.28) * 9.0;
        c.x += sin(time * 0.011 + at.w * 3.1) * 3.0;
        a *= 0.75 + 0.25 * sin(time * 0.043 + at.w * 9.0);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(0.0, 1.0, 0.0);
        vW = c + right * position.x * size.x + up * position.y * size.y;
        vUv = uv; vA = a;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform vec3 tint;
      varying vec2 vUv; varying float vA; varying vec3 vW;
      ${ATMO}
      ${RAW_OUT}
      void main() {
        float a = texture2D(map, vUv).a * vA;
        vec3 col = mix(tint * 1.9, atmoColor(normalize(vW - cameraPosition)), 0.55);
        gl_FragColor = vec4(rawOut(col), rawAlpha(a * 2.2));
      }`,
  });
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

const SHAFT_VERTEX = /* glsl */ `
  attribute vec3 color; attribute float height;
  varying float vT; varying vec3 vC; varying vec3 vN; varying vec3 vV;
  void main() {
    vT = clamp(position.y / max(height, 1e-3), 0.0, 1.0);
    vC = color;
    vec4 wp = modelMatrix * vec4(position.x, position.y, position.z, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const SHAFT_FRAGMENT = /* glsl */ `
  ${RAW_OUT}
  varying float vT; varying vec3 vC; varying vec3 vN; varying vec3 vV;
  void main() {
    // Soft at the edges (where the cone's side turns away), fading to nothing at the top.
    float e = pow(abs(dot(normalize(vN), normalize(vV))), 1.5);
    gl_FragColor = vec4(rawOut(vC * e * (1.0 - vT) * (1.0 - 0.6 * vT)), 1.0);
  }`;

function shaftMaterial(): ShaderMaterial {
  return new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, vertexShader: SHAFT_VERTEX, fragmentShader: SHAFT_FRAGMENT });
}

function coneGeometry(s: ShaftRec): BufferGeometry {
  // Open at both ends: the source's end (radius r) at the bottom, the far end r × flare across.
  const g = new CylinderGeometry(s.r * s.flare, s.r, s.h, 20, 1, true).translate(0, s.h / 2, 0);
  const n = g.getAttribute("position").count;
  const h = new Float32Array(n).fill(s.h);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([s.c.r, s.c.g, s.c.b], i * 3);
  g.setAttribute("height", new BufferAttribute(h, 1));
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.deleteAttribute("uv");
  g.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(s.tiltX, 0, s.tiltZ)).setPosition(s.x, s.y, s.z));
  return g.index ? g.toNonIndexed() : g;
}

/** The static spot cones (cold spots on set pieces), merged into one draw call. */
export function buildShafts(list: readonly ShaftRec[]): Mesh | null {
  if (list.length === 0) return null;
  const g = mergeGeometries(list.map(coneGeometry));
  if (!g) return null;
  // Height is per cone, so the fade is measured in each cone's own frame: store local y.
  const m = new Mesh(g, shaftMaterial());
  m.renderOrder = 4;
  m.frustumCulled = false;
  m.layers.set(1);
  return m;
}

/**
 * Follow spots for the leads: a cone of light from a source above each one
 * (its own lantern), spreading down over the figure onto the ground round
 * its feet, brightest near the source. Instanced; capped (style.MAX_SPOTS).
 */
export class Spots {
  readonly mesh: InstancedMesh;
  readonly #color: InstancedBufferAttribute;
  readonly #m = new Matrix4();
  constructor(capacity: number) {
    // A unit cone: its foot (radius 1) on the ground, its tip (the source) at the top.
    const g = new ConeGeometry(1, 1, 20, 1, true).translate(0, 0.5, 0);
    g.deleteAttribute("uv");
    g.setAttribute("height", new BufferAttribute(new Float32Array(g.getAttribute("position").count).fill(1), 1));
    // Per-instance colour replaces the per-vertex one; the light falls from the tip.
    const mat = shaftMaterial();
    mat.fragmentShader = SHAFT_FRAGMENT.replace("vC * e * (1.0 - vT) * (1.0 - 0.6 * vT)", "vC * e * (0.3 + 0.7 * vT) * smoothstep(0.0, 0.35, vT) * (1.0 - smoothstep(0.82, 1.0, vT))");
    mat.vertexShader = SHAFT_VERTEX.replace("attribute vec3 color;", "attribute vec3 spot;").replace("vC = color;", "vC = spot;").replace("vec4 wp = modelMatrix * vec4(position.x, position.y, position.z, 1.0);", "vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);").replace("vN = normalize(mat3(modelMatrix) * normal);", "vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);");
    this.#color = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.#color.setUsage(DynamicDrawUsage);
    g.setAttribute("spot", this.#color);
    this.mesh = new InstancedMesh(g, mat, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.layers.set(1);
  }
  /** Spot i: from `source` down to the ground at `foot`, `radius` wide there (sheared when the source hangs to one side). */
  set(i: number, foot: { x: number; y: number; z: number }, source: { x: number; y: number; z: number }, radius: number, c: Color, k: number): void {
    this.#m.set(radius, source.x - foot.x, 0, foot.x, 0, source.y - foot.y, 0, foot.y, 0, source.z - foot.z, radius, foot.z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(i, this.#m);
    this.#color.setXYZ(i, c.r * k, c.g * k, c.b * k);
  }
  commit(n: number): void {
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.#color.needsUpdate = true;
  }
}

export interface SmokeOpts {
  /** Lamp feet: smoke near one is lit warm from below. */
  lamps: readonly { x: number; z: number }[];
  /** Share of ordinary chimneys that smoke (the rest are cold). */
  share: number;
}

/**
 * Chimney smoke: a few stacks, not every roof. Sources listed twice (mill
 * stacks, the furnace) smoke heavily; ordinary chimneys only some of the
 * time, each at its own density, colour and speed. Every plume rises,
 * swells, leans with the one wind (wind.ts) and thins to nothing; it is lit
 * warm from below near a lamp and cool by the moon above. One draw call.
 */
export function buildSmoke(sources: readonly Vector3[], seed: () => number, o: SmokeOpts): Mesh | null {
  const byKey = new Map<string, { p: Vector3; n: number }>();
  for (const p of sources) {
    const k = `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`;
    const e = byKey.get(k);
    if (e) e.n++;
    else byKey.set(k, { p, n: 1 });
  }
  const at: number[] = [];
  const par: number[] = [];
  for (const { p, n } of byKey.values()) {
    const heavy = n > 1;
    if (!heavy && seed() > o.share) continue;
    let near = Infinity;
    for (const l of o.lamps) near = Math.min(near, Math.hypot(l.x - p.x, l.z - p.z));
    const warm = Math.max(0, 1 - near / 10) * (heavy ? 0.6 : 1);
    const speed = heavy ? 0.02 + seed() * 0.01 : 0.026 + seed() * 0.026;
    const density = heavy ? 1.2 + seed() * 0.5 : 0.35 + seed() * 0.75;
    // Coal smoke is darker, wood smoke paler.
    const shade = heavy ? 0.7 + seed() * 0.2 : 0.75 + seed() * 0.5;
    const size = (heavy ? 1.5 : 0.8 + seed() * 0.5) * 6 * K * 2;
    const cards = heavy ? 7 : 4 + Math.floor(seed() * 2);
    const ph = seed();
    for (let i = 0; i < cards; i++) {
      at.push(p.x, p.y, p.z, ph + i / cards + seed() * 0.08);
      par.push(speed, density, shade, warm, size, heavy ? 1.6 : 1);
    }
  }
  const count = at.length / 4;
  if (count === 0) return null;
  const base = new PlaneGeometry(1, 1);
  const g = new InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("uv", base.getAttribute("uv"));
  g.setAttribute("at", new InstancedBufferAttribute(new Float32Array(at), 4));
  const parA = new Float32Array(par);
  g.setAttribute("par", new InstancedBufferAttribute(parA.filter((_, i) => i % 6 < 4), 4));
  g.setAttribute("size", new InstancedBufferAttribute(parA.filter((_, i) => i % 6 >= 4), 2));
  g.instanceCount = count;
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: {
      map: { value: blobTexture(seed) },
      time: { value: 0 },
      wind: { value: new Vector2(1, 0) },
      // Smoke is grey, only a little blued by the night: not the mist's colour.
      haze: { value: new Color("#7f8aa0").multiplyScalar(0.5) },
      gas: { value: new Color(P.gaslight) },
      moon: { value: new Color(P.moonlight) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 at; attribute vec4 par; attribute vec2 size;
      uniform float time; uniform vec2 wind;
      varying vec2 vUv; varying float vA; varying vec3 vW; varying float vT; varying vec2 vTone;
      void main() {
        float t = fract(at.w + time * par.x);
        vec3 c = at.xyz;
        float rise = 5.5 * size.y + 2.5 * par.y;
        c.y += t * rise;
        // Leans downwind more the higher it gets, with a slow curl of its own.
        c.xz += wind * t * t * (11.0 + 5.0 * size.y) + vec2(sin(time * 0.3 + at.w * 9.0), cos(time * 0.23 + at.w * 7.0)) * t * 0.8;
        vec2 s = vec2(size.x, size.x * 0.56) * (0.25 + t * 1.5);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vW = c + right * position.x * s.x + vec3(0.0, 1.0, 0.0) * position.y * s.y;
        vUv = uv; vT = t; vTone = par.zw;
        vA = 0.65 * par.y * smoothstep(0.0, 0.1, t) * pow(1.0 - t, 1.6);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform vec3 haze; uniform vec3 gas; uniform vec3 moon;
      varying vec2 vUv; varying float vA; varying vec3 vW; varying float vT; varying vec2 vTone;
      ${ATMO}
      ${RAW_OUT}
      void main() {
        float a = texture2D(map, vUv).a * vA;
        vec3 col = haze * 3.0 * vTone.x;
        // Cool on top where the moon catches it; warm underneath near a lamp, while it is low.
        col += moon * 0.3 * smoothstep(0.3, 0.9, vUv.y);
        col = mix(col, gas * 0.55, vTone.y * (1.0 - smoothstep(0.0, 0.45, vT)) * (1.0 - smoothstep(0.2, 0.7, vUv.y)));
        col = mix(col, atmoColor(normalize(vW - cameraPosition)), 0.6 * fogAmount(cameraPosition, vW));
        gl_FragColor = vec4(rawOut(col), rawAlpha(a * 2.2));
      }`,
  });
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
