// Dev only: screenshot a Vite page that sets data-ready="1" when drawn.
//   node scripts/dev-shot.mjs "/dev/lineup.html?sil" out.png [width height]
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const [path, out, w = "1600", h = "900"] = process.argv.slice(2);
const server = await createServer({ root: resolve(here, ".."), logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on("console", (m) => m.type() === "error" && console.error("console:", m.text()));
  await page.goto(new URL(path, server.resolvedUrls.local[0]).toString());
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 120_000 });
  await page.screenshot({ path: resolve(out) });
} finally {
  await browser.close();
  await server.close();
}
