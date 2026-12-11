import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

// A quiet map must cost nothing: the canvas draws only when the data, the
// view or an interaction changes, and a live glow breathes for a few seconds
// after a change, then holds still. So with full motion (no reduced-motion
// preference) and live work on the map, a few quiet seconds draw almost no
// frames and use almost no CPU; a change still animates.
// A small 1x canvas keeps software-rendered frames cheap enough to count.
test.use({ reducedMotion: "no-preference", deviceScaleFactor: 1, viewport: { width: 900, height: 600 } });

const QUIET_MS = 4_000;
/** The breath window (two 2.4 s breaths, ending on a peak) plus springs settling: by then the map is still. */
const SETTLE_MS = 8_000;
/** Frames allowed in a quiet window: a stray age tick or hover redraw, never an animation. */
const MAX_QUIET_FRAMES = 6;
/** Main-thread busy time allowed in a quiet window, as a fraction of it. */
const MAX_QUIET_CPU = 0.05;

function orionUrl(): string {
  const v = process.env.ORION_URL;
  if (!v) throw new Error("ORION_URL is not set: e2e/global-setup.ts did not run");
  return v;
}

/** Counts animation frames the page asks for (Pixi's ticker runs on them). */
async function countFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: number };
    w.__frames = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        w.__frames++;
        cb(t);
      });
  });
}

/** Frames drawn and main-thread busy seconds over the next `ms`. */
async function measure(page: Page, ms: number): Promise<{ frames: number; cpu: number }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busy = async (): Promise<number> => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find((m) => m.name === "TaskDuration")?.value ?? 0;
  };
  const frames = (): Promise<number> => page.evaluate(() => (window as unknown as { __frames: number }).__frames);
  const f0 = await frames();
  const t0 = await busy();
  await page.waitForTimeout(ms);
  const result = { frames: (await frames()) - f0, cpu: ((await busy()) - t0) / (ms / 1000) };
  await cdp.detach();
  return result;
}

test("a quiet map draws no frames and uses almost no CPU, and a change still animates", async ({ page }) => {
  test.setTimeout(90_000);
  await countFrames(page);
  // GPU-less CI renders WebGL in software, where the map would not animate at all (see gpu.ts): ask for the full motion.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("orion.rendering", "gpu");
    } catch {
      // about:blank has no storage
    }
  });
  await page.goto(orionUrl());
  await expect(page.getByTestId("legend").getByTestId("worktree-pill").first()).toBeVisible();
  await page.mouse.move(0, 0); // nothing hovered
  await page.waitForTimeout(SETTLE_MS);

  const quiet = await measure(page, QUIET_MS);
  console.log(`quiet ${QUIET_MS} ms: ${quiet.frames} frames, main thread ${(quiet.cpu * 100).toFixed(1)}% busy`);
  expect(quiet.frames).toBeLessThanOrEqual(MAX_QUIET_FRAMES);
  expect(quiet.cpu).toBeLessThan(MAX_QUIET_CPU);

  // A change on an agent's worktree wakes the map: its glow breathes again.
  const demo = process.env.ORION_DEMO_DIR!;
  const list = execFileSync("git", ["-C", demo, "worktree", "list", "--porcelain"], { encoding: "utf8" });
  const agent = list.split("\n").filter((l) => l.startsWith("worktree "))[1]!.slice("worktree ".length);
  const name = `idle-probe-${Date.now()}.md`;
  writeFileSync(path.join(agent, name), "# probe\n");
  // The patch lands within a second or two, and the glow then breathes for about five.
  const busy = await measure(page, 5_000);
  console.log(`after a change, 5000 ms: ${busy.frames} frames`);
  await expect(page.getByTestId("activity").getByText(name).first()).toBeVisible();
  // Software-rendered WebGL (GPU-less CI) draws only a few frames a second, so this asks for animation, not a frame rate.
  expect(busy.frames, "the change animated").toBeGreaterThan(quiet.frames + 10);

  // And then it goes quiet again.
  await page.waitForTimeout(SETTLE_MS);
  const after = await measure(page, QUIET_MS);
  expect(after.frames).toBeLessThanOrEqual(MAX_QUIET_FRAMES);
});

test("a hidden tab draws nothing", async ({ page }) => {
  test.setTimeout(60_000);
  await countFrames(page);
  await page.goto(orionUrl());
  await expect(page.getByTestId("legend").getByTestId("worktree-pill").first()).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // Wake the map with a change while hidden: it must not draw.
  const demo = process.env.ORION_DEMO_DIR!;
  writeFileSync(path.join(demo, `hidden-probe-${Date.now()}.md`), "# probe\n");
  await page.waitForTimeout(1_500);
  const hidden = await measure(page, 3_000);
  expect(hidden.frames).toBeLessThanOrEqual(3); // at most the relayout queue's own frames
});
