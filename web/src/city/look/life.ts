// Ambient motion: chimney smoke (stateless, on the GPU), boats drifting on
// the river with a lamp each, and a skein of birds crossing the moon.

import { BufferAttribute, BufferGeometry, Color, Group, Mesh, NormalBlending, Object3D, Points, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, MeshBasicMaterial, DoubleSide } from "three";
import { RIVER, riverZ } from "../plan/layout";
import { range, rng } from "../rand";
import type { Glows } from "./glow";
import { Kit } from "./kit";
import type { Materials } from "./materials";
import { MOON_DIR } from "./sky";
import { PALETTE as P } from "./palette";

const smokeVertex = /* glsl */ `
  attribute float seed;
  attribute float strength;
  uniform float time;
  uniform vec2 wind;
  uniform float pxScale;
  varying float vAlpha;
  #include <fog_pars_vertex>
  void main() {
    float age = fract( time * ( 0.05 + seed * 0.03 ) + seed * 7.0 );
    vec3 p = position + vec3( wind.x * age * 10.0 * strength, age * 8.0 * strength, wind.y * age * 10.0 * strength );
    p.x += sin( time * 0.6 + seed * 30.0 ) * age * 0.8;
    vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp( mix( 1.0, 5.0, age ) * strength * pxScale / max( -mvPosition.z, 0.1 ), 0.0, 256.0 );
    vAlpha = sin( age * 3.14159 ) * 0.22;
    #include <fog_vertex>
  }
`;
const smokeFragment = /* glsl */ `
  uniform vec3 color;
  varying float vAlpha;
  #include <fog_pars_fragment>
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    gl_FragColor = vec4( color, pow( max( 1.0 - d, 0.0 ), 1.5 ) * vAlpha );
    #include <fog_fragment>
  }
`;

export interface Life {
  root: Object3D;
  smoke: ShaderMaterial;
  update(t: number, dt: number, pxScale: number): void;
}

export function buildLife(stacks: { at: Vector3; strength: number }[], halfLength: number, m: Materials, lamps: Glows, rich: boolean): Life {
  const root = new Object3D();
  const per = rich ? 6 : 3;
  const n = stacks.length * per;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  const strength = new Float32Array(n);
  const r = rng(5);
  stacks.forEach((s, i) => {
    for (let j = 0; j < per; j++) {
      const k = i * per + j;
      pos.set([s.at.x, s.at.y, s.at.z], k * 3);
      seed[k] = r();
      strength[k] = s.strength;
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("seed", new BufferAttribute(seed, 1));
  g.setAttribute("strength", new BufferAttribute(strength, 1));
  const smoke = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { time: { value: 0 }, wind: { value: [0.8, 0.35] }, pxScale: { value: 500 }, color: { value: new Color(P.smoke) } }]),
    vertexShader: smokeVertex,
    fragmentShader: smokeFragment,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    fog: true,
  });
  const smokePts = new Points(g, smoke);
  smokePts.frustumCulled = false;
  smokePts.renderOrder = 6;
  root.add(smokePts);

  // Boats: a hull, a cabin and a lamp; some drift down, some row up.
  const boats: { obj: Group; x: number; lane: number; speed: number; lamp: number }[] = [];
  const br = rng(17);
  const boatCount = rich ? 9 : 5;
  for (let i = 0; i < boatCount; i++) {
    const k = new Kit();
    const len = range(br, 3.5, 7.5);
    k.box(len, 0.8, 1.6, P.wood, { y: -0.4 }).cone(0.8, 1.4, P.wood, { x: len / 2 + 0.6, y: 0, rz: -Math.PI / 2 }, 4);
    if (len > 5) k.box(len * 0.4, 1.1, 1.3, 0x2a2a34, { x: -len * 0.15, y: 0.4 });
    const obj = k.build({ solid: m.solid, lit: m.lit }, false);
    const speed = range(br, 0.8, 2.2) * (br() < 0.65 ? 1 : -1);
    if (speed < 0) obj.rotation.y = Math.PI;
    const lamp = lamps.add({ at: new Vector3(), color: new Color(P.gas).multiplyScalar(1.4), size: 2.4, flicker: 0.6 });
    boats.push({ obj, x: range(br, -halfLength, halfLength), lane: range(br, -RIVER.halfWidth * 0.6, RIVER.halfWidth * 0.6), speed, lamp });
    root.add(obj);
  }

  // Birds: a V of small wings crossing in front of the moon now and then.
  const birds = new Group();
  const wingMat = new MeshBasicMaterial({ color: 0x05070d, side: DoubleSide, fog: false });
  const wingGeo = new BufferGeometry();
  wingGeo.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, -1.4, 0.3, 0.4, -0.2, 0, -0.5, 0, 0, 0, 1.4, 0.3, 0.4, 0.2, 0, -0.5]), 3));
  for (let i = 0; i < 9; i++) {
    const b = new Mesh(wingGeo, wingMat);
    const side = i % 2 ? 1 : -1;
    const rank = Math.ceil(i / 2);
    b.position.set(side * rank * 3.2, -rank * 1.1, rank * 2.4);
    birds.add(b);
  }
  birds.scale.setScalar(4);
  root.add(birds);
  const lampPos = new Vector3();
  const lampColor = new Color(P.gas).multiplyScalar(1.4);
  const cycle = 70;

  return {
    root,
    smoke,
    update(t, dt, pxScale) {
      const u = smoke.uniforms;
      if (u.time) u.time.value = t;
      if (u.pxScale) u.pxScale.value = pxScale;
      for (const b of boats) {
        b.x += b.speed * dt;
        if (b.x > halfLength + 60) b.x = -halfLength - 60;
        if (b.x < -halfLength - 60) b.x = halfLength + 60;
        const z = riverZ(b.x) + b.lane;
        b.obj.position.set(b.x, RIVER.waterY + 0.2 + Math.sin(t * 1.1 + b.lane) * 0.06, z);
        b.obj.rotation.z = Math.sin(t * 0.9 + b.x) * 0.03;
        lamps.set(b.lamp, lampPos.set(b.x - Math.sign(b.speed) * 1.5, RIVER.waterY + 1.9, z), lampColor, 2.4);
      }
      lamps.commit();
      // Birds: cross the moon's direction once per cycle, high and far.
      const phase = (t % cycle) / cycle;
      birds.visible = phase < 0.45;
      const across = (phase / 0.45) * 2 - 1;
      const c = new Vector3().copy(MOON_DIR).multiplyScalar(420);
      birds.position.set(c.x + across * 380, 60 + Math.sin(phase * 9) * 4, c.z + 40);
      birds.rotation.y = -Math.PI / 2;
      birds.children.forEach((b, i) => (b.scale.y = 0.4 + 0.6 * Math.abs(Math.sin(t * 6 + i))));
    },
  };
}
