import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3006";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname)) {
  throw new Error("Calendar browser checks run against a local server only.");
}
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(20000);
page.setDefaultNavigationTimeout(60000);
const errors = [];
const requests = [];
const responses = new Map();
await page.clock.install();
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => {
  if (new URL(request.url()).pathname === "/api/calendar") requests.push(request.url());
});
page.on("response", response => {
  const url = new URL(response.url());
  if (url.pathname === "/api/calendar") responses.set(url.searchParams.get("month"), response);
});
const main = page.locator("main");
const monthFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
function shiftMonth(month, direction) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + direction, 1)).toISOString().slice(0, 7);
}
async function preloaded(month) {
  const response = responses.get(month) ?? await page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/calendar" && url.searchParams.get("month") === month;
  });
  assert.equal(response.status(), 200, `prefetch ${month} succeeds`);
  await response.finished();
}
function monthRequests(month) {
  return requests.filter(url => new URL(url).searchParams.get("month") === month).length;
}
const escapeHtml = text => text.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[character]);
async function loaded() {
  await main.locator('[aria-busy="true"]').waitFor({ state: "detached" });
  await main.getByRole("heading", { level: 3 }).first().waitFor();
  const alert = main.getByRole("alert");
  assert.equal(await alert.count(), 0, await alert.count() ? await alert.innerText() : "saved calendar loads");
}
async function navigate(name, month) {
  await main.getByRole("button", { name, exact: true }).click();
  const heading = monthFormatter.format(new Date(`${month}-01T12:00:00Z`));
  await main.getByRole("heading", { name: heading, exact: true }).waitFor();
  await loaded();
  assert.equal(await main.getByRole("heading", { level: 3 }).first().textContent(), heading);
}

try {
  const start = performance.now();
  const response = await page.goto(base + "/schedule", { waitUntil: "domcontentloaded" });
  assert.equal(response.status(), 200);
  await loaded();
  console.log(`Initial server-rendered calendar: ${Math.round(performance.now() - start)} ms`);
  const html = await response.text();
  const initialDay = await main.locator('time[aria-current="date"]').first().getAttribute("datetime");
  const initialMonth = initialDay.slice(0, 7);
  const previousMonth = shiftMonth(initialMonth, -1);
  const nextMonth = shiftMonth(initialMonth, 1);
  await Promise.all([preloaded(previousMonth), preloaded(nextMonth)]);
  const event = await main.locator("button[aria-label]").evaluateAll(buttons => {
    const button = buttons.find(button => button.offsetWidth && button.getAttribute("aria-label").includes(", ") && !button.hasAttribute("aria-controls"));
    return button && { label: button.getAttribute("aria-label"), title: button.textContent };
  });
  assert.ok(event, "the current live month contains an event for interaction checks");
  assert.ok(html.includes(`aria-label="${escapeHtml(event.label)}"`), "event markup arrives in the server response");
  await main.getByRole("searchbox", { name: "Search", exact: true }).fill("no-matching-calendar-event-7f592");
  await main.getByRole("heading", { name: "No events match your search.", exact: true }).waitFor();
  assert.equal(monthRequests(initialMonth), 0, "hydration and filtering reuse server-rendered events");
  assert.equal(monthRequests(previousMonth), 1, "previous month is preloaded once");
  assert.equal(monthRequests(nextMonth), 1, "next month is preloaded once");
  await main.getByRole("button", { name: "Clear search", exact: true }).first().click();
  await main.getByRole("button", { name: event.label, exact: true }).first().click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.getByRole("dialog").getByRole("heading", { level: 2 }).textContent(), event.title);
  await page.getByRole("button", { name: "Close event details", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await main.getByRole("button", { name: "Agenda", exact: true }).click();
  assert.ok(await main.locator("time").count() > 0);
  await main.getByRole("button", { name: "Month", exact: true }).click();
  await navigate("Next month", nextMonth);
  await navigate("Today", initialMonth);
  await navigate("Previous month", previousMonth);
  await navigate("Next month", initialMonth);
  assert.equal(monthRequests(initialMonth), 0, "returning to the initial month uses the client cache");
  assert.equal(monthRequests(previousMonth), 1, "navigation reuses the previous-month preload");
  assert.equal(monthRequests(nextMonth), 1, "navigation reuses the next-month preload");
  await Promise.all([preloaded(shiftMonth(initialMonth, -2)), preloaded(shiftMonth(initialMonth, 2))]);

  // Fail the displayed month's periodic refresh, not a neighboring preload.
  // A failed refresh must leave the successfully loaded schedule visible.
  const currentApi = `${base}/api/calendar?month=${initialMonth}`;
  await page.route(currentApi, route => route.fulfill({
    status: 502, contentType: "application/json", body: JSON.stringify({ error: "Synthetic calendar outage" }),
  }), { times: 1 });
  const failedRefresh = page.waitForResponse(response => response.url() === currentApi && response.status() === 502);
  await page.clock.fastForward(5 * 60 * 1000 + 1000);
  await failedRefresh;
  await main.getByRole("status").filter({ hasText: "Updates are temporarily delayed" }).waitFor();
  assert.ok(await main.getByRole("button", { name: event.label, exact: true }).first().isVisible(), "saved events survive refresh failure");
  assert.equal(await main.getByRole("alert").count(), 0, "refresh failure does not replace the saved month with an error page");
  assert.ok(await main.getByRole("link", { name: "Check Google Calendar ↗", exact: true }).isVisible());
  const recovered = page.waitForResponse(response => response.url() === currentApi && response.status() === 200);
  await main.getByRole("button", { name: "Check again", exact: true }).click();
  const recoveryResponse = await recovered;
  const recoveryData = await recoveryResponse.json();
  assert.ok(typeof recoveryData.syncedAt === "string", "the API exposes the successful sync time");
  await loaded();
  // A deliberately old saved snapshot may still show its freshness notice.
  if (!recoveryData.stale) await main.getByRole("status").waitFor({ state: "detached" });
  assert.ok(await main.getByRole("button", { name: event.label, exact: true }).first().isVisible());

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    if (width < 800) {
      await main.getByRole("button", { name: "Today", exact: true }).click();
      await main.getByRole("heading", { level: 2 }).waitFor();
      assert.ok(await main.locator('[aria-current="date"][aria-pressed="true"]').isVisible());
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `no overflow at ${width}px`);
    await page.screenshot({ path: `/tmp/velocity-calendar-${width}.png`, fullPage: true });
  }

  for (const path of ["/schedule", "/api/calendar?month=" + initialMonth]) {
    const start = performance.now();
    const warm = await fetch(base + path);
    await warm.text();
    assert.equal(warm.status, 200);
    console.log(`Warm ${path}: ${Math.round(performance.now() - start)} ms`);
  }
  assert.equal((await fetch(base + "/api/calendar?month=invalid")).status, 400);
  assert.deepEqual(errors, [], "no browser runtime or hydration errors");
  console.log("Calendar browser checks passed: server HTML, adjacent preloads, cached navigation, saved events during refresh failure, recovery, and desktop/mobile controls.");
} catch (error) {
  await page.screenshot({ path: "/private/tmp/velocity-calendar-failure.png", fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
