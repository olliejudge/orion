// The post-processing chain, loaded only when a tier needs it so the first
// frame does not wait for it: ambient occlusion and depth of field in high,
// bloom on emissives in mid and high, then tone mapping and colour output.

import { HalfFloatType, type Object3D, Vector2, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { TierSettings } from "./tier";

export interface Post {
  render(dt: number, focus: number): void;
  /** CSS pixels; the composer applies the renderer's pixel ratio. */
  setSize(w: number, h: number): void;
  setPixelRatio(r: number): void;
  configure(t: TierSettings): void;
  dispose(): void;
}

export function makePost(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, w: number, h: number): Post {
  const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, w, h);
  // AO sees only solid geometry: not the sky, glows, fog banks or pools.
  const aoAny = ao as unknown as { _overrideVisibility: () => void; _visibilityCache: Object3D[] };
  aoAny._overrideVisibility = () => {
    scene.traverse((o) => {
      const mat = (o as Object3D & { material?: { transparent?: boolean; depthWrite?: boolean } }).material;
      const skip = (o as Object3D & { isPoints?: boolean }).isPoints || o.userData.noAO || (mat && (mat.transparent || mat.depthWrite === false));
      if (skip && o.visible) {
        o.visible = false;
        aoAny._visibilityCache.push(o);
      }
    });
  };
  ao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.4, thickness: 1.5, scale: 1.2 });
  ao.blendIntensity = 0.75;
  composer.addPass(ao);
  const bloom = new UnrealBloomPass(new Vector2(w, h), 0.75, 0.55, 0.82);
  composer.addPass(bloom);
  const dof = new BokehPass(scene, camera, { focus: 150, aperture: 0.00003, maxblur: 0.004 });
  composer.addPass(dof);
  composer.addPass(new OutputPass());
  return {
    render(dt, focus) {
      const u = dof.uniforms as unknown as Record<string, { value: number }>;
      if (u.focus) u.focus.value = focus;
      composer.render(dt);
    },
    setSize(width, height) {
      composer.setSize(width, height);
    },
    setPixelRatio(r) {
      composer.setPixelRatio(r);
    },
    configure(t) {
      ao.enabled = t.ao;
      bloom.enabled = t.bloom;
      dof.enabled = t.dof;
    },
    dispose() {
      composer.dispose();
      target.dispose();
    },
  };
}
