// Sky, moon, lights and mist. The sky meets the fog colour exactly at the
// horizon, and the moon sits low behind the city (art direction, rules 4).

import {
  AdditiveBlending,
  BufferAttribute,
  MeshBasicMaterial,
  Scene,
  BackSide,
  CanvasTexture,
  Color,
  DirectionalLight,
  DataTexture,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  NormalBlending,
  Object3D,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type Camera,
} from "three";
import { RIVER, riverZ } from "../plan/layout";
import type { CityLayout } from "../plan/streets";
import { range, rng } from "../rand";
import { PALETTE as P } from "./palette";

/** Direction from the city to the moon: low, north and a little west. */
export const MOON_DIR = new Vector3(-0.32, 0.13, -1).normalize();

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize( position );
    vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    gl_Position = p.xyww;
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 top;
  uniform vec3 mid;
  uniform vec3 haze;
  uniform vec3 moonDir;
  uniform float time;
  uniform vec3 fogColor;
  varying vec3 vDir;
  float hash( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 45.164 ) ) ) * 43758.5453 ); }
  void main() {
    vec3 d = normalize( vDir );
    float h = d.y;
    vec3 c = mix( mid, top, smoothstep( 0.05, 0.6, h ) );
    float moon = max( dot( d, moonDir ), 0.0 );
    c += haze * ( smoothstep( 0.18, 0.0, abs( h - 0.03 ) ) * 0.55 * ( 0.6 + 0.4 * moon ) );
    c += haze * pow( moon, 24.0 ) * 0.6 + vec3( 0.6, 0.7, 0.8 ) * pow( moon, 300.0 ) * 0.4;
    vec3 cell = floor( d * 420.0 );
    float s = hash( cell );
    float core = smoothstep( 0.32, 0.0, length( fract( d * 420.0 ) - 0.5 ) );
    float star = step( 0.996, s ) * core * smoothstep( 0.04, 0.3, h ) * ( 0.6 + 0.4 * sin( time * ( 1.0 + s * 3.0 ) + s * 50.0 ) );
    c += vec3( star ) * 0.9 * ( 1.0 - pow( moon, 6.0 ) );
    gl_FragColor = vec4( c, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, smoothstep( 0.07, -0.01, h ) );
  }
`;

function linear(hex: number): Color {
  return new Color(hex);
}

function moonTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "#f6f0d2";
    g.beginPath();
    g.arc(128, 128, 120, 0, 7);
    g.fill();
    g.fillStyle = "rgba(160,170,160,.28)";
    for (const [x, y, r] of [[90, 90, 30], [150, 70, 16], [160, 150, 36], [80, 160, 20], [120, 120, 12], [185, 105, 10]] as const) {
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function softTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  if (g) {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.4, "rgba(255,255,255,.35)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(c);
}

/** A tiling ripple normal map: moonlight on it makes the glitter path. */
export function rippleNormals(size = 128): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const r = rng(11);
  const waves = Array.from({ length: 9 }, () => ({ kx: Math.round(range(r, -6, 6)), kz: Math.round(range(r, 1, 9)), p: r() * 6.28, a: range(r, 0.3, 1) }));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dz = 0;
      for (const w of waves) {
        const ph = ((w.kx * x + w.kz * y) / size) * Math.PI * 2 + w.p;
        dx += Math.cos(ph) * w.kx * w.a;
        dz += Math.cos(ph) * w.kz * w.a;
      }
      const n = new Vector3(-dx * 0.04, -dz * 0.04, 1).normalize();
      const i = (y * size + x) * 4;
      data[i] = (n.x * 0.5 + 0.5) * 255;
      data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

const bankVertex = /* glsl */ `
  uniform float time;
  uniform float span;
  uniform vec3 camRight;
  uniform vec3 camUp;
  varying vec2 vUv;
  varying float vAlpha;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec3 c = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
    float size = length( instanceMatrix[ 0 ].xyz );
    c.x = mod( c.x + time * ( 1.2 + fract( c.z * 0.13 ) ) + span, 2.0 * span ) - span;
    vAlpha = smoothstep( span, span * 0.8, abs( c.x ) );
    vec3 p = c + ( camRight * position.x + camUp * position.y * 0.45 ) * size;
    vec4 mvPosition = viewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const bankFragment = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  varying vec2 vUv;
  varying float vAlpha;
  #include <fog_pars_fragment>
  void main() {
    float d = length( ( vUv - 0.5 ) * vec2( 1.0, 1.6 ) ) * 2.0;
    float a = pow( max( 1.0 - d, 0.0 ), 1.6 ) * opacity * vAlpha;
    gl_FragColor = vec4( color, a );
    #include <fog_fragment>
  }
`;

export interface Atmosphere {
  root: Object3D;
  moonLight: DirectionalLight;
  update(t: number, camera: Camera): void;
}

export function buildAtmosphere(layout: CityLayout, rich: boolean, shadows: boolean): Atmosphere {
  const root = new Object3D();
  const skyMat = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { top: { value: linear(P.skyTop) }, mid: { value: linear(P.skyMid) }, haze: { value: linear(P.haze) }, moonDir: { value: MOON_DIR }, time: { value: 0 } },
    ]),
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: true,
  });
  const sky = new Mesh(new SphereGeometry(1500, 32, 16), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  root.add(sky);

  const moon = new Sprite(new SpriteMaterial({ map: moonTexture(), color: new Color(1.6, 1.55, 1.35), fog: false, depthWrite: false, transparent: true }));
  moon.scale.setScalar(150);
  const halo = new Sprite(new SpriteMaterial({ map: softTexture(), color: new Color(P.haze).multiplyScalar(0.9), blending: AdditiveBlending, fog: false, depthWrite: false, transparent: true }));
  halo.scale.setScalar(620);
  moon.renderOrder = halo.renderOrder = -9;
  root.add(halo, moon);

  const span = layout.plan.halfLength + 120;
  const moonLight = new DirectionalLight(P.moonLight, 2.2);
  moonLight.position.copy(MOON_DIR).multiplyScalar(300).setY(160);
  moonLight.target.position.set(0, 0, 0);
  if (shadows) {
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.set(4096, 4096);
    const cam = moonLight.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = 160;
    cam.bottom = -160;
    cam.near = 10;
    cam.far = 900;
    moonLight.shadow.bias = -0.0005;
    moonLight.shadow.normalBias = 0.4;
  }
  root.add(moonLight, moonLight.target, new HemisphereLight(P.hemiSky, P.hemiGround, 1.1));

  // Fog banks: soft billboards drifting along the river and between plots.
  const r = rng(99);
  const count = 46;
  const bankMat = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { time: { value: 0 }, span: { value: span }, camRight: { value: new Vector3(1, 0, 0) }, camUp: { value: new Vector3(0, 1, 0) }, color: { value: new Color(0x4a6f80) }, opacity: { value: 0.26 } },
    ]),
    vertexShader: bankVertex,
    fragmentShader: bankFragment,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    fog: true,
  });
  const banks = new InstancedMesh(new PlaneGeometry(1, 1), bankMat, count);
  const m = new Matrix4();
  for (let i = 0; i < count; i++) {
    const x = range(r, -span, span);
    const onRiver = i < count * 0.55;
    const z = onRiver ? riverZ(x) + range(r, -RIVER.halfWidth, RIVER.halfWidth) : riverZ(x) + (r() < 0.5 ? -1 : 1) * range(r, 25, 110);
    const size = range(r, 40, 90);
    m.makeScale(size, size, size).setPosition(x, range(r, 1.5, 6), z);
    banks.setMatrixAt(i, m);
  }
  banks.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
  banks.frustumCulled = false;
  banks.renderOrder = 8;
  root.add(banks);

  const camRight = new Vector3();
  const camUp = new Vector3();
  return {
    root,
    moonLight,
    update(t, camera) {
      sky.position.copy(camera.position);
      const u = skyMat.uniforms;
      if (u.time) u.time.value = t;
      const far = 1300;
      moon.position.copy(camera.position).addScaledVector(MOON_DIR, far);
      halo.position.copy(moon.position);
      camRight.setFromMatrixColumn(camera.matrixWorld, 0);
      camUp.setFromMatrixColumn(camera.matrixWorld, 1);
      const bu = bankMat.uniforms;
      if (bu.time) bu.time.value = rich ? t : 0;
      bu.camRight?.value.copy(camRight);
      bu.camUp?.value.copy(camUp);
    },
  };
}

/** A plain gradient sky for image-based light: the water and wet streets reflect it. */
export function environmentScene(): Scene {
  const scene = new Scene();
  const g = new SphereGeometry(100, 32, 16);
  const pos = g.getAttribute("position");
  const col = new Float32Array(pos.count * 3);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 100;
    if (y < 0) c.set(P.fog).multiplyScalar(0.6);
    else c.set(P.haze).lerp(new Color(P.skyMid), Math.min(1, y * 3)).lerp(new Color(P.skyTop), Math.max(0, y * 1.5 - 0.5));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  scene.add(new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));
  const moon = new Mesh(new SphereGeometry(6, 12, 8), new MeshBasicMaterial({ color: new Color(P.moon).multiplyScalar(2) }));
  moon.position.copy(MOON_DIR).multiplyScalar(90);
  scene.add(moon);
  return scene;
}
