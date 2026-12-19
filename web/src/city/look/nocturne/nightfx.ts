// The night's small motions, natural and restrained (the dark ride's quiet
// between scenes): cloud passing over the moon, with its shadows sliding
// over the roofs; a boat's lantern going down the river; now and then a bat
// across the moon. Each is at most two draw calls; none runs on the low
// tier or under reduced motion (the city then keeps a still night).

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  type DirectionalLight,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  type Object3D,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Camera,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RIVER, riverZ } from "../../plan/layout";
import { rng } from "../../rand";
import { ATMO, lin, MOON_DIR, RAW_OUT } from "./atmo";
import { Glows } from "./sprites";
import { P } from "./style";
import { cloudOver, windAt } from "./wind";

const CLOUD = { value: new Vector2() };
const CLOUD_K = { value: 0 };
const PATCHED = "cloudPatched";

/**
 * Cloud shadows: soft, large patches of the moon's light taken away, drifting
 * with the wind over roofs and streets. A patch of the solids' Lambert
 * shader (direct light only), chained like the snow's.
 */
function patchClouds(m: MeshLambertMaterial): void {
  if (m.userData[PATCHED]) return;
  m.userData[PATCHED] = true;
  const before = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms, r: WebGLRenderer) => {
    before(s, r);
    s.uniforms.cloudOff = CLOUD;
    s.uniforms.cloudK = CLOUD_K;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vCloudXZ;").replace("#include <project_vertex>", "#include <project_vertex>\nvCloudXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vCloudXZ; uniform vec2 cloudOff; uniform float cloudK;
        float cloudH(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float cloudN(vec2 p) { vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
          return mix(mix(cloudH(i), cloudH(i + vec2(1.0, 0.0)), u.x), mix(cloudH(i + vec2(0.0, 1.0)), cloudH(i + vec2(1.0, 1.0)), u.x), u.y); }`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        { vec2 q = vCloudXZ * 0.011 + cloudOff; float n = cloudN(q) * 0.65 + cloudN(q * 2.3 + 7.0) * 0.35;
          reflectedLight.directDiffuse *= 1.0 - cloudK * smoothstep(0.42, 0.68, n); }`,
      );
  };
  m.customProgramCacheKey = () => `${key}|cloud`;
  m.needsUpdate = true;
}

/** A thin cloud drifting across the moon: a card in the sky behind everything else. */
function moonVeil(): Mesh {
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: NormalBlending,
    uniforms: { drift: { value: new Vector2() }, cover: { value: 0.5 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec2 drift; uniform float cover;
      varying vec2 vUv;
      ${ATMO}
      ${RAW_OUT}
      void main() {
        vec2 p = vUv - 0.5;
        float r = length(p);
        float edge = 1.0 - smoothstep(0.28, 0.5, r);
        vec2 q = vec2(p.x * 3.0, p.y * 7.0) + drift;
        float n = fbm(q) * 0.7 + fbm(q * 2.7 + 3.0) * 0.3;
        float cloud = smoothstep(0.55 - 0.2 * cover, 0.7 - 0.12 * cover, n);
        // Lit at the edges nearest the moon, dark in the body.
        float near = 1.0 - smoothstep(0.0, 0.22, r);
        vec3 body = ${lin(P.skyMid)} * 0.9;
        // Moonlight blue: the glow's own colour, written raw, shows as teal.
        vec3 rim = ${lin(P.moonlight)} * 0.7;
        float thin = smoothstep(0.0, 0.35, cloud) * (1.0 - smoothstep(0.35, 0.9, cloud));
        vec3 col = mix(body, rim, near * (0.3 + 0.7 * thin));
        gl_FragColor = vec4(rawOut(col), cloud * edge * 0.88);
      }`,
  });
  const m = new Mesh(new PlaneGeometry(1, 1), mat);
  m.frustumCulled = false;
  m.renderOrder = -9;
  return m;
}

/** A small flock of bats: dark points with flapping wings, drawn in the fragment shader. */
function batPoints(n: number): Points {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("phase", new BufferAttribute(new Float32Array(n).map((_, i) => i * 1.7), 1));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { time: { value: 0 }, pxScale: { value: 500 }, alpha: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float phase; uniform float time; uniform float pxScale;
      varying float vFlap;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = 5.0 * pxScale / max(-mv.z, 1.0);
        vFlap = sin(time * 14.0 + phase);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float alpha; varying float vFlap;
      ${RAW_OUT}
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        p.y = -p.y;
        float ax = abs(p.x);
        // Wings from the body out, raised or lowered with the flap, scalloped below.
        float wy = vFlap * ax * 0.55 - 0.08 * abs(sin(ax * 9.0)) * step(0.15, ax);
        float th = 0.16 * (1.0 - ax * 0.75);
        float wing = step(abs(p.y - wy), th) * step(ax, 0.95);
        float body = step(length(p * vec2(2.6, 1.4)), 0.32);
        float a = max(wing, body) * alpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(rawOut(vec3(0.006, 0.008, 0.02)), a);
      }`,
  });
  const pts = new Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -8;
  return pts;
}

/** A small working boat, a dark hull and a stub of mast, for the lantern to hang on. */
function hullGeometry(): BufferGeometry {
  const hull = new BoxGeometry(3.4, 0.55, 1.2).translate(0, 0.1, 0);
  const cabin = new BoxGeometry(1.1, 0.6, 0.8).translate(-0.6, 0.65, 0);
  const mast = new BoxGeometry(0.08, 2.2, 0.08).translate(0.7, 1.4, 0);
  return mergeGeometries([hull, cabin, mast]) ?? hull;
}

export interface NightFxOpts {
  /** Moving effects at all (off on the low tier and under reduced motion). */
  motion: boolean;
  /** The whole length of the river worth crossing. */
  halfLength: number;
}

export class NightFx {
  readonly root = new Group();
  readonly #motion: boolean;
  readonly #moon: DirectionalLight;
  readonly #moonBase: number;
  readonly #veil: Mesh | null = null;
  readonly #bats: Points | null = null;
  readonly #boat: Mesh | null = null;
  readonly #lantern: Glows | null = null;
  readonly #half: number;
  readonly #r = rng(1890);
  readonly #wind = { x: 1, z: 0 };
  #batAt = 25;
  #batDir = 1;
  #batLift = 0;
  #batN = 1;
  readonly #lamp = new Color();
  readonly #side = new Vector3().crossVectors(MOON_DIR, new Vector3(0, 1, 0)).normalize();
  readonly #dir = new Vector3();

  constructor(solids: Object3D, moon: DirectionalLight, o: NightFxOpts) {
    this.#motion = o.motion;
    this.#moon = moon;
    this.#moonBase = moon.intensity;
    this.#half = o.halfLength;
    if (!o.motion) return;
    const seen = new Set<Material>();
    solids.traverse((obj) => {
      const mat = (obj as { material?: Material | Material[] }).material;
      for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
        if (seen.has(m) || !(m instanceof MeshLambertMaterial) || !m.vertexColors) continue;
        seen.add(m);
        patchClouds(m);
      }
    });
    this.#veil = moonVeil();
    this.#bats = batPoints(3);
    this.#boat = new Mesh(hullGeometry(), new MeshBasicMaterial({ color: P.iron }));
    this.#lantern = new Glows(2, true);
    this.root.add(this.#veil, this.#bats, this.#boat, this.#lantern.points);
  }

  update(t: number, dt: number, camera: Camera, pxScale: number): void {
    // Cloud over the moon: its light dims and comes back, slowly.
    const cover = cloudOver(this.#motion ? t : 0);
    this.#moon.intensity = this.#moonBase * (1 - 0.3 * cover);
    if (!this.#motion) return;
    windAt(t, this.#wind);
    CLOUD.value.x -= this.#wind.x * dt * 0.012;
    CLOUD.value.y -= this.#wind.z * dt * 0.012;
    CLOUD_K.value = 0.25 + 0.3 * cover;

    const cam = camera.position;
    if (this.#veil) {
      const d = 2000;
      this.#veil.position.copy(cam).addScaledVector(MOON_DIR, d);
      this.#veil.quaternion.copy(camera.quaternion);
      this.#veil.scale.setScalar(d * 0.5);
      const u = (this.#veil.material as ShaderMaterial).uniforms;
      if (u.drift) (u.drift.value as Vector2).set(t * 0.006 * this.#wind.x, t * 0.002);
      if (u.cover) u.cover.value = cover;
    }

    // Now and then a bat (or two) crosses the moon, over about nine seconds.
    if (this.#bats) {
      const u = (this.#bats.material as ShaderMaterial).uniforms;
      if (u.time) u.time.value = t;
      if (u.pxScale) u.pxScale.value = pxScale;
      const k = (t - this.#batAt) / 9;
      if (k > 1) {
        this.#batAt = t + 35 + this.#r() * 60;
        this.#batDir = this.#r() < 0.5 ? -1 : 1;
        this.#batLift = (this.#r() - 0.5) * 0.05;
        // Mostly one, sometimes a pair or three.
        this.#batN = 1 + Math.floor(this.#r() * this.#r() * 3);
      }
      const on = k >= 0 && k <= 1;
      if (u.alpha) u.alpha.value = on ? Math.min(1, k * 8, (1 - k) * 8) : 0;
      const pos = this.#bats.geometry.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const s = (k - 0.5) * 0.24 * this.#batDir + i * 0.012 * this.#batDir;
        const p = this.#dir.copy(MOON_DIR).addScaledVector(this.#side, s);
        p.y += this.#batLift + Math.sin(t * 2 + i * 2.1) * 0.003 + i * 0.006;
        p.normalize().multiplyScalar(500).add(cam);
        pos.setXYZ(i, p.x, p.y, p.z);
      }
      pos.needsUpdate = true;
      this.#bats.geometry.setDrawRange(0, this.#batN);
    }

    // A boat's lantern going slowly down the river, its light shaking on the water.
    if (this.#boat && this.#lantern) {
      const span = this.#half * 2 + 120;
      const x = -this.#half - 60 + ((t * 1.4) % span);
      const z = riverZ(x) - RIVER.halfWidth * 0.35;
      const yaw = -Math.atan2(riverZ(x + 1) - riverZ(x - 1), 2);
      this.#boat.position.set(x, RIVER.waterY + 0.05 + Math.sin(t * 1.1) * 0.04, z);
      this.#boat.rotation.set(Math.sin(t * 0.9) * 0.03, yaw, Math.sin(t * 0.7) * 0.025);
      const lamp = this.#lamp.set(P.gaslight).multiplyScalar(2.2);
      this.#lantern.set(0, x + 0.7, RIVER.waterY + 2.3, z, lamp, 2.6, 1);
      this.#lantern.set(1, x + 0.7 + Math.sin(t * 3.1) * 0.15, RIVER.waterY - 0.9, z + 0.6, lamp.multiplyScalar(0.3), 3.2, 1);
      this.#lantern.commit(2);
      this.#lantern.update(t, pxScale);
    }
  }
}
