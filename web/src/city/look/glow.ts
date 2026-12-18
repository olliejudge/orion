// Faked light: additive glow sprites (as GPU points), light pools on the
// ground, and short-lived particles for sparks, fireworks and lantern trails.
// Flicker and fade run in the shaders, so thousands of lamps cost one draw
// call and no CPU.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  type Vector3,
} from "three";

const FOG_FADE = /* glsl */ `
  #ifdef USE_FOG
    float fogFade = 1.0 - cityFogFactor() * 0.9;
  #else
    float fogFade = 1.0;
  #endif
`;

const glowVertex = /* glsl */ `
  attribute vec3 color;
  attribute float size;
  attribute float phase;
  attribute float flicker;
  uniform float time;
  uniform float pxScale;
  varying vec3 vColor;
  varying float vAlpha;
  #include <fog_pars_vertex>
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp( size * pxScale / max( -mvPosition.z, 0.1 ), 0.0, 384.0 );
    float n = 0.5 + 0.5 * sin( time * 11.0 + phase * 17.0 ) * sin( time * 3.7 + phase * 5.0 );
    float gutter = step( 0.985, fract( sin( floor( time * 1.7 + phase * 31.0 ) * 12.9898 ) * 43758.5453 ) );
    vAlpha = 1.0 - flicker * ( 0.35 * n + 0.6 * gutter );
    vColor = color;
    #include <fog_vertex>
  }
`;

const glowFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  #include <fog_pars_fragment>
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float a = pow( max( 1.0 - d, 0.0 ), 2.4 ) * 0.9 + smoothstep( 0.16, 0.0, d ) * 1.6;
    ${FOG_FADE}
    gl_FragColor = vec4( vColor * a * vAlpha * fogFade, 1.0 );
  }
`;

function glowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { time: { value: 0 }, pxScale: { value: 500 } }]),
    vertexShader: glowVertex,
    fragmentShader: glowFragment,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    fog: true,
  });
}

export interface GlowSpec {
  at: Vector3 | { x: number; y: number; z: number };
  color: Color;
  /** World size of the halo. */
  size: number;
  /** 0 = steady, 1 = gas-lamp flicker. */
  flicker?: number;
}

/** A fixed or updatable set of glow sprites. */
export class Glows {
  readonly points: Points;
  readonly material: ShaderMaterial;
  #pos: BufferAttribute;
  #col: BufferAttribute;
  #size: BufferAttribute;
  count = 0;

  constructor(capacity: number, dynamic = false) {
    const g = new BufferGeometry();
    this.#pos = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#col = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#size = new BufferAttribute(new Float32Array(capacity), 1);
    const phase = new Float32Array(capacity).map(() => Math.random());
    const flicker = new BufferAttribute(new Float32Array(capacity), 1);
    if (dynamic) for (const a of [this.#pos, this.#col, this.#size]) a.setUsage(DynamicDrawUsage);
    g.setAttribute("position", this.#pos);
    g.setAttribute("color", this.#col);
    g.setAttribute("size", this.#size);
    g.setAttribute("phase", new BufferAttribute(phase, 1));
    g.setAttribute("flicker", flicker);
    g.setDrawRange(0, 0);
    this.material = glowMaterial();
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  add(s: GlowSpec): number {
    const i = this.count++;
    this.set(i, s.at, s.color, s.size);
    (this.points.geometry.getAttribute("flicker") as BufferAttribute).setX(i, s.flicker ?? 0);
    this.points.geometry.setDrawRange(0, this.count);
    return i;
  }

  set(i: number, at: { x: number; y: number; z: number }, color: Color, size: number): void {
    this.#pos.setXYZ(i, at.x, at.y, at.z);
    this.#col.setXYZ(i, color.r, color.g, color.b);
    this.#size.setX(i, size);
  }

  /** Marks the buffers for upload after a batch of `set` calls; `count` limits what is drawn. */
  commit(count = this.count): void {
    this.count = count;
    this.points.geometry.setDrawRange(0, count);
    this.#pos.needsUpdate = true;
    this.#col.needsUpdate = true;
    this.#size.needsUpdate = true;
    (this.points.geometry.getAttribute("flicker") as BufferAttribute).needsUpdate = true;
  }

  update(time: number, pxScale: number): void {
    const u = this.material.uniforms;
    if (u.time) u.time.value = time;
    if (u.pxScale) u.pxScale.value = pxScale;
  }
}

const poolVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vColor = vec3( 1.0 );
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #endif
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const poolFragment = /* glsl */ `
  uniform float strength;
  varying vec2 vUv;
  varying vec3 vColor;
  #include <fog_pars_fragment>
  void main() {
    float d = length( vUv - 0.5 ) * 2.0;
    float a = pow( max( 1.0 - d, 0.0 ), 1.8 ) * strength;
    ${FOG_FADE}
    gl_FragColor = vec4( vColor * a * fogFade, 1.0 );
  }
`;

/** Light pools on the ground under lamps and lanterns. */
export class Pools {
  readonly mesh: InstancedMesh;
  #m = new Matrix4();

  constructor(capacity: number, strength = 0.45) {
    const g = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new ShaderMaterial({
      uniforms: UniformsUtils.merge([UniformsLib.fog, { strength: { value: strength } }]),
      vertexShader: poolVertex,
      fragmentShader: poolFragment,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: true,
    });
    this.mesh = new InstancedMesh(g, mat, capacity);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  set(i: number, x: number, y: number, z: number, radius: number, color: Color): void {
    this.#m.makeScale(radius * 2, 1, radius * 2).setPosition(x, y, z);
    this.mesh.setMatrixAt(i, this.#m);
    this.mesh.setColorAt(i, color);
  }

  commit(count: number): void {
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Acceleration on y (negative: falls). */
  gravity: number;
  /** Velocity kept per second (1 = none lost). */
  drag: number;
  color: Color;
  size: number;
  age: number;
  life: number;
  /** Hover: after this age the particle bobs in place instead of moving. */
  hoverAt?: number;
}

/** Short-lived lights moved on the CPU: sparks, firework stars, paper lanterns, trails. */
export class Particles {
  readonly glows: Glows;
  readonly live: Particle[] = [];
  #capacity: number;
  #tmp = new Color();

  constructor(capacity = 512) {
    this.#capacity = capacity;
    this.glows = new Glows(capacity, true);
  }

  emit(p: Partial<Particle> & { x: number; y: number; z: number; color: Color; life: number }): void {
    if (this.live.length >= this.#capacity) this.live.shift();
    this.live.push({ vx: 0, vy: 0, vz: 0, gravity: 0, drag: 1, size: 1.2, age: 0, ...p });
  }

  update(dt: number, time: number): void {
    let n = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i] as Particle;
      p.age += dt;
      if (p.age >= p.life) {
        this.live.splice(i, 1);
        continue;
      }
      if (p.hoverAt !== undefined && p.age > p.hoverAt) {
        p.y += Math.sin(time * 1.3 + p.x) * 0.004;
      } else {
        const k = Math.pow(p.drag, dt);
        p.vx *= k;
        p.vy = p.vy * k + p.gravity * dt;
        p.vz *= k;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
    }
    for (const p of this.live) {
      const t = p.age / p.life;
      const fade = Math.min(1, p.age * 8) * (1 - t * t);
      this.glows.set(n++, p, this.#tmp.copy(p.color).multiplyScalar(fade), p.size);
    }
    this.glows.commit(n);
  }
}
