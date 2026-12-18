// The figures' material: flat-shaded Lambert (so the look's fog, moonlight
// and shadows apply as to everything else) with a vertex stage that dresses
// and poses each instance, and a fragment stage that lights the lantern glass
// and lets the lantern light the figure that carries it. The figure itself
// stays near-black, a silhouette against the lamp pools and lit doors behind
// it; only a faint cool rim of moonlight traces its edge, strongest on the
// side toward the moon (a dark ride's back light).
//
// Per instance: `opts` (hat, coat, hand, neck option), `pose0..2` (the twelve
// pose numbers from pose.ts) and `lamp` (lantern colour times brightness, and
// how strongly it lights its carrier). Per vertex: `meta` (bone, slot,
// option, tone) from kit.ts. Options an instance does not wear collapse to a
// point, so a crowd in any costume is still one draw per kind.

import { Color, MeshDepthMaterial, MeshLambertMaterial, RGBADepthPacking, Vector3 } from "three";
import { MOON_DIR } from "../nocturne/atmo";
import { P } from "../nocturne/style";
import { BONE, J } from "./kit";

const f = (n: number): string => n.toFixed(4);

const PARS = /* glsl */ `
attribute vec4 meta;
attribute vec4 opts;
attribute vec4 pose0;
attribute vec4 pose1;
attribute vec4 pose2;
attribute vec4 lamp;
uniform vec3 hooks[3];
uniform float isLead;
uniform float lanternDrop;
varying vec3 vLamp;
varying float vTone;
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
const vec3 HIP_L = vec3(${f(J.hipX)}, ${f(J.hip)}, 0.0);
const vec3 HIP_R = vec3(${f(-J.hipX)}, ${f(J.hip)}, 0.0);
const vec3 SH_L = vec3(${f(J.shoulderX)}, ${f(J.shoulder - 0.01)}, 0.01);
const vec3 SH_R = vec3(${f(-J.shoulderX)}, ${f(J.shoulder - 0.01)}, 0.01);
const vec3 NECK = vec3(0.0, ${f(J.neck)}, 0.025);
const vec3 WAIST = vec3(0.0, ${f(J.hip)}, 0.0);
const vec3 HAND_R = vec3(${f(J.handR[0])}, ${f(J.handR[1])}, ${f(J.handR[2])});
const vec3 GRIP = vec3(${f(J.grip[0])}, ${f(J.grip[1])}, ${f(J.grip[2])});
vec3 armRight(vec3 p) { return rotX(pose0.w) * rotZ(-pose1.y) * (p - SH_R) + SH_R; }
vec3 upper(vec3 p) { return rotZ(pose2.z) * rotX(pose1.z) * (p - WAIST) + WAIST; }
`;

const POSE = /* glsl */ `
vec3 transformed = vec3(position);
float bone = meta.x;
float worn = 1.0;
if (meta.y > -0.5) {
  int slot = int(meta.y + 0.5);
  worn = abs(opts[slot] - meta.z) < 0.5 ? 1.0 : 0.0;
}
// A lead's pole rides with its hand but stays upright, so a lifted lantern goes straight up.
vec3 gripShift = upper(armRight(GRIP)) - GRIP;
vec3 hookAt = isLead > 0.5 ? hooks[int(opts.x + 0.5)] + gripShift : upper(armRight(HAND_R));
int b = int(bone + 0.5);
if (b == ${BONE.body}) {
  transformed = upper(transformed);
} else if (b == ${BONE.head}) {
  transformed = upper(rotX(pose1.w) * rotY(pose2.w) * (transformed - NECK) + NECK);
} else if (b == ${BONE.legL}) {
  transformed = rotX(pose0.x) * (transformed - HIP_L) + HIP_L;
} else if (b == ${BONE.legR}) {
  transformed = rotX(pose0.y) * (transformed - HIP_R) + HIP_R;
} else if (b == ${BONE.armL}) {
  transformed = upper(rotX(pose0.z) * rotZ(pose1.x) * (transformed - SH_L) + SH_L);
} else if (b == ${BONE.armR}) {
  transformed = upper(armRight(transformed));
} else if (b == ${BONE.skirt}) {
  transformed = upper(rotX(pose2.y) * (transformed - WAIST) + WAIST);
} else if (b == ${BONE.lantern}) {
  // The lantern hangs plumb from its ring, swinging a little with the walk.
  transformed = hookAt + rotX(pose2.y * 0.6) * transformed;
} else {
  transformed = transformed + gripShift;
}
transformed.y += pose2.x;
transformed *= worn;
// The lantern lights its carrier: strongest on the hand and face beside it.
vec3 glass = hookAt + vec3(0.0, -lanternDrop, 0.0);
float d = distance(transformed, glass);
vTone = meta.w;
vLamp = lamp.rgb * lamp.a * 0.12 * max(meta.w, 0.0) / (1.0 + d * d * 90.0);
if (meta.w < 0.0) vLamp = lamp.rgb;
`;

// The moon rim: an edge term (view-space normal at a grazing angle to the
// eye), weighted toward normals that face the moon. Faint on purpose.
const RIM = /* glsl */ `
if (vTone >= 0.0) {
  vec3 eyeDir = normalize(vViewPosition);
  vec3 moonView = normalize((viewMatrix * vec4(moonDir, 0.0)).xyz);
  float edge = 1.0 - max(dot(normal, eyeDir), 0.0);
  totalEmissiveRadiance += moonRim * edge * edge * edge * (0.3 + 0.7 * max(dot(normal, moonView), 0.0));
}
`;

/** The moon rim's strength, as a fraction of moonlight. */
export const MOON_RIM = 0.05;

export interface FigureMaterials {
  body: MeshLambertMaterial;
  depth: MeshDepthMaterial;
}

/** Shader uniforms shared by the body and its shadow. */
function uniforms(hooks: Float32Array, lead: boolean): Record<string, { value: unknown }> {
  const list: Vector3[] = [];
  for (let i = 0; i < 3; i++) list.push(new Vector3(hooks[i * 3] ?? J.handR[0], hooks[i * 3 + 1] ?? J.handR[1], hooks[i * 3 + 2] ?? J.handR[2]));
  return {
    hooks: { value: list },
    isLead: { value: lead ? 1 : 0 },
    lanternDrop: { value: lead ? 0.1 : 0.07 },
    moonDir: { value: MOON_DIR.clone() },
    moonRim: { value: new Color(P.moonlight).multiplyScalar(MOON_RIM) },
  };
}

/** The body and shadow materials for one kind. */
export function figureMaterials(hooks: Float32Array, lead: boolean): FigureMaterials {
  const u = uniforms(hooks, lead);
  const body = new MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  body.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${PARS}`).replace("#include <begin_vertex>", POSE);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLamp;\nvarying float vTone;\nuniform vec3 moonDir;\nuniform vec3 moonRim;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= max(vTone, 0.0);")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vLamp;\n${RIM}`);
  };
  body.customProgramCacheKey = () => `orion-figure-${lead ? "lead" : "worker"}`;
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${PARS}`).replace("#include <begin_vertex>", POSE);
  };
  depth.customProgramCacheKey = () => `orion-figure-depth-${lead ? "lead" : "worker"}`;
  return { body, depth };
}
