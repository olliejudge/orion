import { expect, test } from "@playwright/test";
import { startBigOrion, type Orion } from "./orion";

// A project at the scale orion has to stay light at: ~10k files over 17
// repos, with 100 worktrees. The page must open fast on a slow machine, so
// the CPU is throttled 4× (about a low-end laptop) and the bounds are the
// load targets: the first map drawn within 2.5 s of navigation, from a first
// message well under 100 KB. The full state, by contrast, is over 1 MB.
const REPOS = 17;
const FILES = 10_000;
const WORKTREES = 100;
const CPU_SLOWDOWN = 4;
const FIRST_MAP_MS = 2_500;
const FIRST_MESSAGE_BYTES = 100_000;
/** How long the first load may take to settle, from the first map, on software WebGL. */
const SETTLE_MS = 5_000;
/**
 * Frames the first load may draw on software WebGL, where each one blocks
 * the main thread for 70 ms or more: the first map, the folders it opens,
 * and a little slack. Full motion would draw a second or more of springs
 * and about 5 s of breathing glows at up to 30 fps.
 */
const MAX_LOAD_FRAMES = 12;

let orion: Orion;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  orion = await startBigOrion({ repos: REPOS, files: FILES, worktrees: WORKTREES });
});

test.afterAll(async () => {
  await orion?.stop();
});

test(`a ${FILES}-file, ${WORKTREES}-worktree project opens fast on a ${CPU_SLOWDOWN}x slower CPU`, async ({ page }) => {
  test.setTimeout(120_000);
  // Warm the server once (its first snapshot of a cold project builds caches), as a page reload would find it.
  await page.goto(orion.url);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName("orion:first-map").length), { timeout: 60_000 }).toBe(1);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  const sizes: number[] = [];
  page.on("websocket", (ws) => ws.on("framereceived", (f) => sizes.push(typeof f.payload === "string" ? f.payload.length : f.payload.byteLength)));
  await page.goto("about:blank");
  await page.goto(orion.url);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName("orion:first-map").length), { timeout: 60_000 }).toBe(1);
  const firstMap = await page.evaluate(() => performance.getEntriesByName("orion:first-map")[0]!.startTime);
  console.log(`first map after ${Math.round(firstMap)} ms at ${CPU_SLOWDOWN}x CPU slowdown; first message ${sizes[0]} bytes`);

  expect(sizes[0]).toBeLessThan(FIRST_MESSAGE_BYTES);
  expect(firstMap).toBeLessThan(FIRST_MAP_MS);
  // The key still knows every worktree: each linked one has changes (folded
  // into collapsed folders or not) and is listed as active; the mains are idle.
  await expect(page.getByTestId("legend").getByTestId("worktree-pill")).toHaveCount(WORKTREES - REPOS, { timeout: 30_000 });
  await expect(page.getByTestId("legend")).toContainText(`+${REPOS} idle`);
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
});

test.describe("on software WebGL (no GPU)", () => {
  // Full motion, as most people have it: software WebGL must hold it back by itself.
  test.use({ reducedMotion: "no-preference" });

  test(`the first load draws a few frames, then the map is still, on a ${CPU_SLOWDOWN}x slower CPU`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      try {
        // CI may have a GPU: draw as software WebGL does (see gpu.ts).
        window.localStorage.setItem("orion.rendering", "software");
      } catch {
        // about:blank has no storage
      }
      const w = window as unknown as { __frames: number; __blocked: number };
      w.__frames = 0;
      w.__blocked = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          w.__frames++;
          cb(t);
        });
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) w.__blocked += Math.max(0, e.duration - 50);
      }).observe({ type: "longtask", buffered: true });
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
    await page.goto(orion.url);
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName("orion:first-map").length), { timeout: 60_000 }).toBe(1);
    await page.waitForTimeout(SETTLE_MS);
    const { frames, blocked } = await page.evaluate(() => {
      const w = window as unknown as { __frames: number; __blocked: number };
      return { frames: w.__frames, blocked: Math.round(w.__blocked) };
    });
    console.log(`software WebGL first load: ${frames} frames, ${blocked} ms of blocking long tasks`);
    expect(frames).toBeLessThanOrEqual(MAX_LOAD_FRAMES);
    // Still: a quiet second draws nothing.
    await page.waitForTimeout(1_000);
    expect(await page.evaluate(() => (window as unknown as { __frames: number }).__frames)).toBe(frames);
  });
});

test("opening a collapsed folder brings in its files", async ({ page }) => {
  test.setTimeout(120_000);
  const opened: number[] = [];
  page.on("websocket", (ws) => ws.on("framesent", (f) => opened.push(String(f.payload).includes('"type":"open"') ? 1 : 0)));
  // A deep link into a folder the first view has collapsed: the map opens
  // its way down and lands on it.
  const deep = "service-03/pkg3/mod3/part3";
  await page.goto(`${orion.url}#/${deep}`);
  await expect(page.getByTestId("map").locator("canvas")).toBeVisible();
  // Give it time to land: a hash short of the goal would mean it gave up on the way.
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName("orion:first-map").length), { timeout: 60_000 }).toBe(1);
  await page.waitForTimeout(2_000);
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#/${deep}`);
  expect(opened).toContain(1);
});
