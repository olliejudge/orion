// The ground: both banks as wet cobbles, the roads and streets, the river
// between stone quay walls, and arched bridges. The river and the streets
// carry the signature effect, reflections smeared into vertical streaks:
// sampled from planar mirrors on the tiers that have them, from the sky and
// painted streaks on the low tier.

import { BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, Matrix4, Mesh, MeshLambertMaterial, ShaderMaterial, Vector4, type Texture } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { EMBANKMENT_LAMPS, EMBANKMENT_ROAD, RIVER, riverZ, VANISHING_STREET } from "../../plan/layout";
import type { Point } from "../../plan/neighbourhood";
import type { CityLayout } from "../../plan/streets";
import { ATMO, lin, RAW_OUT } from "./atmo";
import { BRIDGE_HALF_WIDTH, bridge } from "./bridges";
import { Kit, mul, RY, T } from "./kit";
import { SKYLINE_GLSL, type Skyline } from "./skyline";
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
  /** Lamp feet along both embankments and on the bridges (those with their deck's height). */
  lamps: (Point & { y?: number; s?: number; yaw?: number })[];
}

export function buildGround(layout: CityLayout, kit: Kit, mirrors: Mirrors, dummy: Texture): GroundLayer {
  const L = layout.plan.halfLength + REACH;
  const nearBridge = (x: number, d: number): boolean => layout.plan.bridges.some((bx) => Math.abs(x - bx) < d);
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
    // Past the rim the mist hides the quay (atmo.ts, rimMist): no parapet there.
    for (let x = -layout.plan.halfLength - 90; x < layout.plan.halfLength + 90; x += 4.5) {
      // The bridges' ramps run over the quay here.
      if (nearBridge(x, 3.2)) continue;
      const z = edge(side)(x) + side * 0.25;
      const slope = (riverZ(x + 1) - riverZ(x - 1)) / 2;
      const m = mul(T(x, 0, z), RY(-Math.atan(slope)));
      kit.box(mul(m, T(0, 0.28, 0)), 4.5, 0.55, 0.35, P.stone, 0);
      kit.box(mul(m, T(2.25, 0.38, 0)), 0.55, 0.75, 0.5, P.trim, 0);
    }
  }
  // Bridges (bridges.ts), and the lamps they carry.
  const bridgeLamps = layout.plan.bridges.flatMap((bx) => bridge(kit, bx));

  // Lamps along both embankments, on the river side of the road.
  const lamps: GroundLayer["lamps"] = [];
  for (const side of [-1, 1])
    for (let x = -layout.plan.halfLength - EMBANKMENT_LAMPS.beyond; x <= layout.plan.halfLength + EMBANKMENT_LAMPS.beyond; x += EMBANKMENT_LAMPS.step) {
      const lx = x + (side > 0 ? EMBANKMENT_LAMPS.southShift : 0) + kit.rr(-0.4, 0.4);
      // None in the vanishing street's mouth: the ride climbs out of the quay
      // square over it, and a lamp head there would pass right by the eye.
      const mouth = side < 0 && Math.abs(lx - VANISHING_STREET.x) < 6.5;
      if (!nearBridge(lx, BRIDGE_HALF_WIDTH + 1.2) && !mouth) lamps.push({ x: lx, z: edge(side)(lx) + side * 1.3 });
    }
  lamps.push(...bridgeLamps);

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

/** Gives the river the skyline its moon path is cut by (skyline.ts). */
export function setSkyline(water: ShaderMaterial, sky: Skyline): void {
  const u = water.uniforms;
  if (u.tSkyline) u.tSkyline.value = sky.rt.texture;
  if (u.uSkylineRect) (u.uSkylineRect.value as Vector4).copy(sky.rect);
}

/**
 * The river: reflection broken into horizontal dashes, sky colour at grazing
 * angles, and the moon's path in flat glitter where the water can see the
 * moon over the skyline (skyline.ts) and the cloud lets it through. Graded
 * so that only the gaslight is warm: the rest stays in the blues.
 */
function riverMaterial(mirrors: Mirrors, dummy: Texture): ShaderMaterial {
  return new ShaderMaterial({
    fog: false,
    uniforms: {
      tMirror: { value: mirrors.river?.texture ?? dummy },
      uMirrorMatrix: { value: mirrors.river?.matrix ?? new Matrix4() },
      uRefl: { value: mirrors.river ? 1 : 0 },
      time: { value: 0 },
      // How much cloud is over the moon (wind.ts, cloudOver).
      uCloud: { value: 0 },
      tSkyline: { value: dummy },
      uSkylineRect: { value: new Vector4() },
    },
    vertexShader: /* glsl */ `
      uniform mat4 uMirrorMatrix; varying vec4 vMirrorCoord; varying vec3 vW;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vMirrorCoord = uMirrorMatrix * wp; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader:
      ATMO +
      RAW_OUT +
      SKYLINE_GLSL +
      /* glsl */ `
      uniform sampler2D tMirror; uniform float uRefl; uniform float time; uniform float uCloud;
      varying vec4 vMirrorCoord; varying vec3 vW;
      // Keeps the reflected light blue: cyan pulled back toward the blues,
      // the warm gaslight left alone.
      vec3 blueGrade(vec3 c) {
        float warm = smoothstep(0.015, 0.1, c.r - c.b);
        vec3 b = c;
        b.g = min(b.g, mix(b.r, b.b, 0.5));
        b.b = max(b.b, b.g * 1.18);
        return mix(b, c, warm);
      }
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
        vec3 col = blueGrade(mix(body, refl, fres));
        // The moon's path: the lane of water toward the moon, in glitter
        // only where the water sees the moon past the roofs (the ripples
        // shift where the shadows' edges fall) and the cloud lets it by.
        vec2 toMoon = normalize(MOON_DIR.xz), toP = normalize(vW.xz - cameraPosition.xz);
        float lane = smoothstep(0.972, 0.9995, dot(toP, toMoon)) * (1.0 - 0.75 * uCloud);
        if (lane > 0.0) {
          lane *= moonSeen(vW + vec3(0.0, 0.0, wob * 0.9));
          float fl = smoothstep(0.60, 0.64, fbm(vW.xz * vec2(0.32, 3.0) + 5.0 + vec2(time * 0.08, 0.0))) * lane;
          col += ${lin(P.moonGlow)} * fl * 1.5 * smoothstep(450.0, 30.0, dist);
          col += ${lin(P.moonGlow)} * lane * 0.05;
        }
        col = blueGrade(applyAtmo(col, cameraPosition, vW));
        #ifndef TONE_MAPPING
        // On the post path keep the glitter under the bloom threshold, as the
        // sky does its moon: bloomed, the inverse tone curve spreads it as a
        // teal haze. It stays a crisp, pale shape.
        col = min(col, vec3(0.82));
        #endif
        // Like the sky, written without tone mapping or encoding (see atmo.ts).
        gl_FragColor = vec4(rawOut(col), 1.0);
      }`,
  });
}
