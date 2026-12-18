// Renders the figure gallery (web/figures.html) to PNGs in docs/city/figures/:
// every state for a lead and a worker, every costume option, the activity
// verbs, a street crowd, and the costumes in snow. Each sheet has a close view
// and, below it, the same lineup at the size figures have in the overview.
//
//   pnpm -C web figures:shots                 # all sheets
//   options: --out DIR, --width 1600 --height 900, --t SECONDS, --only states,crowd
//
// Headless Chromium renders with SwiftShader here, so each sheet takes a few seconds.

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") ? "1" : (all[i + 1] ?? "1")]] : acc), []),
);
const out = resolve(args.out ?? resolve(here, "../../docs/city/figures"));
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);
const t = args.t ?? "2.2";
const only = args.only ? new Set(String(args.only).split(",")) : null;
const sheets = [
  ["states", "01-states.png", ""],
  ["activities", "02-activities.png", ""],
  ["costumes", "03-costumes.png", ""],
  ["costumes", "04-costumes-snow.png", "&snow"],
  ["crowd", "05-crowd.png", ""],
].filter(([sheet]) => !only || only.has(sheet));

const server = await createServer({ root: resolve(here, ".."), logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
const base = server.resolvedUrls?.local[0] ?? "http://127.0.0.1:5173/";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on("console", (m) => m.type() === "error" && console.error("console:", m.text()));
  for (const [sheet, file, extra] of sheets) {
    const started = Date.now();
    await page.goto(`${base}figures.html?sheet=${sheet}&still&t=${t}${extra}`);
    await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 120_000 });
    await page.screenshot({ path: resolve(out, file) });
    console.log(`${file}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} finally {
  await browser.close();
  await server.close();
}
