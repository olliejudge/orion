// A planar reflection: the scene rendered from the camera mirrored in a
// horizontal plane, into a texture the water and wet-street shaders sample
// with their own smear. Objects on layer 1 (the water, the ground, window
// frames) stay out of it.

import { HalfFloatType, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from "three";

export class Mirror {
  readonly rt: WebGLRenderTarget;
  readonly matrix = new Matrix4();
  readonly #cam = new PerspectiveCamera();
  readonly #plane: Plane;
  readonly #y: number;
  /** Resolution relative to the drawing buffer. */
  readonly #scale: number;

  constructor(y: number, scale: number) {
    this.#y = y;
    this.#scale = scale;
    this.rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 0 });
    this.#cam.layers.set(0);
    this.#plane = new Plane(new Vector3(0, 1, 0), -y + 0.02);
  }

  update(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const w = Math.max(1, Math.round(size.x * this.#scale));
    const h = Math.max(1, Math.round(size.y * this.#scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    const v = this.#cam;
    camera.updateMatrixWorld();
    const cp = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const dir = camera.getWorldDirection(new Vector3());
    const up = new Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
    const y = this.#y;
    v.position.set(cp.x, 2 * y - cp.y, cp.z);
    v.up.set(up.x, -up.y, up.z);
    const t = cp.clone().add(dir);
    v.lookAt(t.x, 2 * y - t.y, t.z);
    v.projectionMatrix.copy(camera.projectionMatrix);
    v.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    v.updateMatrixWorld();
    v.matrixWorldInverse.copy(v.matrixWorld).invert();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    const prev = renderer.getRenderTarget();
    const clip = renderer.clippingPlanes;
    renderer.clippingPlanes = [this.#plane];
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, v);
    renderer.setRenderTarget(prev);
    renderer.clippingPlanes = clip;
  }

  dispose(): void {
    this.rt.dispose();
  }
}
