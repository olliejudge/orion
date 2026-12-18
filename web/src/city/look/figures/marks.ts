// Status marks over figures' heads, all in one draw: an amber "?" for a
// figure waiting on the owner, a red "!" for a stuck one, and three quiet
// ghost-light dots for a wait on anything else. Points with a three-glyph
// atlas, held to a readable size on screen however far the camera is.

import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, DynamicDrawUsage, NormalBlending, Points, RGBAFormat, ShaderMaterial, type Texture } from "three";

export const GLYPH = { owner: 0, stuck: 1, waiting: 2 } as const;

function atlas(): Texture {
  const c = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const g = c?.getContext("2d") ?? null;
  if (!c || !g) {
    const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
    t.needsUpdate = true;
    return t;
  }
  c.width = 192;
  c.height = 64;
  g.fillStyle = "#ffffff";
  g.font = "bold 50px Georgia, serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("?", 32, 36);
  g.fillText("!", 96, 36);
  for (let i = -1; i <= 1; i++) {
    g.beginPath();
    g.arc(160 + i * 13, 40, 4.5, 0, Math.PI * 2);
    g.fill();
  }
  return new CanvasTexture(c);
}

const VERTEX = /* glsl */ `
  attribute vec3 color;
  attribute vec2 glyph;
  uniform float pxScale;
  varying vec3 vC;
  varying float vG;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(glyph.y * pxScale / -mv.z, 11.0, 44.0);
    vC = color;
    vG = glyph.x;
  }`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  varying vec3 vC;
  varying float vG;
  void main() {
    vec2 uv = vec2((gl_PointCoord.x + vG) / 3.0, 1.0 - gl_PointCoord.y);
    float a = texture2D(map, uv).a;
    if (a < 0.05) discard;
    gl_FragColor = vec4(vC * a, a);
  }`;

export class Marks {
  readonly points: Points;
  readonly material: ShaderMaterial;
  readonly #pos: BufferAttribute;
  readonly #col: BufferAttribute;
  readonly #glyph: BufferAttribute;

  constructor(capacity: number) {
    const g = new BufferGeometry();
    this.#pos = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#col = new BufferAttribute(new Float32Array(capacity * 3), 3);
    this.#glyph = new BufferAttribute(new Float32Array(capacity * 2), 2);
    for (const a of [this.#pos, this.#col, this.#glyph]) a.setUsage(DynamicDrawUsage);
    g.setAttribute("position", this.#pos);
    g.setAttribute("color", this.#col);
    g.setAttribute("glyph", this.#glyph);
    g.setDrawRange(0, 0);
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { map: { value: atlas() }, pxScale: { value: 500 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  set(i: number, x: number, y: number, z: number, glyph: number, c: Color, size: number): void {
    this.#pos.setXYZ(i, x, y, z);
    this.#col.setXYZ(i, c.r, c.g, c.b);
    this.#glyph.setXY(i, glyph, size);
  }

  commit(n: number, pxScale: number): void {
    this.points.geometry.setDrawRange(0, n);
    for (const a of [this.#pos, this.#col, this.#glyph]) a.needsUpdate = true;
    const u = this.material.uniforms.pxScale;
    if (u) u.value = pxScale;
  }
}
