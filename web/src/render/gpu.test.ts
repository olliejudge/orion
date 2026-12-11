import { describe, expect, it } from "vitest";
import { RENDERING_KEY, detectSoftwareWebGL, isSoftwareRenderer } from "./gpu";

describe("isSoftwareRenderer", () => {
  it("spots software rasterisers", () => {
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "Google SwiftShader",
      "llvmpipe (LLVM 15.0.7, 256 bits)",
      "ANGLE (Mesa, llvmpipe (LLVM 17.0.6, 256 bits), OpenGL 4.5)",
      "softpipe",
      "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ]) {
      expect(isSoftwareRenderer(name), name).toBe(true);
    }
  });

  it("leaves real GPUs alone", () => {
    for (const name of [
      "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
      "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "Mesa Intel(R) Xe Graphics (TGL GT2)",
      "NVIDIA GeForce RTX 3060/PCIe/SSE2",
      "WebKit WebGL",
    ]) {
      expect(isSoftwareRenderer(name), name).toBe(false);
    }
  });
});

describe("detectSoftwareWebGL", () => {
  const DEBUG_INFO = { UNMASKED_RENDERER_WEBGL: 0x9246 };
  function context(renderer: string, debugInfo = true): { gl: WebGLRenderingContext; lost: () => boolean } {
    let lost = false;
    const gl = {
      RENDERER: 0x1f01,
      getExtension: (name: string) =>
        name === "WEBGL_debug_renderer_info" ? (debugInfo ? DEBUG_INFO : null) : name === "WEBGL_lose_context" ? { loseContext: () => (lost = true) } : null,
      getParameter: (p: number) => (p === DEBUG_INFO.UNMASKED_RENDERER_WEBGL && debugInfo ? renderer : p === 0x1f01 ? renderer : "?"),
    } as unknown as WebGLRenderingContext;
    return { gl, lost: () => lost };
  }
  const store = (v: string | null): Storage => ({ getItem: () => v }) as unknown as Storage;

  it("reads the probe context's renderer, then releases the context", () => {
    const sw = context("Google SwiftShader");
    expect(detectSoftwareWebGL(null, () => sw.gl)).toBe(true);
    expect(sw.lost()).toBe(true);
    expect(detectSoftwareWebGL(null, () => context("Apple M2").gl)).toBe(false);
    expect(detectSoftwareWebGL(null, () => context("llvmpipe", false).gl)).toBe(true);
  });

  it("is false when unsure: no WebGL, or the probe throws", () => {
    expect(detectSoftwareWebGL(null, () => null)).toBe(false);
    expect(
      detectSoftwareWebGL(null, () => {
        throw new Error("no");
      }),
    ).toBe(false);
  });

  it(`can be overridden with ${RENDERING_KEY}`, () => {
    const sw = (): WebGLRenderingContext => context("SwiftShader").gl;
    const gpu = (): WebGLRenderingContext => context("Apple M2").gl;
    expect(detectSoftwareWebGL(store("gpu"), sw)).toBe(false);
    expect(detectSoftwareWebGL(store("software"), gpu)).toBe(true);
    expect(detectSoftwareWebGL(store("other"), sw)).toBe(true);
  });
});
