// Builds the static city demo and checks it against Orion's load budgets:
//   pnpm -C web city:demo
// Writes web/dist/city-demo (index.html plus assets, relative paths, no
// calls to Orion) and prints its gzipped size: what the first frame needs
// (the page, its entry chunk and that chunk's static imports and CSS) and
// the whole folder. Fails when either is over budget. Also writes
// version.json (git sha, build time) and bakes the same sha into the bundle,
// so a page left open reloads when the folder is swapped to a newer build.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const FIRST_FRAME_BUDGET = 600 * 1024;
const TOTAL_BUDGET = 3 * 1024 * 1024;

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(web, "dist/city-demo");
let sha = "unknown";
try {
  sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: web, encoding: "utf8" }).trim() || sha;
} catch {
  // Not a git checkout: the page still works, it just never sees a new build.
}
await build({ configFile: resolve(web, "vite.demo.config.ts"), logLevel: "warn", define: { __CITY_DEMO_SHA__: JSON.stringify(sha) } });
writeFileSync(join(out, "version.json"), `${JSON.stringify({ sha, built: new Date().toISOString() })}\n`);

const manifestPath = join(out, ".vite/manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
rmSync(join(out, ".vite"), { recursive: true, force: true });

const gz = (file) => gzipSync(readFileSync(join(out, file)), { level: 9 }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

// The first frame: the page, then the entry's static import graph.
const first = new Set(["index.html"]);
const visit = (key) => {
  const chunk = manifest[key];
  if (!chunk || first.has(chunk.file)) return;
  first.add(chunk.file);
  for (const css of chunk.css ?? []) first.add(css);
  for (const k of chunk.imports ?? []) visit(k);
};
for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry) visit(key);

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(relative(out, p));
  }
};
walk(out);
let total = 0;
let firstFrame = 0;
for (const f of files.sort()) {
  const size = gz(f);
  total += size;
  if (first.has(f)) firstFrame += size;
  console.log(`  ${f.padEnd(44)} ${kb(size).padStart(10)}${first.has(f) ? "  (first frame)" : ""}`);
}
console.log(`\nCity demo: ${out}`);
console.log(`  first frame ${kb(firstFrame)} gzipped (budget ${kb(FIRST_FRAME_BUDGET)})`);
console.log(`  whole folder ${kb(total)} gzipped (budget ${kb(TOTAL_BUDGET)})`);
if (firstFrame > FIRST_FRAME_BUDGET || total > TOTAL_BUDGET) {
  console.error("over budget");
  process.exit(1);
}
