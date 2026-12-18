// Builds the static city demo (pnpm -C web city:demo; see scripts/city-demo.mjs)
// into web/dist/city-demo: index.html plus assets on relative paths, so the
// folder works from any URL or static file host. A separate build from
// vite.config.ts, so the demo entry never reaches Orion's own bundle.
import { resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const web = import.meta.dirname;

export default defineConfig({
  root: resolve(web, "city-demo"),
  base: "./",
  publicDir: resolve(web, "public"),
  plugins: [svelte({ configFile: resolve(web, "svelte.config.js") })],
  build: {
    outDir: resolve(web, "dist/city-demo"),
    emptyOutDir: true,
    target: "es2022",
    manifest: true,
    chunkSizeWarningLimit: 1500,
  },
});
