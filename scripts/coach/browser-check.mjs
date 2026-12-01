import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { buildMeetReport } from "../../src/lib/coach/calculate.ts";

const base = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3001";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Synthetic Coach browser checks require localhost.");
const meets = JSON.parse(readFileSync(new URL("../../src/lib/coach/meets.json", import.meta.url), "utf8"));
const athlete = (id, name, gender = "M") => ({ id, athleteId: id, name, gender, group: "Seniors", age: 16 });
const swim = (athleteId, eventCode, timeMs, gender = "M", officialAssumed = false) => ({ id: `${athleteId}-${eventCode}`, athleteId, eventCode, timeMs, gender, date: "2026-11-14", meetName: "Synthetic verification meet", officialAssumed, sourceUrl: "https://example.com/results" });
const snapshot = {
  athletes: [athlete("qualified", "Qualified Swimmer"), athlete("near", "Near Swimmer"), { ...athlete("missing", "Missing Swimmer"), athleteId: null, gender: null }, athlete("lcm", "Longcourse Swimmer", "F")],
  swims: [swim("qualified", "50_FR_SCY", 24000, "M", true), swim("qualified", "50_BR_SCY", 30000), swim("qualified", "200_IM_SCY", 129000), swim("qualified", "200_BK_SCY", 129000), swim("near", "50_FR_SCY", 25000), swim("lcm", "800_FR_LCM", 615250, "F"), swim("lcm", "50_FL_LCM", 31970, "F")],
  latestSwimDate: "2026-11-14",
};
const fixture = { meets, report: buildMeetReport(meets[0], snapshot, "2026-12-01"), refreshedAt: "2026-12-01T19:00:00Z" };
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
const failedRequests = [];
page.on("pageerror", error => errors.push(error.message));
page.on("requestfailed", request => failedRequests.push({ url: request.url().split("?")[0], failure: request.failure()?.errorText }));
page.setDefaultTimeout(30_000);
page.setDefaultNavigationTimeout(60_000);
await context.route("**/auth/v1/**", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
await context.route("**/api/coach*", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture) }));
const view = label => page.getByRole("navigation", { name: "Qualification views" }).getByRole("button", { name: new RegExp(`^${label}`) });
try {
  await page.goto(base + "/login");
  await page.getByRole("button", { name: /password/i }).click();
  await page.locator("input[type=email]").fill("christiancutter02@gmail.com");
  await page.locator("input[type=password]").fill("Velocity-local-test-2026!");
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/tools");
  await page.goto(base + "/tools/coach");
  await page.getByRole("heading", { name: "Coach", exact: true }).waitFor();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  assert.equal(await page.getByText("Near Swimmer", { exact: true }).count(), 0);
  await page.screenshot({ path: "/private/tmp/coach-desktop.png", fullPage: true });
  await view("Close").click();
  await page.getByText("Near Swimmer", { exact: true }).waitFor();
  await page.getByLabel("Close threshold").selectOption("1");
  await page.getByText("No athletes match these filters.", { exact: true }).waitFor();
  await page.getByLabel("Close threshold").selectOption("3");
  await view("Bonuses").click();
  await page.getByRole("button", { name: /^Qualified Swimmer/ }).click();
  const choose = event => page.getByRole("checkbox", { name: `Plan ${event} for Qualified Swimmer`, exact: true });
  await choose("50 back").check();
  await page.getByRole("alert").filter({ hasText: "Select 1 qualifying event" }).waitFor();
  await choose("50 free").check();
  await choose("50 breast").check();
  await choose("200 IM").check();
  await choose("200 back").check();
  await page.getByRole("alert").filter({ hasText: "4 selected; limit 3" }).waitFor();
  await choose("50 fly").check();
  await choose("100 breast").check();
  await choose("200 breast").check();
  await page.getByRole("alert").filter({ hasText: "4 bonuses selected; limit 3" }).waitFor();
  assert.equal(await choose("400 IM").isDisabled(), true);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await view("Verify").click();
  await page.getByText("Missing Swimmer", { exact: true }).waitFor();
  await view("All athletes").click();
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("Longcourse");
  await page.getByRole("button", { name: /^Longcourse Swimmer/ }).click();
  await page.getByText("800 FR LCM", { exact: true }).waitFor();
  await page.getByRole("cell", { name: /10:15\.25/ }).waitFor();
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("");
  await view("Qualified").click();
  await page.getByLabel("Event", { exact: true }).selectOption("1000-free");
  assert.equal(await page.getByText("Qualified Swimmer", { exact: true }).count(), 0);
  await page.getByText("Longcourse Swimmer", { exact: true }).first().waitFor();
  await page.getByLabel("Event", { exact: true }).selectOption("");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("complementary", { name: "Navigation sidebar" }).waitFor({ state: "hidden" });
  await page.screenshot({ path: "/private/tmp/coach-mobile.png", fullPage: true });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, width: document.documentElement.scrollWidth }));
  assert.ok(overflow.width <= overflow.viewport, JSON.stringify(overflow));
  await context.unroute("**/api/coach*");
  await context.route("**/api/coach*", route => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Coach access required." }) }));
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Coach access is required" }).waitFor();
  assert.equal(await page.getByText("Longcourse Swimmer", { exact: true }).count(), 0);
  if (process.env.COACH_SCREENSHOT_RESPONSE) {
    const captured = readFileSync(process.env.COACH_SCREENSHOT_RESPONSE, "utf8");
    await context.unroute("**/api/coach*");
    await context.route("**/api/coach*", route => route.fulfill({ status: 200, contentType: "application/json", body: captured }));
    await page.reload();
    await page.getByText("Caroline Sullivan", { exact: true }).waitFor();
    await page.screenshot({ path: "/private/tmp/coach-live-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("complementary", { name: "Navigation sidebar" }).waitFor({ state: "visible" });
    await page.screenshot({ path: "/private/tmp/coach-live-desktop.png", fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ status: "passed", screenshots: ["/private/tmp/coach-desktop.png", "/private/tmp/coach-mobile.png"], checks: "qualified/close/bonus/verify views, threshold, source course, search, event filter, bonus and daily planner limits, mobile overflow", errors }));
} catch (error) {
  await page.screenshot({ path: "/private/tmp/coach-browser-failure.png", fullPage: true });
  console.error(JSON.stringify({ url: page.url(), body: (await page.locator("body").innerText()).slice(-2500), errors, failedRequests }));
  throw error;
} finally { await browser.close(); }
