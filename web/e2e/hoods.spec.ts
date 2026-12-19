import { expect, test, type Page } from "@playwright/test";

// The neighbourhood menu on the demo city (Orion here serves no city feed):
// open it, filter, pick one, and the camera flies there and the URL names it.
// The demo city has 17 neighbourhoods, so the filter box shows.

function cityUrl(hash = ""): string {
  const v = process.env.ORION_URL;
  if (!v) throw new Error("ORION_URL is not set: e2e/global-setup.ts did not run");
  const u = new URL(v);
  u.pathname = "/";
  u.hash = hash;
  return u.toString();
}

async function firstFrame(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("orion:city-first-frame").length), { timeout: 30_000 })
    .toBe(1);
}

/** The camera has arrived over a neighbourhood when the view says so and its centre is near the middle of the screen. */
async function expectArrived(page: Page, id: string): Promise<void> {
  const city = page.getByTestId("city");
  await expect(city).toHaveAttribute("data-flight-hood", id);
  await expect(city).toHaveAttribute("data-flight", "arrived", { timeout: 40_000 });
  const at = await city.getAttribute("data-flight-at");
  const [x, y] = (at ?? "").split(",").map(Number);
  const vp = page.viewportSize();
  if (!vp || x === undefined || y === undefined) throw new Error(`no arrival point: ${at}`);
  expect(Math.abs(x / vp.width - 0.5)).toBeLessThan(0.35);
  expect(Math.abs(y / vp.height - 0.5)).toBeLessThan(0.35);
}

// Software WebGL (GPU-less CI) draws slowly and every action waits on a
// frame: a 1× desktop window, and room for the slower runners.
test.describe.configure({ timeout: 90_000 });

test.describe("on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

  test("opens with N, filters, picks with the keys, goes there and names it in the URL", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(cityUrl());
    await firstFrame(page);
    const historyLength = await page.evaluate(() => history.length);

    await page.getByTestId("city").focus();
    await page.keyboard.press("n");
    const menu = page.getByTestId("city-hoods");
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("city-hood")).toHaveCount(17);
    // Alphabetical, every row with a live count.
    const names = await page.getByTestId("city-hood").locator(".name").allTextContents();
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    await expect(page.getByTestId("city-hood-count")).toHaveCount(17);
    await expect(page.getByTestId("city-hoods-filter")).toBeFocused();

    await page.keyboard.type("tide");
    await expect(page.getByTestId("city-hood")).toHaveCount(1);
    await expect(page.getByTestId("city-hood").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    // Reduced motion (this suite's default): the camera cuts straight there.
    await expectArrived(page, "p-tidewater");
    expect(new URL(page.url()).hash).toBe("#n=tidewater");
    // A pick replaces the URL: no new history entry.
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    await expect(page.getByTestId("city")).toBeFocused();

    // Slash opens it too, Escape closes it; the help panel lists the key.
    await page.keyboard.press("/");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.getByTestId("city-keys-open").click();
    await expect(page.getByTestId("city-help")).toContainText("go to a neighbourhood");
    expect(errors).toEqual([]);
  });

  test("a link that names a neighbourhood opens the city there", async ({ page }) => {
    await page.goto(cityUrl("#n=orrery"));
    await firstFrame(page);
    await expectArrived(page, "p-orrery");
  });

  test.describe("with motion", () => {
    test.use({ reducedMotion: "no-preference" });

    test("flies there, and any input stops a flight where it is", async ({ page }) => {
      await page.goto(cityUrl());
      await firstFrame(page);
      const city = page.getByTestId("city");
      await page.getByTestId("city-hoods-open").click();
      await page.getByTestId("city-hood").filter({ hasText: "wireline-api" }).click();
      await expect(city).toHaveAttribute("data-flight", "flying");
      await expectArrived(page, "p-wireline-api");
      expect(new URL(page.url()).hash).toBe("#n=wireline-api");

      await page.getByTestId("city-hoods-open").click();
      await page.getByTestId("city-hood").filter({ hasText: "beacon-watch" }).click();
      await expect(city).toHaveAttribute("data-flight", "flying");
      await page.mouse.wheel(0, 40);
      await expect(city).toHaveAttribute("data-flight", "stopped");
    });
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test("opens from its control, filters, picks with a tap and flies there", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(cityUrl());
    await firstFrame(page);
    const open = page.getByTestId("city-hoods-open");
    const box = await open.boundingBox();
    // A finger-sized control.
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(36);
    await open.tap();
    const menu = page.getByTestId("city-hoods");
    await expect(menu).toBeVisible();
    // The sheet fits the screen, and its rows are finger-sized.
    const sheet = await menu.boundingBox();
    expect(sheet && sheet.x >= 0 && sheet.x + sheet.width <= 390 && sheet.y >= 0 && sheet.y + sheet.height <= 844).toBe(true);
    const row = await page.getByTestId("city-hood").first().boundingBox();
    expect(row?.height ?? 0).toBeGreaterThanOrEqual(44);
    // No keyboard springs up over the list until the filter is tapped.
    await expect(page.getByTestId("city-hoods-filter")).not.toBeFocused();

    await page.getByTestId("city-hoods-filter").tap();
    await page.keyboard.type("works");
    await expect(page.getByTestId("city-hood")).toHaveCount(1);
    await page.getByTestId("city-hood").first().tap();
    await expect(menu).toHaveCount(0);
    await expectArrived(page, "p-gasworks-infra");
    expect(new URL(page.url()).hash).toBe("#n=gasworks-infra");

    // Closed, the menu leaves the city to the fingers: a tap on the city reaches it.
    await open.tap();
    await expect(menu).toBeVisible();
    await page.getByTestId("city").tap({ position: { x: 195, y: 150 } });
    await expect(menu).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
