// The post-processing chain for the mid and high tiers, loaded after the
// first frame so it never delays it: bloom on what shines, then tone mapping,
// a print-like grade (indigo shadows, barely warm highlights, lifted blacks), a
// vignette and grain, and SMAA on high. The low tier gets its vignette and
// grain from CSS instead (ui/CityApp.svelte).

import { HalfFloatType, Vector2, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { TierSettings } from "./tier";

export interface Post {
  render(dt: number): void;
  /** CSS pixels; the composer applies the renderer's pixel ratio. */
  setSize(w: number, h: number): void;
  setPixelRatio(r: number): void;
  configure(t: TierSettings): void;
  dispose(): void;
}

const GradeShader = {
  name: "OrionGrade",
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, grain: { value: 0.05 }, vignette: { value: 0.38 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float time; uniform float grain; uniform float vignette;
    varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.12);
      // Round 3: indigo shadows, deepened mids, highlights only a touch
      // warm (and only the brightest), lifted blacks. The sky stays blue.
      c = mix(c, c * vec3(0.9, 0.94, 1.1), 1.0 - smoothstep(0.0, 0.4, l));
      c = mix(c, c * vec3(1.04, 1.0, 0.95), smoothstep(0.7, 1.0, l));
      c = c * 0.97 + vec3(0.006, 0.008, 0.018);
      vec2 d = vUv - 0.5;
      c *= 1.0 - vignette * smoothstep(0.28, 0.85, length(d * vec2(1.25, 1.0)) * 1.3);
      float n = h(vUv * 1000.0 + fract(time) * 100.0) - 0.5;
      c += n * grain * (0.4 + l);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export function makePost(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, w: number, h: number): Post {
  const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 0 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  // Emissives only, and restrained: lamps and lanterns bloom, the fogged
  // city must not wash out (art direction: the mist was too strong).
  const bloom = new UnrealBloomPass(new Vector2(w, h), 0.55, 0.42, 0.92);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  const smaa = new SMAAPass();
  composer.addPass(smaa);
  let t = 0;
  return {
    render(dt) {
      t += dt;
      const u = grade.uniforms as Record<string, { value: number }>;
      if (u.time) u.time.value = t;
      composer.render(dt);
    },
    setSize(width, height) {
      composer.setSize(width, height);
    },
    setPixelRatio(r) {
      composer.setPixelRatio(r);
    },
    configure(s) {
      bloom.enabled = s.bloom;
      grade.enabled = s.grade;
      smaa.enabled = s.smaa;
    },
    dispose() {
      composer.dispose();
      target.dispose();
    },
  };
}
