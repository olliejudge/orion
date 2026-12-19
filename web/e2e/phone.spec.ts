import { expect, test } from "@playwright/test";
import { startOrion, type Orion } from "./orion";

// Someone on the tailnet opens the city on a phone with no token: Orion's
// own token gates the star map and its data, not the public city. The page
// must open, draw from the public feed, and never ask for a gated route
// (no 401 or 403 anywhere in the network log).

let orion: Orion;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  orion = await startOrion({ args: ["--city", "--city-replay", "synthetic"] });
});

test.afterAll(async () => {
  await orion?.stop();
});

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

test("a phone with no token opens the public city", async ({ page, context }) => {
  expect(await context.cookies()).toEqual([]);
  const refused: string[] = [];
  const asked: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  page.on("response", (r) => {
    if (r.status() === 401 || r.status() === 403) refused.push(`${r.status()} ${r.url()}`);
  });
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(orion.base);
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page.getByTestId("city-canvas")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("orion:city-first-frame").length), { timeout: 30_000 })
    .toBe(1);
  // The live public feed, not the built-in demo city.
  await expect(page.getByTestId("city-counts")).toBeVisible();
  await expect(page.getByTestId("city-demo")).toHaveCount(0);
  expect(asked).toContain("/api/city/session");
  expect(asked).toContain("/api/city/public/stream");
  // The star map needs the token, so it is not offered; the tier is the phone's.
  await expect(page.getByTestId("stars-link")).toHaveCount(0);
  await expect(page.locator(".tier")).toHaveText("low");

  // A tap on the city is a tap, not an error; then a quiet moment for late requests.
  await page.getByTestId("city").tap({ position: { x: 195, y: 500 } });
  await page.waitForTimeout(1_000);

  expect(asked.filter((p) => p === "/ws" || p.startsWith("/stars") || p.startsWith("/api/city/private/"))).toEqual([]);
  expect(refused).toEqual([]);
  expect(errors).toEqual([]);
});

test("the public city's neighbourhood menu lists every project and goes to one", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(orion.base);
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("orion:city-first-frame").length), { timeout: 30_000 })
    .toBe(1);
  await page.getByTestId("city-hoods-open").tap();
  const rows = page.getByTestId("city-hood");
  // The synthetic replay's six projects, alphabetical; a short list needs no filter.
  await expect(rows.locator(".name")).toHaveText(["foghorn", "gaslight", "inkwell", "lantern-works", "omnibus", "tidewater"]);
  await expect(page.getByTestId("city-hoods-filter")).toHaveCount(0);
  await expect(page.getByTestId("city-hood-count")).toHaveCount(6);
  await rows.filter({ hasText: "inkwell" }).tap();
  const city = page.getByTestId("city");
  await expect(city).toHaveAttribute("data-flight", "arrived");
  expect(new URL(page.url()).hash).toBe("#n=inkwell");
});
