// Detects WebGL that runs on the CPU (no usable GPU). There, every frame is
// rasterised in software and, because the browser composites in software too,
// read back to the CPU before it can be shown: on a 1440x900 canvas that is
// 70-130 ms of blocked main thread per frame, whatever the map holds. The
// renderers then draw as few frames as they can (see motionPolicy).

/**
 * localStorage key that overrides the probe: "gpu" draws the full motion
 * even on software WebGL, "software" draws as if WebGL were in software.
 */
export const RENDERING_KEY = "orion.rendering";

/** Renderer names (WEBGL_debug_renderer_info) of software rasterisers. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|mesa offscreen/i;

/** Whether a WebGL renderer name is a software rasteriser. */
export function isSoftwareRenderer(name: string): boolean {
  return SOFTWARE.test(name);
}

type Probe = () => WebGLRenderingContext | null;

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function newContext(): WebGLRenderingContext | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  return (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
}

/**
 * Whether WebGL runs in software, from a throwaway context (about 10 ms),
 * unless RENDERING_KEY overrides it. False when unsure, so a real GPU always
 * gets the full motion.
 */
export function detectSoftwareWebGL(storage: Storage | null = defaultStorage(), context: Probe = newContext): boolean {
  try {
    const forced = storage?.getItem(RENDERING_KEY);
    if (forced === "gpu") return false;
    if (forced === "software") return true;
  } catch {
    // Blocked storage: probe.
  }
  try {
    const gl = context();
    if (!gl) return false;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return isSoftwareRenderer(name);
  } catch {
    return false;
  }
}

let cached: boolean | null = null;

/** detectSoftwareWebGL, probed once per page. */
export function softwareWebGL(): boolean {
  cached ??= typeof document === "undefined" ? false : detectSoftwareWebGL();
  return cached;
}
