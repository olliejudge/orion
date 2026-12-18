import { expect, test } from "@playwright/test";

// The city is the main view. Orion here serves no city feed, so the page
// shows the labelled demo city. Under software WebGL it runs the low tier.

function cityUrl(): string {
  const v = process.env.ORION_URL;
  if (!v) throw new Error("ORION_URL is not set: e2e/global-setup.ts did not run");
  const u = new URL(v);
  u.pathname = "/";
  return u.toString();
}

test("the city is the main view and draws its first frame", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(cityUrl());
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page.getByTestId("city-canvas")).toBeVisible();
  await expect(page.getByTestId("city-demo")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName("orion:city-first-frame").length), { timeout: 20_000 })
    .toBe(1);
  expect(errors).toEqual([]);
});

test("the star map stays one quiet link away", async ({ page }) => {
  await page.goto(cityUrl());
  await page.getByTestId("stars-link").click();
  await expect(page).toHaveURL(/\/stars$/);
  await expect(page.getByTestId("legend")).toBeVisible();
});
