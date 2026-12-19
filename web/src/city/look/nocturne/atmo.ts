// The atmosphere: one GLSL function colours the sky's horizon, the fog and
// the water (art direction, "Fog and atmosphere"), so every layer of the city
// lightens toward the same green-gold haze under the moon and the same teal
// away from it. Three's fog chunks are replaced once for the whole page, so
// every built-in material gets analytic height fog without post-processing.

import { BackSide, Color, DataTexture, LinearFilter, Matrix3, Mesh, RGBAFormat, ShaderChunk, ShaderMaterial, SphereGeometry, Vector2, Vector3, Vector4, type Material, type Object3D, type Texture } from "three";
import { RIVER } from "../../plan/layout";
import { FOG, P, RIM } from "./style";
import { cloudOver, windAt } from "./wind";

/** Where the moon is: low, behind the city (north is -z), a little east. */
// Aimed so that from the overview (view/camera.ts) it stands directly behind
// the Crooked Hour's hat, as in frame 01.
export const MOON_DIR = new Vector3(0.012, 0.15, -1).normalize();

export const lin = (hex: string): string => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})`;
};
const f = (n: number): string => n.toFixed(5);

export const ATMO = /* glsl */ `
// The rim: where the dressed set ends. atmoMask is a top-down map of how far
// each point of the ground lies outside the set (see RimMask), atmoRim maps
// world x, z onto it as (x0, z0, 1 / width, 1 / depth), and atmoTime rolls
// the mist. Every material in the city gets these three uniforms (rimUniforms);
// a zero atmoRim means no rim.
uniform vec4 atmoRim;
uniform float atmoTime;
uniform sampler2D atmoMask;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
const vec3 MOON_DIR = vec3(${f(MOON_DIR.x)}, ${f(MOON_DIR.y)}, ${f(MOON_DIR.z)});
const vec3 HAZE_COOL = ${lin(P.hazeCool)};
const vec3 HAZE_WARM = ${lin(P.hazeWarm)};
// The mist bank at the rim, lit by the moon: paler than the haze above it,
// brighter on the moon's side. The sky's horizon band is the same colour, so
// the set's edge and the sky meet without a seam.
vec3 rimColor(vec3 rd) {
  vec2 h = normalize(rd.xz + vec2(1e-5));
  float m = max(dot(h, normalize(MOON_DIR.xz)), 0.0);
  return mix(${lin(RIM.color)}, HAZE_WARM * 0.5, 0.35 * m * m);
}
vec3 atmoColor(vec3 rd) {
  vec2 h = normalize(rd.xz + vec2(1e-5));
  vec2 mh = normalize(MOON_DIR.xz);
  float m = max(dot(h, mh), 0.0);
  return mix(HAZE_COOL * 0.55, HAZE_WARM * 0.62, pow(m, 5.0)) + HAZE_WARM * 0.25 * pow(m, 40.0);
}
// The bank of mist the set dissolves into at its rim: thick at the ground,
// thin by a few storeys up (so roofs, spires and chimneys poke through),
// rolling slowly, and nothing inside the dressed set.
// How far outside the dressed set p lies (0 inside, 1 well out), with the
// rolling noise that breaks the line up.
float rimReach(vec3 p, out float n) {
  n = 0.5;
  if (atmoRim.z <= 0.0) return 0.0;
  vec2 q = p.xz * 0.012 + vec2(atmoTime * 0.015, atmoTime * 0.006);
  n = vnoise(q) * 0.65 + vnoise(q * 2.7 + 5.0) * 0.35;
  vec2 uv = clamp((p.xz - atmoRim.xy) * atmoRim.zw, 0.0, 1.0);
  float out_ = texture2D(atmoMask, uv).r * ${f(RIM.range)} + (n - 0.5) * 50.0;
  return smoothstep(0.0, ${f(RIM.depth)}, out_);
}
float rimMist(vec3 p) {
  float n;
  float reach = rimReach(p, n);
  // The bank stands higher the further out it lies, so the set's far ends
  // sink into it and only the tallest shapes show.
  float top = ${f(RIM.height)} * (0.7 + 0.6 * n) * (1.0 + 1.2 * reach * reach);
  return reach * (1.0 - smoothstep(top * 0.35, top, p.y - ${f(RIVER.waterY)}));
}
float fogBase(vec3 ro, vec3 p) {
  vec3 d = p - ro;
  float dist = length(d);
  vec3 rd = d / max(dist, 1e-4);
  // The haze lies over the city, not above it: from high up only the part
  // of the ray below its top counts, so the city still reads when the camera
  // rises (eye-level and overview shots are unchanged).
  float lo = min(ro.y, p.y), hi = max(ro.y, p.y);
  float below = hi - lo < 1e-3 ? step(lo, ${f(FOG.top)}) : clamp((${f(FOG.top)} - lo) / (hi - lo), 0.0, 1.0);
  // Toward the horizon the whole ray counts again, so the far set stays pale.
  below = mix(1.0, below, smoothstep(0.08, 0.3, abs(rd.y)));
  dist = max(dist - ${f(FOG.start)}, 0.0) * below;
  float b = ${f(FOG.heightFalloff)};
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float fh = ${f(FOG.heightDensity)} * exp(-(ro.y - (${f(RIVER.waterY)})) * b) * (1.0 - exp(-dist * ry * b)) / (ry * b);
  return clamp(1.0 - exp(-(dist * ${f(FOG.density)} + fh)), 0.0, 0.985);
}
float fogAmount(vec3 ro, vec3 p) {
  return 1.0 - (1.0 - fogBase(ro, p)) * (1.0 - rimMist(p));
}
vec3 applyAtmo(vec3 col, vec3 ro, vec3 p) {
  vec3 rd = normalize(p - ro);
  // Looking down into the streets the haze darkens, so the ground stays night.
  // Outside the set the haze takes the mist's colour, so whatever stands
  // out there fades pale, never to a dark shape.
  float n;
  vec3 haze = mix(atmoColor(rd), rimColor(rd), 0.8 * rimReach(p, n));
  col = mix(col, haze * (1.0 - 0.55 * smoothstep(0.0, -0.7, rd.y)), fogBase(ro, p));
  // The rim's mist is the sky's own colour at the horizon, a little moonlit,
  // so the set never ends in black.
  float k = rimMist(p);
  float roll = 0.86 + 0.28 * vnoise(p.xz * 0.03 + atmoTime * 0.02);
  return mix(col, rimColor(rd) * roll, k);
}
`;

/** A GLSL mat3 literal for the inverse of a matrix given by its columns, as three's shaders write them. */
function invMat3(c0: number[], c1: number[], c2: number[]): string {
  const m = new Matrix3().set(c0[0] ?? 0, c1[0] ?? 0, c2[0] ?? 0, c0[1] ?? 0, c1[1] ?? 0, c2[1] ?? 0, c0[2] ?? 0, c1[2] ?? 0, c2[2] ?? 0).invert();
  return `mat3(${Array.from(m.elements, (e) => e.toFixed(6)).join(", ")})`;
}

/**
 * The look's own shaders (sky, water, glows, pools, scrims, spots) write the
 * colour wanted on screen, untouched, as the frames do. Drawn straight to the
 * canvas (low tier) that is what shows. Drawn into the post-processing
 * target (mid and high), three's OutputPass would tone-map and encode it a
 * second time and the dark blues would come out about four times lighter:
 * the "mist washes out the middle rows" fault. There, rawOut() returns the
 * linear value that ACES filmic (exposure 1) and sRGB encoding map back to
 * the wanted colour, so every tier shows the same picture. three defines
 * TONE_MAPPING only when a material renders to the screen.
 */
export const RAW_OUT = /* glsl */ `
// Blending happens in linear light on the post path, where a pale scrim over
// dark blue covers much more than it does on screen: thin it to match.
float rawAlpha(float a) {
#ifdef TONE_MAPPING
  return a;
#else
  return a * 0.35;
#endif
}
vec3 rawOut(vec3 c) {
#ifdef TONE_MAPPING
  return c;
#else
  const mat3 INV_OUT = ${invMat3([1.60475, -0.10208, -0.00327], [-0.53108, 1.10813, -0.07276], [-0.07367, -0.00605, 1.07602])};
  const mat3 INV_IN = ${invMat3([0.59719, 0.076, 0.0284], [0.35458, 0.90834, 0.13383], [0.04823, 0.01566, 0.83777])};
  c = clamp(c, 0.0, 0.999);
  vec3 lin = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  // Capped, so the moon comes back about 2 (it blooms) rather than 12.
  vec3 y = clamp(INV_OUT * lin, 0.0, 0.9);
  vec3 A = 0.983729 * y - 1.0;
  vec3 B = 0.432951 * y - 0.0245786;
  vec3 C = 0.238081 * y + 0.000090537;
  vec3 v = (-B - sqrt(max(B * B - 4.0 * A * C, 0.0))) / (2.0 * A);
  return max(INV_IN * v * 0.6, 0.0);
#endif
}
#ifndef TONE_MAPPING
// three's ACES filmic (exposure 1) and sRGB encoding: what OutputPass will show.
vec3 toDisplay(vec3 c) {
  const mat3 ACES_IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 ACES_OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = ACES_IN * (c / 0.6);
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = clamp(ACES_OUT * c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
#endif
`;

const RIM_RES = [256, 128] as const;
const emptyMask = new DataTexture(new Uint8Array(4), 1, 1, RGBAFormat);
emptyMask.needsUpdate = true;

/** The rim's uniforms, shared by every material in the city (see patchRim). */
export const RIM_UNIFORMS = {
  atmoRim: { value: new Vector4(0, 0, 0, 0) },
  atmoTime: { value: 0 },
  atmoMask: { value: emptyMask as Texture },
};

/** A shape of the dressed set, in world x, z: an axis-aligned box or a disc. */
export type RimShape = { box: [number, number, number, number] } | { disc: [number, number, number] };

/**
 * Builds the top-down map of the dressed set: for each texel, how far (in
 * world units, up to RIM.range) the ground there lies outside every shape.
 * The mist (rimMist) closes in with that distance, so the set dissolves into
 * it along its own outline, round the neighbourhoods that stand proud of the
 * rows, rather than at a box.
 */
export function setRimShapes(shapes: readonly RimShape[]): void {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const s of shapes) {
    const [a, b, c, d] = "box" in s ? s.box : [s.disc[0] - s.disc[2], s.disc[1] - s.disc[2], s.disc[0] + s.disc[2], s.disc[1] + s.disc[2]];
    x0 = Math.min(x0, a);
    z0 = Math.min(z0, b);
    x1 = Math.max(x1, c);
    z1 = Math.max(z1, d);
  }
  if (!Number.isFinite(x0)) return;
  const pad = RIM.range + 20;
  x0 -= pad;
  z0 -= pad;
  x1 += pad;
  z1 += pad;
  const [W, H] = RIM_RES;
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    const z = z0 + ((j + 0.5) / H) * (z1 - z0);
    for (let i = 0; i < W; i++) {
      const x = x0 + ((i + 0.5) / W) * (x1 - x0);
      let d: number = RIM.range;
      for (const s of shapes) {
        if ("box" in s) {
          const [a, b, c, e] = s.box;
          d = Math.min(d, Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - z, 0, z - e)));
        } else d = Math.min(d, Math.max(0, Math.hypot(x - s.disc[0], z - s.disc[1]) - s.disc[2]));
      }
      const v = Math.round((d / RIM.range) * 255);
      const k = (j * W + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = v;
      data[k + 3] = 255;
    }
  }
  const t = new DataTexture(data, W, H, RGBAFormat);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  RIM_UNIFORMS.atmoMask.value.dispose();
  RIM_UNIFORMS.atmoMask.value = t;
  RIM_UNIFORMS.atmoRim.value.set(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
}

const patched = new WeakSet<Material>();

/**
 * Gives every material under `root` the rim's uniforms, which the
 * atmosphere's chunks read. The look's own shaders take them into their
 * uniforms; built-in materials through onBeforeCompile, keeping any hook
 * they already have (and its program key). Cheap to repeat: each material
 * is patched once.
 */
export function patchRim(root: Object3D): void {
  root.traverse((o) => {
    const m = (o as Mesh).material;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) {
      if (patched.has(x)) continue;
      patched.add(x);
      if (x instanceof ShaderMaterial) {
        Object.assign(x.uniforms, RIM_UNIFORMS);
      } else {
        const prev = x.onBeforeCompile;
        const key = x.customProgramCacheKey();
        x.onBeforeCompile = (s, r) => {
          prev.call(x, s, r);
          Object.assign(s.uniforms, RIM_UNIFORMS);
        };
        x.customProgramCacheKey = () => key;
      }
      x.needsUpdate = true;
    }
  });
}

let installed = false;

/** Replaces three's fog chunks with the atmosphere. Idempotent; call before any material compiles. */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  ShaderChunk.fog_pars_vertex = "#ifdef USE_FOG\n varying vec3 vFogW;\n#endif";
  ShaderChunk.fog_vertex = [
    "#ifdef USE_FOG",
    " vec4 fogWp = vec4(transformed, 1.0);",
    " #ifdef USE_INSTANCING",
    "  fogWp = instanceMatrix * fogWp;",
    " #endif",
    " vFogW = (modelMatrix * fogWp).xyz;",
    "#endif",
  ].join("\n");
  // three applies fog after tone mapping, so on screen the haze is mixed in
  // display space. On the post path the colour is still linear here: mix it
  // in display space too, and keep what was brighter than the screen shows
  // (lamps, lit glass) so it still blooms.
  ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vFogW;\n uniform vec3 fogColor;\n uniform float fogDensity;\n${ATMO}\n${RAW_OUT}\n#endif`;
  ShaderChunk.fog_fragment = [
    "#ifdef USE_FOG",
    "#ifdef TONE_MAPPING",
    " gl_FragColor.rgb = applyAtmo(gl_FragColor.rgb, cameraPosition, vFogW);",
    "#else",
    " { vec3 lin = gl_FragColor.rgb; vec3 disp = toDisplay(lin);",
    "   vec3 excess = max(lin - rawOut(disp), 0.0) * (1.0 - fogAmount(cameraPosition, vFogW));",
    "   gl_FragColor.rgb = rawOut(applyAtmo(disp, cameraPosition, vFogW)) + excess; }",
    "#endif",
    "#endif",
  ].join("\n");
}

/** The sky: gradient, two bands of flat cloud shapes, a big haloed moon, a few stars. */
export function buildSky(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { time: { value: 0 }, skyOff: { value: new Vector2() }, skyCover: { value: cloudOver(0) } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = modelViewMatrix * vec4(position, 0.0);
        gl_Position = projectionMatrix * vec4(p.xyz, 1.0);
        gl_Position.z = gl_Position.w * 0.9999;
      }`,
    fragmentShader:
      ATMO +
      RAW_OUT +
      /* glsl */ `
      uniform float time; uniform vec2 skyOff; uniform float skyCover;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 haze = atmoColor(d);
        // The mist bank's top along the horizon (see rimColor).
        haze = mix(haze, rimColor(d), 1.0 - smoothstep(-0.02, 0.06, h));
        vec3 col = mix(haze, ${lin(P.skyMid)}, smoothstep(0.0, 0.3, h));
        col = mix(col, ${lin(P.skyTop)}, smoothstep(0.18, 0.75, h));
        float md = max(dot(d, MOON_DIR), 0.0);
        // The halo in moonlight blue: the glow's colour, written raw, shows as a teal band between the clouds.
        vec3 glowC = ${lin(P.moonlight)};
        col += glowC * (pow(md, 900.0) * 0.9 + pow(md, 90.0) * 0.42 + pow(md, 9.0) * 0.16);
        float ring = smoothstep(0.012, 0.0, abs(acos(md) - 0.26));
        col += glowC * ring * 0.035;
        // The clouds ride the city's wind (wind.ts) and thicken as it veils the moon.
        vec2 cp = (d.xz / (h + 0.22) + skyOff) * vec2(0.9, 3.2);
        float n1 = fbm(cp * 1.1 + 3.0), n2 = fbm(cp * 2.3 + 11.0);
        float thick = 0.06 * (skyCover - 0.45);
        float c1 = smoothstep(0.50 - thick, 0.535 - thick, n1) * smoothstep(0.015, 0.14, h);
        float c2 = smoothstep(0.55 - thick, 0.57 - thick, n2) * smoothstep(0.03, 0.2, h);
        vec3 cloudDark = mix(col * 0.55, ${lin(P.skyMid)} * 0.6, 0.5);
        // Lit by the moon in its own pale blue: the glow's colour turns teal once tone mapped.
        vec3 cloudLit = col * 1.25 + ${lin(P.moonlight)} * pow(md, 6.0) * 0.4;
        col = mix(col, cloudDark, c1 * 0.8);
        col = mix(col, cloudLit, c2 * (1.0 - c1) * 0.55);
        vec2 sp = d.xz / (abs(h) + 0.3) * 190.0;
        float st = step(0.9965, hash21(floor(sp))) * smoothstep(0.12, 0.5, h) * (1.0 - c1) * (1.0 - c2);
        col += vec3(0.8, 0.9, 1.0) * st * (0.25 + 0.6 * hash21(floor(sp) + 7.0));
        // A big pale disc (about 4 degrees across) with soft grey seas: bright,
        // but not so bright that the seas burn out.
        float disc = smoothstep(0.99738, 0.99762, dot(d, MOON_DIR));
        float mare = fbm(d.xy * 38.0 + 4.0);
        col = mix(col, ${lin(P.moon)} * (1.05 - 0.22 * smoothstep(0.42, 0.62, mare)), disc);
        // Written without tone mapping or sRGB encoding, as in the style
        // frames: the sky stays darker than the fogged buildings against it.
        #ifndef TONE_MAPPING
        // On the post path keep the moon under the bloom threshold, so its
        // disc stays a crisp shape with the tower's curl cut out of it.
        col = min(col, vec3(0.82));
        #endif
        gl_FragColor = vec4(rawOut(col), 1.0);
      }`,
  });
  const sky = new Mesh(new SphereGeometry(3000, 32, 16), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}

const skyWind = { x: 0, z: 0 };

/**
 * Moves buildSky's clouds with the wind and sets how thick they are, as the
 * cloud shadows and the moon's dimming do (nightfx.ts). Without motion the sky
 * stands still at t = 0. Two uniform writes: nothing recompiles.
 */
export function driftSky(sky: Mesh, t: number, dt: number, motion: boolean): void {
  const u = (sky.material as ShaderMaterial).uniforms;
  if (!motion || !u.skyOff || !u.skyCover) return;
  windAt(t, skyWind);
  const step = Math.min(dt, 0.25) * 0.0045;
  (u.skyOff.value as Vector2).x -= skyWind.x * step;
  (u.skyOff.value as Vector2).y -= skyWind.z * step;
  u.skyCover.value = cloudOver(t);
}
