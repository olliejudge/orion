// Settled snow: a patch for the look's own materials, so roofs, ledges, the
// embankment and the verges along the streets take a cap of snow without a
// single new mesh. Upward-facing surfaces blend toward a moonlit blue-white
// (never pure white) by one shared uniform, so the whole city whitens and
// thaws together. Gaslight warms the snow near lamps, and on the high tier
// the snow under lamps glitters.
//
// The street ribbons themselves stay dark and wet (they sit a hair above the
// ground band), so the snow reads as banked along their edges.

import { Color, DataTexture, LinearFilter, Material, MeshLambertMaterial, RedFormat, UnsignedByteType, Vector4, type Object3D, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { RIVER, riverZ } from "../../plan/layout";
import type { CityLayout } from "../../plan/streets";

/**
 * Snow on surfaces. The look's sky light is a strong blue, so the albedo is
 * a grey and a little painted moonglow (emissive) lifts it to a blue-white
 * that never reaches pure white. Gaslight warms it near lamps.
 */
export const SNOW_COLOURS = { snow: "#8797b0", glow: "#24324c", gaslight: "#ffb04a" } as const;

const glsl = (hex: string): string => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

/** One set of uniforms for every patched material: `uSnow` (0..1) fades the snow in and out. */
export const snowUniforms = {
  uSnow: { value: 0 },
  uSnowLamps: { value: blankLamps() },
  /** minX, minZ, 1 / width, 1 / depth of the lamp map, in world units. */
  uSnowLampRect: { value: new Vector4(0, 0, 1, 1) },
};

function blankLamps(): DataTexture {
  const t = new DataTexture(new Uint8Array([0]), 1, 1, RedFormat, UnsignedByteType);
  t.needsUpdate = true;
  return t;
}

const VERTEX_PARS = "varying vec3 vSnowW;";
const VERTEX = /* glsl */ `
  {
    vec4 snowP = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      snowP = instanceMatrix * snowP;
    #endif
    vSnowW = (modelMatrix * snowP).xyz;
  }`;

const FRAGMENT_PARS = /* glsl */ `
uniform float uSnow;
uniform sampler2D uSnowLamps;
uniform vec4 uSnowLampRect;
varying vec3 vSnowW;
float snowHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
float snowNoise(vec2 p) {
  vec2 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), u.x), mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float snowCover = 0.0;
float snowWarm = 0.0;
// Snow lying on the ground is kept darker than the caps, so the streets stay night.
#ifdef SNOW_GROUND
const float SNOW_SHADE = 0.68;
#else
const float SNOW_SHADE = 1.0;
#endif`;

/** Runs after the normal is known: blends the surface toward snow. */
const FRAGMENT_COVER = /* glsl */ `
  {
    vec3 snowN = inverseTransformDirection(normal, viewMatrix);
    float drift = snowNoise(vSnowW.xz * 0.45) * 0.65 + snowNoise(vSnowW.xz * 1.7 + 7.0) * 0.35;
    // Flat tops hold a full cap, steep slates a dusting broken by drifts.
    float up = smoothstep(0.42, 0.8, snowN.y + (drift - 0.5) * 0.3);
    // Steep slates and hats keep a thin dusting in streaks down the slope.
    float streak = snowNoise(vec2(vSnowW.x * 1.3 + vSnowW.z * 1.1, vSnowW.y * 0.35));
    up = max(up, smoothstep(0.08, 0.3, snowN.y) * smoothstep(0.55, 0.8, streak) * 0.3);
    #ifdef SNOW_GROUND
      // The ground band (y = 0) is snow; the wet street ribbons above it keep
      // only a few trodden patches, so the snow lies banked along their edges.
      float street = smoothstep(0.008, 0.016, vSnowW.y);
      up *= mix(0.82 + 0.18 * drift, smoothstep(0.62, 0.9, drift) * 0.45, street);
    #endif
    snowCover = uSnow * up;
    vec2 lampUv = (vSnowW.xz - uSnowLampRect.xy) * uSnowLampRect.zw;
    snowWarm = texture2D(uSnowLamps, lampUv).r;
    diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(SNOW_COLOURS.snow)} * SNOW_SHADE * (0.86 + 0.14 * drift), snowCover);
  }`;

/** Runs after the emissive map: gaslight on the snow, and glints under lamps on the high tier. */
const FRAGMENT_LIGHT = /* glsl */ `
  totalEmissiveRadiance += (${glsl(SNOW_COLOURS.glow)} * SNOW_SHADE + ${glsl(SNOW_COLOURS.gaslight)} * snowWarm * 0.22) * snowCover;
  #ifdef SNOW_SPARKLE
  {
    vec2 cell = floor(vSnowW.xz * 7.0);
    float h = snowHash(cell);
    vec3 v = normalize(cameraPosition - vSnowW);
    float glint = step(0.93, h) * pow(max(0.0, sin(dot(v, vec3(31.0, 17.0, 23.0)) * (8.0 + 30.0 * h))), 12.0);
    totalEmissiveRadiance += vec3(1.0, 0.86, 0.62) * glint * snowCover * smoothstep(0.15, 0.6, snowWarm) * 1.8;
  }
  #endif`;

export interface SnowPatchOptions {
  /** The ground: snow on the band between streets, the streets themselves stay wet. */
  ground?: boolean;
  /** Glints in the snow under lamps (high tier only). */
  sparkle?: boolean;
}

const PATCHED = "snowPatched";

/**
 * Adds settled snow to a Lambert or Standard material, keeping any
 * onBeforeCompile it already has. Idempotent. The material recompiles once
 * if it already has; after that only `snowUniforms.uSnow` changes.
 */
export function patchSnow(m: Material, o: SnowPatchOptions = {}): void {
  if (m.userData[PATCHED]) return;
  m.userData[PATCHED] = true;
  const before = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms, r: WebGLRenderer) => {
    before(s, r);
    Object.assign(s.uniforms, snowUniforms);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${VERTEX_PARS}`).replace("#include <project_vertex>", `#include <project_vertex>\n${VERTEX}`);
    const defines = (o.ground ? "#define SNOW_GROUND\n" : "") + (o.sparkle ? "#define SNOW_SPARKLE\n" : "");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\n${defines}${FRAGMENT_PARS}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FRAGMENT_COVER}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${FRAGMENT_LIGHT}`);
  };
  m.customProgramCacheKey = () => `${key}|snow${o.ground ? "g" : ""}${o.sparkle ? "s" : ""}`;
  m.needsUpdate = true;
}

/**
 * Walks a built look once and patches the materials snow settles on: the
 * flat-shaded, vertex-coloured solids (houses, roofs, quays, bridges,
 * landmarks) and the ground. Figures, windows, water, glows and painted
 * flats are left alone. Returns how many materials it patched.
 */
export function patchLook(root: Object3D, sparkle: boolean): number {
  const seen = new Set<Material>();
  root.traverse((obj) => {
    const mat = (obj as { material?: Material | Material[] }).material;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      if (seen.has(m) || !(m instanceof MeshLambertMaterial) || !m.vertexColors) continue;
      seen.add(m);
      // The solids are flat-shaded; the ground (cobbles and streets) is not.
      const ground = !m.flatShading;
      patchSnow(m, { ground, sparkle: ground && sparkle });
    }
  });
  return seen.size;
}

/** Lamp feet the snow can see without the look's help: every neighbourhood's lamps and both embankments' rows. */
export function lampFeet(layout: CityLayout): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = layout.hoods.flatMap((h) => h.lamps);
  const L = layout.plan.halfLength;
  for (const side of [-1, 1]) for (let x = -L - 80; x <= L + 80; x += 8.5) out.push({ x: x + (side > 0 ? 4 : 0), z: riverZ(x) + side * (RIVER.halfWidth + 1.3) });
  return out;
}

/**
 * A small map of where gaslight falls (0..1), one texel per world unit, for
 * warming the snow. `feet` is the look's own list when it gives one
 * (CityScene.lampFeet), which also has the lamps along the side streets.
 */
export function lampMap(layout: CityLayout, radius = 5.5, feet: readonly { x: number; z: number }[] = lampFeet(layout)): { texture: DataTexture; rect: Vector4 } {
  const L = layout.plan.halfLength + 90;
  const minX = -L;
  const minZ = -150;
  const w = Math.min(1024, Math.ceil(2 * L));
  const h = 300;
  const sx = w / (2 * L);
  const data = new Uint8Array(w * h);
  const acc = new Float32Array(w * h);
  const r = Math.ceil(radius * sx);
  for (const f of feet) {
    const cx = (f.x - minX) * sx;
    const cz = f.z - minZ;
    for (let j = Math.floor(cz - r); j <= cz + r; j++) {
      if (j < 0 || j >= h) continue;
      for (let i = Math.floor(cx - r); i <= cx + r; i++) {
        if (i < 0 || i >= w) continue;
        const d = Math.hypot((i + 0.5 - cx) / sx, j + 0.5 - cz) / radius;
        if (d >= 1) continue;
        const k = j * w + i;
        acc[k] = (acc[k] ?? 0) + (1 - d) * (1 - d);
      }
    }
  }
  for (let k = 0; k < acc.length; k++) data[k] = Math.round(255 * Math.min(1, acc[k] ?? 0));
  const texture = new DataTexture(data, w, h, RedFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return { texture, rect: new Vector4(minX, minZ, 1 / (2 * L), 1 / h) };
}
