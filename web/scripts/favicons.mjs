// Renders the PNG icons from public/favicon.svg with headless Chromium:
//   node scripts/favicons.mjs
// favicon-32.png keeps the drawing's rounded corners; apple-touch-icon.png
// is full-bleed on the night colour, since iOS rounds the corners itself
// and fills any transparency with black.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const pub = resolve(dirname(fileURLToPath(import.meta.url)), "../public");
const svg = readFileSync(resolve(pub, "favicon.svg"), "utf8");
const icons = [
  { file: "favicon-32.png", size: 32, bleed: false },
  { file: "apple-touch-icon.png", size: 180, bleed: true },
];
const browser = await chromium.launch();
try {
  for (const { file, size, bleed } of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const body = bleed ? svg.replace(/(<rect width="64" height="64") rx="\d+"/, "$1") : svg;
    await page.setContent(
      `<style>html,body{margin:0;background:${bleed ? "#060b22" : "transparent"}}svg{display:block;width:${size}px;height:${size}px}</style>${body}`,
    );
    await page.screenshot({ path: resolve(pub, file), omitBackground: !bleed });
    await page.close();
    console.log(`wrote public/${file}`);
  }
} finally {
  await browser.close();
}
