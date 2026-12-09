import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { buildMeetReport } from "../../src/lib/coach/calculate.ts";

const base = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3001";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Synthetic Coach browser checks require localhost.");
const meets = JSON.parse(readFileSync(new URL("../../src/lib/coach/meets.json", import.meta.url), "utf8"));
const meet = meets.find(item => item.id === "wa-open-2027");
assert.ok(meet);
const athlete = (id, name, gender = "M", group = "Seniors") => ({ id, athleteId: id, name, gender, group, age: 16 });
const swim = (athleteId, eventCode, timeMs, gender = "M", officialAssumed = false) => ({ id: `${athleteId}-${eventCode}`, athleteId, eventCode, timeMs, gender, date: "2026-11-14", meetName: "Synthetic verification meet", officialAssumed, sourceUrl: "https://example.com/results" });
const snapshot = {
  athletes: [athlete("qualified", "Qualified Swimmer", "M", "Juniors"), athlete("near", "Near Swimmer"), { ...athlete("missing", "Missing Swimmer"), athleteId: null, gender: null }, athlete("lcm", "Longcourse Swimmer", "F")],
  swims: [swim("qualified", "50_FR_SCY", 24000, "M", true), swim("qualified", "50_BR_SCY", 30000), swim("qualified", "200_IM_SCY", 129000), swim("qualified", "200_BK_SCY", 129000), swim("qualified", "100_FR_SCY", 56000), swim("near", "50_FR_SCY", 25000), swim("near", "100_FR_SCY", 56000), swim("lcm", "800_FR_LCM", 615250, "F"), swim("lcm", "50_FL_LCM", 31970, "F")],
  latestSwimDate: "2026-11-14",
};
let refreshedAt = "2026-12-01T19:00:00Z";
const requests = [];
let failNextGeneration = false;
let holdNextGeneration = false;
let releaseGeneration;
const fixtureFor = requestedMeet => ({ meets, selectedMeetId: requestedMeet.id, report: requestedMeet.state === "scheduled" ? null : buildMeetReport(requestedMeet, snapshot, "2026-12-01"), refreshedAt });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
// Test clipboard writes without changing the user's system clipboard.
await context.addInitScript(() => {
  window.coachClipboard = { text: "", writes: 0, reject: false };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    writeText: async text => {
      if (window.coachClipboard.reject) throw new DOMException("Clipboard denied", "NotAllowedError");
      window.coachClipboard.text = text;
      window.coachClipboard.writes++;
    },
  } });
});
const page = await context.newPage();
const errors = [];
const failedRequests = [];
page.on("pageerror", error => errors.push(error.message));
page.on("requestfailed", request => failedRequests.push({ url: request.url().split("?")[0], failure: request.failure()?.errorText }));
page.setDefaultTimeout(30_000);
page.setDefaultNavigationTimeout(60_000);
await context.route("**/auth/v1/**", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
await context.route("**/api/coach*", async route => {
  const id = new URL(route.request().url()).searchParams.get("meet");
  const requestedMeet = meets.find(item => item.id === id) ?? meet;
  requests.push(requestedMeet.id);
  if (failNextGeneration) {
    failNextGeneration = false;
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Temporary test failure." }) });
  }
  if (holdNextGeneration) {
    holdNextGeneration = false;
    await new Promise(resolve => { releaseGeneration = resolve; });
  }
  try { await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixtureFor(requestedMeet)) }); }
  catch (error) { if (!/closed|cancel|abort/i.test(String(error))) throw error; }
});
const meetTab = label => page.getByRole("navigation", { name: "Meets", exact: true }).getByRole("button", { name: label, exact: true });
const generate = () => page.getByRole("button", { name: "Generate Report", exact: true });
const view = label => page.getByRole("navigation", { name: "Qualification views" }).getByRole("button", { name: new RegExp(`^${label}`) });
const athleteButton = name => page.getByRole("button", { name: new RegExp(`^${name}`) });
const athleteNames = () => page.locator('button[aria-expanded]').evaluateAll(buttons => buttons.map(button => button.querySelector("strong")?.textContent).filter(Boolean));
const assertLeftOf = async (left, right) => {
  const a = await left.boundingBox();
  const b = await right.boundingBox();
  assert.ok(a && b && a.x + a.width <= b.x + 1, `Expected copy icon left of its label: ${JSON.stringify({ a, b })}`);
};
const assertIcon = async button => {
  assert.equal((await button.innerText()).trim(), "", "Copy control should display only an icon.");
  assert.equal(await button.locator("svg").count(), 1);
  assert.equal(await button.locator("button").count(), 0, "Copy control must not nest another button.");
};
const settleCopyFeedback = () => page.waitForFunction(() =>
  !document.querySelector('button[aria-label^="Copy "] svg.lucide-check') &&
  document.querySelector('button[aria-label="Copy full-team report"]')?.textContent === "Copy full-team report");
const copy = async label => {
  const before = await page.evaluate(() => window.coachClipboard.writes);
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForFunction(previous => window.coachClipboard.writes > previous, before);
  return page.evaluate(() => window.coachClipboard.text);
};
try {
  await page.goto(base + "/login");
  await page.getByRole("button", { name: /password/i }).click();
  await page.locator("input[type=email]").fill("christiancutter02@gmail.com");
  await page.locator("input[type=password]").fill("Velocity-local-test-2026!");
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/tools");
  await page.goto(base + "/tools/coach");
  await page.getByRole("heading", { name: "Coach", exact: true }).waitFor();
  for (const item of meets) await meetTab(item.shortName).waitFor();
  await generate().waitFor();
  assert.equal(await page.getByRole("button", { name: /^Copy / }).count(), 0);
  assert.equal(await page.getByText("Qualified Swimmer", { exact: true }).count(), 0);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(250);
  assert.deepEqual(requests, [], "Tabs, focus and visibility must not generate an initial report.");
  await page.screenshot({ path: "/private/tmp/coach-generate-initial.png", fullPage: true, animations: "disabled" });

  const champs = meets.find(item => item.id === "ies-sc-champs-2027");
  const juniors = meets.find(item => item.rules?.qualificationMode === "maximum");
  assert.ok(champs && champs.state === "reviewed" && juniors);
  await meetTab(champs.shortName).click();
  await page.getByRole("heading", { name: champs.name, exact: true }).waitFor();
  await generate().waitFor();
  assert.equal(await page.getByRole("button", { name: "Refresh", exact: true }).count(), 0);
  await meetTab(juniors.shortName).click();
  await generate().waitFor();
  assert.deepEqual(requests, [], "Switching to ungenerated tabs must not query results.");

  // An initial failure keeps the explicit Generate action available for retry.
  failNextGeneration = true;
  await generate().click();
  await page.getByRole("alert").waitFor();
  await generate().waitFor();
  assert.equal(await generate().isEnabled(), true);
  assert.deepEqual(requests, [juniors.id]);
  await generate().click();
  await view("Eligible").waitFor();
  assert.deepEqual(requests, [juniors.id, juniors.id]);
  await page.getByRole("button", { name: "Refresh", exact: true }).waitFor();

  // A canceled generation must not place its report into another meet's tab.
  await meetTab(meet.shortName).click();
  await generate().waitFor();
  holdNextGeneration = true;
  const generationStarted = page.waitForRequest(request => request.url().includes("/api/coach") && request.url().includes(meet.id));
  await generate().click();
  await generationStarted;
  await meetTab(champs.shortName).click();
  await page.getByRole("heading", { name: champs.name, exact: true }).waitFor();
  assert.equal(typeof releaseGeneration, "function");
  releaseGeneration();
  await page.waitForTimeout(100);
  await generate().waitFor();
  assert.equal(await page.getByRole("button", { name: /^Copy / }).count(), 0);

  await meetTab(meet.shortName).click();
  await generate().waitFor();
  await generate().click();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  assert.equal(await generate().count(), 0);
  await meetTab(juniors.shortName).click();
  await view("Eligible").waitFor();
  assert.equal(await generate().count(), 0, "Previously generated meets should retain their report for this page session.");
  await meetTab(meet.shortName).click();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  assert.equal(await generate().count(), 0);
  assert.equal(await page.getByText("Near Swimmer", { exact: true }).count(), 0);
  assert.deepEqual(await athleteNames(), ["Qualified Swimmer", "Longcourse Swimmer"]);
  assert.equal(await page.getByRole("button", { name: "Copy event", exact: true }).count(), 0);
  const fullTeam = await copy("Copy full-team report");
  for (const name of ["Qualified Swimmer", "Longcourse Swimmer", "Near Swimmer", "Missing Swimmer"]) assert.match(fullTeam, new RegExp(name));
  for (const [copyLabel, tabLabel] of [["Copy all qualified", "Qualified"], ["Copy all close", "Close"], ["Copy all bonuses", "Bonuses"], ["Copy all verify", "Verify"], ["Copy all athletes", "All athletes"]]) {
    const icon = page.getByRole("button", { name: copyLabel, exact: true });
    await assertIcon(icon);
    await assertLeftOf(icon, view(tabLabel));
  }
  const athleteCopy = page.getByRole("button", { name: "Copy athlete Qualified Swimmer", exact: true });
  await assertIcon(athleteCopy);
  await assertLeftOf(athleteCopy, athleteButton("Qualified Swimmer").locator("strong"));
  await copy("Copy athlete Qualified Swimmer");
  assert.equal(await athleteButton("Qualified Swimmer").getAttribute("aria-expanded"), "false", "Copying should not expand the athlete.");
  const qualified = await copy("Copy all qualified");
  assert.match(qualified, /2027/);
  assert.match(qualified, /Qualified Swimmer/);
  assert.match(qualified, /Longcourse Swimmer/);
  assert.match(qualified, /24\.00/);
  assert.match(qualified, /10:15\.25/);
  assert.match(qualified, /LCM/);
  assert.doesNotMatch(qualified, /\|.*\|/);

  // Entire-team reports must not silently inherit search, group or event filters.
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("Longcourse");
  await page.getByLabel("Training group", { exact: true }).selectOption("Seniors");
  await page.getByLabel("Event", { exact: true }).selectOption("1000-free");
  assert.equal(await page.getByText("Qualified Swimmer", { exact: true }).count(), 0);
  assert.match(await copy("Copy all qualified"), /Qualified Swimmer/);
  const close = await copy("Copy all close");
  assert.match(close, /Near Swimmer/);
  assert.match(close, /3%/);
  const bonuses = await copy("Copy all bonuses");
  assert.match(bonuses, /Qualified Swimmer/);
  assert.match(bonuses, /Longcourse Swimmer/);
  assert.match(bonuses, /3/);
  assert.match(bonuses, /bonus/i);
  assert.equal(await view("Qualified").getAttribute("aria-pressed"), "true", "Copying another section should not change the active section.");
  await athleteButton("Longcourse Swimmer").click();
  const eventCopy = page.getByRole("button", { name: "Copy event 1000 free", exact: true });
  await assertIcon(eventCopy);
  const eventRow = page.getByRole("row").filter({ has: eventCopy });
  await assertLeftOf(eventCopy, eventRow.locator("th").locator("span").filter({ hasText: "1000 free" }).first());
  const event = await copy("Copy event 1000 free");
  assert.match(event, /1000 free/i);
  assert.match(event, /Longcourse Swimmer/);
  assert.match(event, /800/);
  assert.match(event, /LCM/);
  assert.doesNotMatch(event, /50 breast/);
  assert.equal(await athleteButton("Longcourse Swimmer").getAttribute("aria-expanded"), "true");
  assert.match(await copy("Copy full-team report"), /Qualified Swimmer/);
  await athleteButton("Longcourse Swimmer").click();
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("");
  await page.getByLabel("Training group", { exact: true }).selectOption("");
  await page.getByLabel("Event", { exact: true }).selectOption("");

  await view("Close").click();
  await page.getByText("Near Swimmer", { exact: true }).waitFor();
  assert.deepEqual(await athleteNames(), ["Near Swimmer", "Qualified Swimmer"]);
  await page.getByLabel("Close threshold").selectOption("1");
  await page.getByText("No athletes match these filters.", { exact: true }).waitFor();
  assert.doesNotMatch(await copy("Copy all close"), /Near Swimmer/);
  await page.getByLabel("Close threshold").selectOption("3");
  await view("Bonuses").click();
  assert.deepEqual(await athleteNames(), ["Longcourse Swimmer", "Qualified Swimmer"]);
  await athleteButton("Qualified Swimmer").click();
  assert.equal(await page.getByRole("checkbox").count(), 0);
  assert.equal(await page.getByText(/Entry sketch/i).count(), 0);
  assert.equal(await page.getByRole("columnheader", { name: "Plan", exact: true }).count(), 0);
  const eventOrder = await page.getByRole("table").getByRole("button", { name: /^Copy event / }).evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label").replace("Copy event ", "")));
  assert.deepEqual(eventOrder.slice(0, 5), ["50 breast", "200 IM", "200 back", "50 free", "100 free"]);
  assert.deepEqual(eventOrder.slice(-4), ["1000 free", "500 free", "400 IM", "1650 free"]);
  assert.equal(eventOrder.length, 17);
  const individual = await copy("Copy athlete Qualified Swimmer");
  assert.match(individual, /Qualified Swimmer/);
  assert.doesNotMatch(individual, /Longcourse Swimmer/);
  assert.match(individual, /50 free/i);
  assert.match(individual, /100 free/i);
  assert.match(individual, /50 back/i);
  assert.match(individual, /24\.00/);
  assert.match(individual, /56\.00/);
  assert.match(individual, /close/i);
  assert.match(individual, /bonus/i);

  // A blocked clipboard exposes the identical plain text for manual copy.
  await page.evaluate(() => { window.coachClipboard.reject = true; });
  await page.getByRole("button", { name: "Copy athlete Qualified Swimmer", exact: true }).click();
  const fallback = page.getByRole("dialog", { name: "Copy athlete Qualified Swimmer", exact: true });
  await fallback.waitFor();
  const reportText = fallback.getByRole("textbox", { name: "Report text", exact: true });
  assert.equal(await reportText.inputValue(), individual);
  await fallback.getByRole("button", { name: "Select text", exact: true }).click();
  assert.equal(await reportText.evaluate(element => element.selectionEnd - element.selectionStart), individual.length);
  await fallback.getByRole("button", { name: "Close", exact: true }).click();
  await fallback.waitFor({ state: "hidden" });
  await page.evaluate(() => { window.coachClipboard.reject = false; });

  // Refresh must update copy output, not keep a saved qualification snapshot.
  snapshot.swims.find(item => item.id === "qualified-50_FR_SCY").timeMs = 23500;
  refreshedAt = "2026-12-01T19:01:00Z";
  const refreshed = page.waitForResponse(response => response.url().includes("/api/coach") && response.status() === 200);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await refreshed;
  await page.getByRole("cell", { name: /23\.50/ }).waitFor();
  assert.match(await copy("Copy athlete Qualified Swimmer"), /23\.50/);
  assert.match(await copy("Copy all qualified"), /23\.50/);

  await view("Verify").click();
  await page.getByText("Missing Swimmer", { exact: true }).waitFor();
  const reviewText = await copy("Copy all verify");
  assert.match(reviewText, /50.*free/i);
  assert.match(reviewText, /23\.50/);
  assert.match(reviewText, /Synthetic verification meet/);
  assert.match(reviewText, /assumed|official/i);
  assert.match(reviewText, /profile/i);
  const verification = page.getByRole("region", { name: /verification/i });
  await verification.waitFor();
  assert.match(await verification.innerText(), /23\.50/);
  assert.match(await verification.innerText(), /Synthetic verification meet/);
  assert.match(await verification.innerText(), /official/i);
  const source = verification.getByRole("link", { name: /source|result/i }).first();
  assert.equal(await source.getAttribute("href"), "https://example.com/results");
  await settleCopyFeedback();
  await page.screenshot({ path: "/private/tmp/coach-refinements-verify.png", fullPage: true, animations: "disabled" });
  await athleteButton("Missing Swimmer").click();
  assert.match(await page.getByRole("region", { name: /verification/i }).innerText(), /profile/i);
  await view("All athletes").click();
  assert.match(await copy("Copy all athletes"), /Missing Swimmer/);
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("Longcourse");
  await athleteButton("Longcourse Swimmer").click();
  await page.getByText("800 FR LCM", { exact: true }).waitFor();
  await page.getByRole("cell", { name: /10:15\.25/ }).waitFor();
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("");
  await view("Qualified").click();
  await athleteButton("Longcourse Swimmer").click();
  await settleCopyFeedback();
  await page.screenshot({ path: "/private/tmp/coach-refinements-desktop.png", fullPage: true, animations: "disabled" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("complementary", { name: "Navigation sidebar" }).waitFor({ state: "hidden" });
  await page.screenshot({ path: "/private/tmp/coach-refinements-mobile.png", fullPage: true, animations: "disabled" });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, width: document.documentElement.scrollWidth }));
  assert.ok(overflow.width <= overflow.viewport, JSON.stringify(overflow));
  assert.match(await copy("Copy all qualified"), /23\.50/);

  // The former scheduled Champs tab now generates and copies an actual report.
  await meetTab(champs.shortName).click();
  await generate().click();
  await view("Qualified").waitFor();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  assert.equal(await view("Bonuses").count(), 0);
  const champsText = await copy("Copy full-team report");
  assert.match(champsText, /2027 IES Short Course Championships/);
  assert.match(champsText, /This meet has no bonus events/);
  assert.match(champsText, /three|3 individual events per day/);
  assert.match(champsText, /8 individual events total/);
  assert.match(champsText, /NCAA\/NAIA and disability age-limit exceptions require manual review/);
  assert.doesNotMatch(champsText, /Bonus options/);
  await athleteButton("Qualified Swimmer").click();
  await page.getByText("No time", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("Not bonus eligible", { exact: true }).count(), 0);
  await athleteButton("Qualified Swimmer").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await settleCopyFeedback();
  await page.screenshot({ path: "/private/tmp/coach-sc-champs-mobile.png", fullPage: true, animations: "disabled" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "/private/tmp/coach-sc-champs-desktop.png", fullPage: true, animations: "disabled" });

  // Kona uses its own cuts/window and retains bonus options and late-entry notices.
  const kona = meets.find(item => item.id === "nw-speedo-sectionals-kona-2027");
  assert.ok(kona);
  snapshot.swims.find(item => item.id === "qualified-50_FR_SCY").timeMs = 22410;
  snapshot.swims.push(swim("qualified", "1000_FR_SCY", 620000));
  await meetTab(kona.shortName).click();
  await generate().click();
  await view("Qualified").waitFor();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  const konaText = await copy("Copy full-team report");
  assert.match(konaText, /2027 Northwest Speedo Sectionals/);
  assert.match(konaText, /22\.41/);
  assert.match(konaText, /up to 2 per swimmer with 1 qualifying event/);
  assert.match(konaText, /3 individual events per day; 6 individual events total/);
  assert.match(konaText, /March 11–14 first-time qualifiers/);
  await view("Bonuses").click();
  await page.getByText("Qualified Swimmer", { exact: true }).waitFor();
  const konaBonus = await copy("Copy all bonuses");
  assert.match(konaBonus, /1000 free/);
  assert.match(konaBonus, /1650 free/);
  await view("Qualified").click();
  await settleCopyFeedback();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: "/private/tmp/coach-kona-desktop.png", fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/private/tmp/coach-kona-mobile.png", fullPage: true, animations: "disabled" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  await context.unroute("**/api/coach*");
  await context.route("**/api/coach*", route => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Coach access required." }) }));
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "Coach access is required" }).waitFor();
  assert.equal(await page.getByText("Longcourse Swimmer", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: /^Copy / }).count(), 0);
  if (process.env.COACH_SCREENSHOT_RESPONSE) {
    const captured = JSON.parse(readFileSync(process.env.COACH_SCREENSHOT_RESPONSE, "utf8"));
    captured.meets = meets;
    await context.unroute("**/api/coach*");
    await context.route("**/api/coach*", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(captured) }));
    await page.reload();
    await generate().click();
    await page.getByText("Caroline Sullivan", { exact: true }).waitFor();
    await page.screenshot({ path: "/private/tmp/coach-copy-live-mobile.png", fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("complementary", { name: "Navigation sidebar" }).waitFor({ state: "visible" });
    await page.screenshot({ path: "/private/tmp/coach-copy-live-desktop.png", fullPage: true, animations: "disabled" });
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ status: "passed", screenshots: ["/private/tmp/coach-generate-initial.png", "/private/tmp/coach-refinements-desktop.png", "/private/tmp/coach-refinements-mobile.png", "/private/tmp/coach-refinements-verify.png"], checks: "all tabs before generation, no initial result request, per-meet Generate, initial failure retry, canceled-generation navigation, icon position and accessible names, independent copy actions, full-team button, chip-count and detail-event sorting, actionable verification, plain-text scopes, fresh snapshot, clipboard fallback, access-denial clearing, mobile overflow", errors }));
} catch (error) {
  await page.screenshot({ path: "/private/tmp/coach-copy-browser-failure.png", fullPage: true, animations: "disabled" });
  console.error(JSON.stringify({ url: page.url(), body: (await page.locator("body").innerText()).slice(-2500), errors, failedRequests }));
  throw error;
} finally { await browser.close(); }
