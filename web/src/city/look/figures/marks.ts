// The one floating mark: a small, quiet amber lozenge over a figure waiting
// on the owner. Every other state shows in the figure and its lantern. Points
// with a one-glyph sprite, held to a small size on screen however far the
// camera is.

import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, DynamicDrawUsage, NormalBlending, Points, RGBAFormat, ShaderMaterial, type Texture } from "three";

function sprite(): Texture {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const g = c?.getContext("2d") ?? null;
  if (!c || !g) {
    const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
    t.needsUpdate = true;
    return t;
  }
  c.width = 32;
  c.height = 32;
  // A soft halo, then a small lozenge: a spark of lamplight, not a symbol.
  const halo = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  halo.addColorStop(0, "rgba(255,255,255,0.35)");
  halo.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, 32, 32);
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.moveTo(16, 7);
  g.lineTo(21, 16);
  g.lineTo(16, 25);
  g.lineTo(11, 16);
  g.closePath();
  g.fill();
  return new CanvasTexture(c);
}

const VERTEX = /* glsl */ `
  attribute vec3 color;
  attribute float size;
  uniform float pxScale;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * pxScale / -mv.z, 7.0, 18.0);
    vC = color;
  }`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  varying vec3 vC;
  void main() {
    vec2 uv = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
    float a = texture2D(map, uv).a;
    if (a < 0.05) discard;
    gl_FragColor = vec4(vC * a, a);
  }`;

export class Marks {
  readonly points: Points;
  readonly material: ShaderMaterial;
  readonly #pos: BufferAttribute;
  readonly #col: BufferAttribute;
  readonly #size: BufferAttribute;

  constructor(capacity: number) {
    const g = new BufferGeometry();
    this.#pos = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#col = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#size = new BufferAttribute(new Float32Array(capacity), 1);
    for (const a of [this.#pos, this.#col, this.#size]) a.setUsage(DynamicDrawUsage);
    g.setAttribute("position", this.#pos);
    g.setAttribute("color", this.#col);
    g.setAttribute("size", this.#size);
    g.setDrawRange(0, 0);
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { map: { value: sprite() }, pxScale: { value: 500 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  set(i: number, x: number, y: number, z: number, c: Color, size: number): void {
    this.#pos.setXYZ(i, x, y, z);
    this.#col.setXYZ(i, c.r, c.g, c.b);
    this.#size.setX(i, size);
  }

  commit(n: number, pxScale: number): void {
    this.points.geometry.setDrawRange(0, n);
    for (const a of [this.#pos, this.#col, this.#size]) a.needsUpdate = true;
    const u = this.material.uniforms.pxScale;
    if (u) u.value = pxScale;
  }
}
