// The skyline seen from the river: a top-down map of how tall the city
// stands over each patch of ground north of the water (where the moon is).
// The river's shader marches from each point of the moon's path toward the
// moon through it, so the path shows only where the moon would really be
// seen reflected, and roofs, spires and towers cut it. The map is drawn once,
// on the GPU, the first time the city renders: the solids seen from straight
// above by an orthographic camera, each pixel holding the height of the
// highest surface over it. One small target, no work per frame, and it
// serves every tier (the low tier has no mirror to read occlusion from).

import { Color, DoubleSide, InstancedMesh, LinearFilter, Mesh, OrthographicCamera, ShaderMaterial, Vector4, WebGLRenderTarget, type Object3D, type Scene, type WebGLRenderer } from "three";
import { RIVER } from "../../plan/layout";
import { MOON_DIR } from "./atmo";

/** Ground covered by one texel, in world units. */
const CELL = 1;
/** The tallest height the map holds, above the water. */
const TOP = 128;
/** How far north of the water the map reaches: past that, nothing stands tall enough to hide a moon this high. */
const NORTH = 440;
/** The camera layer the solids are marked with, for the top-down render only. */
export const SKYLINE_LAYER = 5;

/** The strip the moon's rays from the water cross, in world x, z. */
export function skylineBounds(halfLength: number): { x0: number; x1: number; z0: number; z1: number } {
  // North of the river, a little wider than the set, sheared east as far as the moon leans.
  const lean = (MOON_DIR.x / -MOON_DIR.z) * NORTH;
  return {
    x0: -halfLength - 120 + Math.min(0, lean),
    x1: halfLength + 120 + Math.max(0, lean),
    z0: -RIVER.amplitude - RIVER.halfWidth - NORTH,
    z1: RIVER.amplitude + RIVER.halfWidth,
  };
}

/** Marks what can hide the moon: opaque solids (not the water or ground, windows, lights or cards). */
export function markSolids(root: Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if (!(o instanceof Mesh) || o instanceof InstancedMesh || !o.visible || o.layers.mask !== 1) return;
    const mats: { transparent: boolean; depthWrite: boolean }[] = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.some((m) => m.transparent || !m.depthWrite)) return;
    o.layers.enable(SKYLINE_LAYER);
    n++;
  });
  return n;
}

export class Skyline {
  readonly rt: WebGLRenderTarget;
  /** World x, z to texture uv: uv = (xz - rect.xy) * rect.zw. */
  readonly rect = new Vector4();
  readonly #cam: OrthographicCamera;
  readonly #mat: ShaderMaterial;
  #drawn = false;

  constructor(halfLength: number) {
    const { x0, x1, z0, z1 } = skylineBounds(halfLength);
    const w = Math.ceil((x1 - x0) / CELL);
    const h = Math.ceil((z1 - z0) / CELL);
    this.rt = new WebGLRenderTarget(w, h, { magFilter: LinearFilter, minFilter: LinearFilter, depthBuffer: true, samples: 0 });
    // Straight down, screen up toward -z: u runs with x, v from z1 north to z0.
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    this.#cam = new OrthographicCamera(-(x1 - x0) / 2, (x1 - x0) / 2, (z1 - z0) / 2, -(z1 - z0) / 2, 0, TOP + 20);
    this.#cam.position.set(cx, RIVER.waterY + TOP + 10, cz);
    this.#cam.up.set(0, 0, -1);
    this.#cam.lookAt(cx, RIVER.waterY, cz);
    this.#cam.layers.set(SKYLINE_LAYER);
    this.#cam.updateMatrixWorld();
    this.rect.set(x0, z1, 1 / (x1 - x0), -1 / (z1 - z0));
    this.#mat = new ShaderMaterial({
      side: DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        varying float vY;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vY = wp.y;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        varying float vY;
        void main() { gl_FragColor = vec4(clamp((vY - (${RIVER.waterY.toFixed(2)})) / ${TOP.toFixed(1)}, 0.0, 1.0), 0.0, 0.0, 1.0); }`,
    });
  }

  /** Draws the map, once: call before the first frame that shows the river. */
  draw(renderer: WebGLRenderer, scene: Scene): void {
    if (this.#drawn) return;
    this.#drawn = true;
    const prev = renderer.getRenderTarget();
    const clip = renderer.clippingPlanes;
    const auto = renderer.shadowMap.autoUpdate;
    const clear = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    const override = scene.overrideMaterial;
    const bg = scene.background;
    renderer.clippingPlanes = [];
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x000000, 1);
    scene.overrideMaterial = this.#mat;
    scene.background = null;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, this.#cam);
    renderer.setRenderTarget(prev);
    scene.overrideMaterial = override;
    scene.background = bg;
    renderer.setClearColor(clear, alpha);
    renderer.shadowMap.autoUpdate = auto;
    renderer.clippingPlanes = clip;
  }

  dispose(): void {
    this.rt.dispose();
    this.#mat.dispose();
  }
}

/** GLSL for the river: how much of the moon a point of the water sees (0 hidden .. 1 clear). */
export const SKYLINE_GLSL = /* glsl */ `
uniform sampler2D tSkyline;
uniform vec4 uSkylineRect;
float skylineAt(vec2 xz) {
  vec2 uv = (xz - uSkylineRect.xy) * uSkylineRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  return texture2D(tSkyline, uv).r * ${TOP.toFixed(1)};
}
// The moon's disc is about four degrees across: how much of it p sees, by
// how far (as an angle) the skyline stays under the ray to its centre, on
// three rays across its width. Near steps are short, far ones long, since
// only tall shapes far off can still reach the ray.
float moonRay(vec3 p, vec2 dir, float rise) {
  float clear = 1.0;
  for (int i = 1; i <= 30; i++) {
    float k = float(i) / 30.0;
    float s = 0.6 + ${NORTH.toFixed(1)} * k * k;
    float top = skylineAt(p.xz + dir * s);
    clear = min(clear, ((p.y - (${RIVER.waterY.toFixed(2)})) + s * rise - top) / s);
    if (clear < -0.04) break;
  }
  return smoothstep(-0.03, 0.03, clear);
}
float moonSeen(vec3 p) {
  vec2 dir = normalize(MOON_DIR.xz);
  vec2 side = vec2(-dir.y, dir.x) * 0.024;
  float rise = MOON_DIR.y / length(MOON_DIR.xz);
  return (moonRay(p, dir, rise) * 2.0 + moonRay(p, normalize(dir + side), rise) + moonRay(p, normalize(dir - side), rise)) * 0.25;
}
`;
