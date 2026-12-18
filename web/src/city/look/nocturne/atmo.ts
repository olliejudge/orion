// The atmosphere: one GLSL function colours the sky's horizon, the fog and
// the water (art direction, "Fog and atmosphere"), so every layer of the city
// lightens toward the same green-gold haze under the moon and the same teal
// away from it. Three's fog chunks are replaced once for the whole page, so
// every built-in material gets analytic height fog without post-processing.

import { BackSide, Color, Mesh, ShaderChunk, ShaderMaterial, SphereGeometry, Vector3 } from "three";
import { RIVER } from "../../plan/layout";
import { FOG, P } from "./style";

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
const vec3 MOON_DIR = vec3(${f(MOON_DIR.x)}, ${f(MOON_DIR.y)}, ${f(MOON_DIR.z)});
const vec3 HAZE_COOL = ${lin(P.hazeCool)};
const vec3 HAZE_WARM = ${lin(P.hazeWarm)};
vec3 atmoColor(vec3 rd) {
  vec2 h = normalize(rd.xz + vec2(1e-5));
  vec2 mh = normalize(MOON_DIR.xz);
  float m = max(dot(h, mh), 0.0);
  return mix(HAZE_COOL * 0.55, HAZE_WARM * 0.62, pow(m, 5.0)) + HAZE_WARM * 0.25 * pow(m, 40.0);
}
float fogAmount(vec3 ro, vec3 p) {
  vec3 d = p - ro;
  float dist = length(d);
  vec3 rd = d / max(dist, 1e-4);
  dist = max(dist - ${f(FOG.start)}, 0.0);
  float b = ${f(FOG.heightFalloff)};
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float fh = ${f(FOG.heightDensity)} * exp(-(ro.y - (${f(RIVER.waterY)})) * b) * (1.0 - exp(-dist * ry * b)) / (ry * b);
  return clamp(1.0 - exp(-(dist * ${f(FOG.density)} + fh)), 0.0, 0.985);
}
vec3 applyAtmo(vec3 col, vec3 ro, vec3 p) {
  vec3 rd = normalize(p - ro);
  // Looking down into the streets the haze darkens, so the ground stays night.
  return mix(col, atmoColor(rd) * (1.0 - 0.55 * smoothstep(0.0, -0.7, rd.y)), fogAmount(ro, p));
}
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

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
  ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vFogW;\n uniform vec3 fogColor;\n uniform float fogDensity;\n${ATMO}\n#endif`;
  ShaderChunk.fog_fragment = "#ifdef USE_FOG\n gl_FragColor.rgb = applyAtmo(gl_FragColor.rgb, cameraPosition, vFogW);\n#endif";
}

/** The sky: gradient, two bands of flat cloud shapes, a big haloed moon, a few stars. */
export function buildSky(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { time: { value: 0 } },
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
      /* glsl */ `
      uniform float time;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 haze = atmoColor(d);
        vec3 col = mix(haze, ${lin(P.skyMid)}, smoothstep(0.0, 0.3, h));
        col = mix(col, ${lin(P.skyTop)}, smoothstep(0.18, 0.75, h));
        float md = max(dot(d, MOON_DIR), 0.0);
        vec3 glowC = ${lin(P.moonGlow)};
        col += glowC * (pow(md, 900.0) * 0.9 + pow(md, 90.0) * 0.42 + pow(md, 9.0) * 0.16);
        float ring = smoothstep(0.012, 0.0, abs(acos(md) - 0.26));
        col += glowC * ring * 0.035;
        vec2 cp = d.xz / (h + 0.22) * vec2(0.9, 3.2) + vec2(time * 0.004, 0.0);
        float n1 = fbm(cp * 1.1 + 3.0), n2 = fbm(cp * 2.3 + 11.0);
        float c1 = smoothstep(0.50, 0.535, n1) * smoothstep(0.015, 0.14, h);
        float c2 = smoothstep(0.55, 0.57, n2) * smoothstep(0.03, 0.2, h);
        vec3 cloudDark = mix(col * 0.55, ${lin(P.skyMid)} * 0.6, 0.5);
        vec3 cloudLit = col * 1.25 + glowC * pow(md, 6.0) * 0.5;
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
        if (h < 0.0) col = haze;
        // Written without tone mapping or sRGB encoding, as in the style
        // frames: the sky stays darker than the fogged buildings against it.
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new Mesh(new SphereGeometry(3000, 32, 16), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}
