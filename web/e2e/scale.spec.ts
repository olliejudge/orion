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
