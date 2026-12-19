// Renders the city in the art direction's fixed shots (overview, river
// and neighbourhood on the chosen tier, then the overview on the low tier,
// which must hold up with every effect off), plus the Crooked Hour close up,
// an ordinary street at eye level, a bridge from its foot, the works roof,
// a bridge side on, and the set's edges (zoomed right out, a far corner),
// and saves PNGs to
// docs/city/screens/, so progress can be compared with docs/city/frames/.
//
//   pnpm -C web city:shots                 # the still demo city, via Vite
//   pnpm -C web city:shots -- --url URL    # a running orion (e.g. --city-replay synthetic), live feed
//   options: --tier high|mid|low (default high), --out DIR, --width 1600 --height 900,
//            --only 01,04 (just those shots), --snow 1|0 (the snowy theme on or off)
//   pnpm -C web city:shots -- --ride 8     # instead: 8 frames evenly along the attract ride's track (ride-00.png ...)
//
// Headless Chromium renders with SwiftShader here, so each high-tier shot
// takes a few seconds: that is the software path, not the city's frame time.

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") ? "1" : (all[i + 1] ?? "1")]] : acc), []),
);
const out = resolve(args.out ?? resolve(here, "../../docs/city/screens"));
const tier = args.tier ?? "high";
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);
const only = args.only ? new Set(String(args.only).split(",")) : null;
const shots = [
  ["overview", "01-overview.png", tier],
  ["river", "02-river.png", tier],
  ["neighbourhood", "03-neighbourhood.png", tier],
  ["overview", "04-overview-low-tier.png", "low"],
  ["tower", "05-tower.png", tier],
  ["street", "06-street.png", tier],
  ["bridge", "07-bridge.png", tier],
  ["works", "08-works.png", tier],
  ["span", "12-span.png", tier],
  ["high", "09-high.png", tier],
  ["corner", "11-corner.png", tier],
  ["crowd", "13-crowd.png", tier],
].filter(([, file]) => !only || only.has(file.slice(0, 2)));
if (args.ride) {
  const n = Math.max(1, Number(args.ride));
  shots.length = 0;
  for (let i = 0; i < n; i++) shots.push([`ride:${i / n}`, `ride-${String(i).padStart(2, "0")}.png`, tier]);
}

let server = null;
let base = args.url;
if (!base) {
  server = await createServer({ root: resolve(here, ".."), logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
  await server.listen();
  base = server.resolvedUrls?.local[0] ?? "http://127.0.0.1:5173/";
}
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on("console", (m) => m.type() === "error" && console.error("console:", m.text()));
  if (args.url && new URL(base).searchParams.has("t")) {
    // Orion swaps the token for a cookie; shots then load without it.
    await page.goto(base);
    const bare = new URL(base);
    bare.searchParams.delete("t");
    base = bare.toString();
  }
  for (const [shot, file, shotTier] of shots) {
    const url = new URL(base);
    const [shotName, rideAt] = shot.split(":");
    url.searchParams.set("shot", shotName);
    if (rideAt) url.searchParams.set("ride", rideAt);
    url.searchParams.set("tier", shotTier);
    if (args.url) url.searchParams.set("feed", "live");
    if (args.snow) url.searchParams.set("snow", args.snow);
    const started = Date.now();
    await page.goto(url.toString());
    await page.waitForFunction(() => document.documentElement.dataset.cityReady === "1", null, { timeout: 180_000 });
    await page.locator("[data-testid=city-canvas]").screenshot({ path: resolve(out, file) });
    console.log(`${file}: ${shot}, ${shotTier} tier, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} finally {
  await browser.close();
  await server?.close();
}
