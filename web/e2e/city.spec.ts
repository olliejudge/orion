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

test("the private view has a login form that posts the password once", async ({ page }) => {
  let loggedIn = false;
  const posted: unknown[] = [];
  await page.route("**/api/city/session", (r) => r.fulfill({ json: { private: loggedIn, loginEnabled: true, reportEnabled: false } }));
  await page.route("**/api/city/login", (r) => {
    const body = r.request().postDataJSON() as { password: string };
    posted.push(body);
    loggedIn = body.password === "a long enough password";
    return r.fulfill({ status: loggedIn ? 204 : 401, json: loggedIn ? undefined : { error: "wrong password" } });
  });
  await page.route("**/api/city/logout", (r) => {
    loggedIn = false;
    return r.fulfill({ status: 204 });
  });
  await page.goto(cityUrl());
  await page.getByTestId("city-login-open").click();
  const form = page.getByTestId("city-login");
  await form.getByLabel("Owner password").fill("nope");
  await form.getByRole("button", { name: "log in" }).click();
  await expect(form.getByRole("alert")).toHaveText("Wrong password.");
  await form.getByLabel("Owner password").fill("a long enough password");
  await form.getByRole("button", { name: "log in" }).click();
  await expect(page.getByTestId("city-logout")).toBeVisible();
  expect(posted).toEqual([{ password: "nope" }, { password: "a long enough password" }]);
  await page.getByTestId("city-logout").click();
  await expect(page.getByTestId("city-login-open")).toBeVisible();
});
