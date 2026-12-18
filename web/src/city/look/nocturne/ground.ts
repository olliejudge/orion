// The ground: both banks as wet cobbles, the roads and streets, the river
// between stone quay walls, and arched bridges. The river and the streets
// carry the signature effect, reflections smeared into vertical streaks:
// sampled from planar mirrors on the tiers that have them, from the sky and
// painted streaks on the low tier.

import { BufferAttribute, BufferGeometry, Color, ExtrudeGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshLambertMaterial, Path, ShaderMaterial, Shape, type Texture } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { EMBANKMENT_ROAD, RIVER, riverZ } from "../../plan/layout";
import type { Point } from "../../plan/neighbourhood";
import type { CityLayout } from "../../plan/streets";
import { ATMO, lin, RAW_OUT } from "./atmo";
import { K, Kit, mul, RY, T } from "./kit";
import { P } from "./style";

/** How far the ground and water reach beyond the city. */
export const REACH = 900;

/** A flat strip along a polyline, at height y, with up normals and a vertex colour. */
export function ribbon(points: Point[], width: number, y: number, hex: string, closed = false): BufferGeometry {
  const pts = closed && points.length > 0 ? [...points, points[0] as Point] : points;
  const pos: number[] = [];
  const side = (i: number): [number, number] => {
    const a = pts[Math.max(0, i - 1)] as Point;
    const b = pts[Math.min(pts.length - 1, i + 1)] as Point;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1;
    return [(-dz / d) * (width / 2), (dx / d) * (width / 2)];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i] as Point;
    const b = pts[i + 1] as Point;
    const [ax, az] = side(i);
    const [bx, bz] = side(i + 1);
    pos.push(a.x + ax, y, a.z + az, b.x + bx, y, b.z + bz, a.x - ax, y, a.z - az);
    pos.push(a.x - ax, y, a.z - az, b.x + bx, y, b.z + bz, b.x - bx, y, b.z - bz);
  }
  return upFacing(pos, hex);
}

/** A strip between two curves z = near(x) and z = far(x), from x0 to x1. */
function band(x0: number, x1: number, near: (x: number) => number, far: (x: number) => number, y: number, hex: string): BufferGeometry {
  const pos: number[] = [];
  for (let x = x0; x < x1; x += 12) {
    const xb = Math.min(x1, x + 12);
    pos.push(x, y, near(x), xb, y, near(xb), x, y, far(x));
    pos.push(x, y, far(x), xb, y, near(xb), xb, y, far(xb));
  }
  return upFacing(pos, hex);
}

function upFacing(pos: number[], hex: string): BufferGeometry {
  // Strips may wind either way; make every triangle face up.
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i] ?? 0, az = pos[i + 2] ?? 0, bx = pos[i + 3] ?? 0, bz = pos[i + 5] ?? 0, cx = pos[i + 6] ?? 0, cz = pos[i + 8] ?? 0;
    if ((bx - ax) * (cz - az) - (bz - az) * (cx - ax) > 0) {
      for (let k = 0; k < 3; k++) {
        const t = pos[i + 3 + k] ?? 0;
        pos[i + 3 + k] = pos[i + 6 + k] ?? 0;
        pos[i + 6 + k] = t;
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute("normal", new BufferAttribute(n, 3));
  const c = new Color(hex);
  const col = new Float32Array(pos.length);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  g.setAttribute("color", new BufferAttribute(col, 3));
  return g;
}

/** A vertical face along a polyline from y0 to y1. */
function wall(points: Point[], y0: number, y1: number): BufferGeometry {
  const pos: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    pos.push(a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export interface Mirrors {
  river: { texture: Texture; matrix: Matrix4 } | null;
  street: { texture: Texture; matrix: Matrix4 } | null;
}

export interface GroundLayer {
  ground: Mesh;
  water: Mesh;
  waterMaterial: ShaderMaterial;
  groundMaterial: MeshLambertMaterial;
  /** Lamp feet along both embankments. */
  lamps: Point[];
}

export function buildGround(layout: CityLayout, kit: Kit, mirrors: Mirrors, dummy: Texture): GroundLayer {
  const L = layout.plan.halfLength + REACH;
  const edge = (side: number) => (x: number) => riverZ(x) + side * RIVER.halfWidth;
  const parts: BufferGeometry[] = [band(-L, L, edge(-1), () => -REACH, 0, P.ground), band(-L, L, edge(1), () => REACH, 0, P.ground)];
  for (const bank of ["north", "south"] as const) parts.push(ribbon(layout.roads[bank], EMBANKMENT_ROAD, 0.02, P.street));
  for (const h of layout.hoods) for (const s of h.streets) parts.push(ribbon(s.points, s.width + 0.3, 0.025, P.street, s.closed));
  for (const [a, b] of layout.links) parts.push(ribbon([a, b], 1.9, 0.022, P.street));
  const ground = new Mesh(mergeGeometries(parts), groundMaterial(mirrors, dummy));
  ground.receiveShadow = true;
  ground.layers.set(1);
  for (const p of parts) p.dispose();

  // Quay walls with a parapet and piers, and stairs down to the water now and then.
  for (const side of [-1, 1]) {
    const line: Point[] = [];
    for (let x = -L; x <= L; x += 8) line.push({ x, z: edge(side)(x) });
    const face = wall(line, RIVER.waterY - 2, 0);
    kit.add(face, new Matrix4(), P.quay, 0);
    face.dispose();
    for (let x = -layout.plan.halfLength - 200; x < layout.plan.halfLength + 200; x += 4.5) {
      const z = edge(side)(x) + side * 0.25;
      const slope = (riverZ(x + 1) - riverZ(x - 1)) / 2;
      const m = mul(T(x, 0, z), RY(-Math.atan(slope)));
      kit.box(mul(m, T(0, 0.28, 0)), 4.5, 0.55, 0.35, P.stone, 0);
      kit.box(mul(m, T(2.25, 0.38, 0)), 0.55, 0.75, 0.5, P.trim, 0);
    }
  }
  // Bridges: stone arches from one extruded profile.
  for (const bx of layout.plan.bridges) bridge(kit, bx);

  // Lamps along both embankments, on the river side of the road.
  const lamps: Point[] = [];
  for (const side of [-1, 1]) for (let x = -layout.plan.halfLength - 80; x <= layout.plan.halfLength + 80; x += 8.5) lamps.push({ x: x + (side > 0 ? 4 : 0) + kit.rr(-0.4, 0.4), z: edge(side)(x) + side * 1.3 });

  const waterMaterial = riverMaterial(mirrors, dummy);
  const water = new Mesh(waterGeometry(L), waterMaterial);
  water.layers.set(1);
  return { ground, water, waterMaterial, groundMaterial: ground.material as MeshLambertMaterial, lamps };
}

function waterGeometry(L: number): BufferGeometry {
  const pos: number[] = [];
  const w = RIVER.halfWidth + 1;
  for (let x = -L; x < L; x += 10) {
    const a = riverZ(x);
    const b = riverZ(x + 10);
    pos.push(x, RIVER.waterY, a - w, x, RIVER.waterY, a + w, x + 10, RIVER.waterY, b - w);
    pos.push(x + 10, RIVER.waterY, b - w, x, RIVER.waterY, a + w, x + 10, RIVER.waterY, b + w);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  return g;
}

function bridge(kit: Kit, bx: number): void {
  const half = RIVER.halfWidth + 3;
  const deck = 4.2;
  const s = new Shape();
  s.moveTo(-half, RIVER.waterY - 2);
  s.lineTo(-half, 0.3);
  s.quadraticCurveTo(0, deck + 1.6, half, 0.3);
  s.lineTo(half, RIVER.waterY - 2);
  s.closePath();
  const n = 3;
  const span = (half * 2 - 6) / n;
  for (let i = 0; i < n; i++) {
    const cx = -half + 3 + span * (i + 0.5);
    const r = span * 0.36;
    const top = RIVER.waterY + 1.4;
    const hole = new Path();
    hole.moveTo(cx - r, RIVER.waterY - 2);
    hole.lineTo(cx - r, top);
    hole.absarc(cx, top, r, Math.PI, 0, true);
    hole.lineTo(cx + r, RIVER.waterY - 2);
    hole.closePath();
    s.holes.push(hole);
  }
  const g = new ExtrudeGeometry(s, { depth: 5.5, bevelEnabled: false, curveSegments: 10 });
  g.translate(0, 0, -2.75);
  g.rotateY(-Math.PI / 2);
  const zc = riverZ(bx);
  kit.add(g, T(bx, 0, zc), P.quay, 0);
  g.dispose();
  for (let i = -4; i <= 4; i++) {
    const z = (i / 4) * (half - 1);
    const y = 0.3 + (deck + 1.6 - 0.3) * 0.5 * (1 - (z / half) ** 2);
    for (const sx of [-2.6, 2.6]) {
      kit.box(T(bx + sx, y + 0.5, zc + z), 0.45, 1.1, 0.45, P.stone, 0);
      if (i % 2 === 0) kit.glow(bx + sx, y + 1.9 * K * 2, zc + z, P.gaslight, 2.4, 1.9, 1);
    }
  }
  for (const sx of [-2.7, 2.7]) for (let i = -4; i < 4; i++) {
    const z0 = (i / 4) * (half - 1);
    const z1 = ((i + 1) / 4) * (half - 1);
    const y0 = 0.3 + (deck + 1.6 - 0.3) * 0.5 * (1 - (z0 / half) ** 2);
    const y1 = 0.3 + (deck + 1.6 - 0.3) * 0.5 * (1 - (z1 / half) ** 2);
    const len = Math.hypot(z1 - z0, y1 - y0);
    const m = mul(T(bx + sx, (y0 + y1) / 2 + 0.55, zc + (z0 + z1) / 2), new Matrix4().makeRotationX(-Math.atan2(y1 - y0, z1 - z0)));
    kit.box(m, 0.25, 0.5, len + 0.05, P.stone, 0);
  }
}

/** Wet cobbles: a flat colour with a cobble pattern, and on the higher tiers the street mirror smeared into vertical streaks. */
function groundMaterial(mirrors: Mirrors, dummy: Texture): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  const wet = mirrors.street ? 1 : 0;
  m.onBeforeCompile = (s) => {
    s.uniforms.tMirror = { value: mirrors.street?.texture ?? dummy };
    s.uniforms.uMirrorMatrix = { value: mirrors.street?.matrix ?? new Matrix4() };
    s.uniforms.uWet = { value: wet };
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirrorCoord;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\n vMirrorCoord = uMirrorMatrix * modelMatrix * vec4(transformed, 1.0);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D tMirror; uniform float uWet; varying vec4 vMirrorCoord;")
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        vec2 cq = vFogW.xz * 2.2;
        vec2 cell = fract(cq + vec2(floor(cq.y) * 0.5, 0.0)) - 0.5;
        float cob = smoothstep(0.5, 0.38, max(abs(cell.x), abs(cell.y)));
        diffuseColor.rgb *= 0.7 + 0.5 * cob * (0.6 + 0.8 * hash21(floor(cq + vec2(floor(cq.y) * 0.5, 0.0))));`,
      )
      .replace(
        "#include <opaque_fragment>",
        /* glsl */ `
        float puddle = smoothstep(0.42, 0.6, fbm(vFogW.xz * 0.09 + 9.0));
        if (uWet > 0.0) {
          vec3 refl = vec3(0.0);
          for (int i = 0; i < 7; i++) {
            float t = float(i) / 6.0 - 0.5;
            vec4 mc = vMirrorCoord;
            mc.x += (cob - 0.5) * mix(0.02, 0.003, puddle) * mc.w;
            mc.y += t * mix(0.11, 0.03, puddle) * mc.w;
            refl += texture2DProj(tMirror, mc).rgb;
          }
          refl /= 7.0;
          vec3 V = normalize(cameraPosition - vFogW);
          float fres = 0.06 + 0.94 * pow(1.0 - max(V.y, 0.0), 3.0);
          outgoingLight = outgoingLight * (1.0 - 0.45 * fres * uWet) + refl * fres * mix(0.36, 0.8, puddle) * uWet;
        } else {
          // No mirror: puddles still catch a little of the sky.
          vec3 V = normalize(cameraPosition - vFogW);
          float fres = pow(1.0 - max(V.y, 0.0), 4.0);
          outgoingLight += atmoColor(reflect(-V, vec3(0.0, 1.0, 0.0))) * fres * puddle * 0.25;
        }
        #include <opaque_fragment>`,
      );
  };
  return m;
}

/** The river: reflection broken into horizontal dashes, flat moon glitter, sky colour at grazing angles. */
function riverMaterial(mirrors: Mirrors, dummy: Texture): ShaderMaterial {
  return new ShaderMaterial({
    fog: false,
    uniforms: {
      tMirror: { value: mirrors.river?.texture ?? dummy },
      uMirrorMatrix: { value: mirrors.river?.matrix ?? new Matrix4() },
      uRefl: { value: mirrors.river ? 1 : 0 },
      time: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform mat4 uMirrorMatrix; varying vec4 vMirrorCoord; varying vec3 vW;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vMirrorCoord = uMirrorMatrix * wp; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader:
      ATMO +
      RAW_OUT +
      /* glsl */ `
      uniform sampler2D tMirror; uniform float uRefl; uniform float time;
      varying vec4 vMirrorCoord; varying vec3 vW;
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float dist = length(cameraPosition - vW);
        vec2 p = vW.xz * vec2(0.1, 0.84) + vec2(time * 0.05, 0.0);
        float w1 = fbm(p + vec2(0.0, 1.3)), w2 = fbm(p * 2.7 + 31.0);
        float wob = (w1 - 0.5) * 2.0 + (w2 - 0.5);
        vec3 refl = vec3(0.0);
        if (uRefl > 0.0) {
          for (int i = 0; i < 6; i++) {
            float t = float(i) / 5.0;
            vec4 mc = vMirrorCoord;
            mc.x += wob * 0.02 * mc.w;
            mc.y += (wob * 0.03 + t * 0.09) * mc.w;
            refl += texture2DProj(tMirror, mc).rgb;
          }
          refl /= 6.0;
          #ifndef TONE_MAPPING
          // The mirror holds linear colour; this shader works in screen colour.
          refl = toDisplay(refl);
          #endif
        }
        vec3 R = reflect(-V, normalize(vec3(wob * 0.05, 1.0, (w2 - 0.5) * 0.3)));
        vec3 skyRefl = mix(atmoColor(R), ${lin(P.skyMid)}, smoothstep(0.0, 0.5, R.y)) * 0.9;
        refl = mix(skyRefl, refl, uRefl);
        float fres = 0.12 + 0.88 * pow(1.0 - max(V.y, 0.0), 3.0);
        vec3 body = vec3(0.008, 0.016, 0.05);
        vec3 col = mix(body, refl, fres);
        vec2 toMoon = normalize(MOON_DIR.xz), toP = normalize(vW.xz - cameraPosition.xz);
        float lane = smoothstep(0.972, 0.9995, dot(toP, toMoon));
        float fl = smoothstep(0.60, 0.64, fbm(vW.xz * vec2(0.32, 3.0) + 5.0 + vec2(time * 0.08, 0.0))) * lane;
        col += ${lin(P.moonGlow)} * fl * 1.5 * smoothstep(450.0, 30.0, dist);
        col += ${lin(P.moonGlow)} * lane * 0.05;
        col = applyAtmo(col, cameraPosition, vW);
        // Like the sky, written without tone mapping or encoding (see atmo.ts).
        gl_FragColor = vec4(rawOut(col), 1.0);
      }`,
  });
}
