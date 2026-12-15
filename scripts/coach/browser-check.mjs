import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { bestCourseGapPercent, buildMeetReport } from "../../src/lib/coach/calculate.ts";

// An isolated source copy and synthetic local Auth prevent this check from reading
// hosted swimmer records or interfering with another task's Next development server.
const root = fileURLToPath(new URL("../..", import.meta.url));
const appDir = await mkdtemp("/private/tmp/velocity-coach-browser-");
const output = process.env.COACH_TEST_OUTPUT || "/private/tmp/velocity-coach-browser-evidence";
await mkdir(output, { recursive: true });
await writeFile(join(output, "verification.json"), JSON.stringify({ status: "running", synthetic: true }, null, 2));
await Promise.all(["src", "public", "package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs", "next-env.d.ts"].map(name => cp(join(root, name), join(appDir, name), { recursive: true })));
await symlink(join(root, "node_modules"), join(appDir, "node_modules"), "dir");
assert.notEqual(resolve(appDir), root);
const port = Number(process.env.COACH_TEST_PORT || 3024);
const base = `http://127.0.0.1:${port}`;
const meets = JSON.parse(await readFile(join(root, "src/lib/coach/meets.json"), "utf8"));
const meet = meets.find(item => item.id === "wa-open-2027");
assert.ok(meet);
const userId = "00000000-0000-4000-8000-000000000001";
const email = "christiancutter02@gmail.com";
const user = { id: userId, aud: "authenticated", role: "authenticated", email, email_confirmed_at: "2026-11-18T00:00:00Z", confirmed_at: "2026-11-18T00:00:00Z", created_at: "2026-11-18T00:00:00Z", updated_at: "2026-11-18T00:00:00Z", app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, identities: [] };
const rankCuts = (bronze, silver) => ({ cutsByTier: [{ tierName: "B", timeMs: bronze, timeDisplay: "" }, { tierName: "BB", timeMs: silver, timeDisplay: "" }] });
const motivationalStandard = {
  id: "synthetic-motivational", name: "Synthetic USA Swimming Motivational Standards", governingBody: "USA_Swimming", category: "motivational", standardType: "age-group", seasonYears: "2024–2028", effectiveDate: "2024-01-01", expirationDate: "2028-12-31",
  cuts: { SCY: {
    M: { "15-16": { "50_FR_SCY": rankCuts(31000, 28000), "100_FR_SCY": rankCuts(65000, 58000) }, "13-14": { "200_FR_SCY": rankCuts(125000, 110000) } },
    F: { "11-12": { "50_FR_SCY": rankCuts(41000, 39500), "100_FR_SCY": rankCuts(82000, 78000) } },
  } },
};
const json = (response, status, value) => {
  response.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS" });
  response.end(JSON.stringify(value));
};
const unexpectedBackend = [];
const backend = createServer(async (request, response) => {
  if (request.method === "OPTIONS") return json(response, 200, {});
  const url = new URL(request.url, "http://fixture.local");
  if (url.pathname === "/auth/v1/token") {
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: userId, email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 })}.synthetic-signature`;
    return json(response, 200, { access_token: token, refresh_token: "synthetic-refresh", token_type: "bearer", expires_in: 3600, user });
  }
  if (url.pathname === "/auth/v1/user") return json(response, 200, user);
  if (url.pathname === "/auth/v1/logout") return json(response, 200, {});
  if (["/rest/v1/rpc/is_staff", "/rest/v1/rpc/is_workshare_staff"].includes(url.pathname)) return json(response, 200, true);
  if (url.pathname === "/rest/v1/rpc/read_my_workshare_summary") return json(response, 200, { seasons: [], seasonId: null, accounts: [] });
  if (url.pathname === "/rest/v1/standards") return json(response, 200, [{ id: motivationalStandard.id, data: motivationalStandard }]);
  if (["/rest/v1/rpc/get_account_athletes", "/rest/v1/family_emails", "/rest/v1/public_athletes", "/auth/v1/passkeys"].includes(url.pathname)) return json(response, 200, []);
  unexpectedBackend.push(`${request.method} ${url.pathname}`);
  return json(response, 404, { message: "Unconfigured synthetic response" });
});
backend.listen(0, "127.0.0.1");
await once(backend, "listening");
const backendUrl = `http://127.0.0.1:${backend.address().port}`;
const dev = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: appDir,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG, NEXT_PUBLIC_SUPABASE_URL: backendUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic_fixture", NEXT_PUBLIC_GOOGLE_AUTH_ENABLED: "true", VELOCITY_TEST_BUILD: "true", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
dev.stdout.on("data", chunk => { serverLog += chunk; });
dev.stderr.on("data", chunk => { serverLog += chunk; });
const pause = ms => new Promise(done => setTimeout(done, ms));
async function eventually(condition, message, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await condition()) return;
    if (dev.exitCode !== null) throw new Error(`Local app stopped: ${serverLog}`);
    await pause(50);
  }
  assert.fail(message);
}
const athlete = (id, name, group = "Seniors") => ({ id, athleteId: id, name, gender: "M", group, age: 16 });
const cut = code => meet.events.flatMap(event => event.cuts).find(item => item.gender === "M" && item.eventCode === code).timeMs;
const swim = (id, code, factor) => ({ id: `${id}-${code}`, athleteId: id, eventCode: code, timeMs: Math.round(cut(code) * factor / 10) * 10, gender: "M", date: "2026-11-14", meetName: "Synthetic source meet", officialAssumed: true, sourceUrl: "https://example.com/results" });
const snapshot = {
  athletes: [athlete("qualified", "Qualified Swimmer", "Juniors"), athlete("near", "Near Swimmer"), { ...athlete("missing", "Missing Swimmer"), athleteId: null, gender: null }],
  swims: [
    swim("qualified", "50_FR_SCY", 0.95), swim("qualified", "50_FR_LCM", 0.90),
    swim("qualified", "100_FR_SCY", 1.02), swim("qualified", "100_FR_LCM", 1.04),
    swim("qualified", "200_FR_SCY", 0.99), swim("qualified", "500_FR_SCY", 1.068),
    swim("qualified", "400_FR_LCM", 1.114), swim("qualified", "1650_FR_SCY", 1.17),
    swim("near", "50_FR_SCY", 1.045), swim("near", "50_FR_LCM", 1.04), swim("near", "100_FR_SCY", 1.025),
  ],
  latestSwimDate: "2026-11-14",
};
const history = [
  { id: "latest", name: "Synthetic December Meet", start: "2026-12-05", date: "2026-12-06" },
  ...Array.from({ length: 18 }, (_, index) => { const day = new Date(Date.UTC(2026, 10 - index, 5)).toISOString().slice(0, 10); return { id: `past-${index}`, name: `Synthetic Past Meet ${index + 1}`, start: day, date: day }; }),
];
const historyAthletes = [
  { id: "historic-athlete", name: "History Swimmer", gender: "M", age: 16, group: "Seniors" },
  { id: "avery-history", name: "Avery History", gender: "F", age: 11, group: "Age Groupers" },
  { id: "blake-history", name: "Blake History", gender: "M", age: 13, group: "Juniors" },
];
const race = (target, id, athleteId, event, time, extra = {}) => {
  const person = historyAthletes.find(item => item.id === athleteId);
  return { id, athleteId, athleteName: person.name, date: target.date, event, course: "SCY", time, status: "OK", round: "F", team: "VS", gender: person.gender, ageAtSwim: person.age, official: true, relay: false, meetId: target.id, meet: target.name, ...extra };
};
const pastData = target => {
  const beforeDate = new Date(Date.parse(`${target.start}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const prior = { id: "baseline-meet", name: "Synthetic baseline meet", start: beforeDate, date: beforeDate };
  const result = { meet: target, swims: [
    race(target, "history-50-prelim", "historic-athlete", "50_FR", 27000, { round: "P" }),
    race(target, "history-50-final", "historic-athlete", "50_FR", 28500),
    race(target, "history-100-added", "historic-athlete", "100_FR", 61000),
    race(target, "history-200-first", "historic-athlete", "200_IM", 145000),
    race(target, "history-100-dq", "historic-athlete", "100_BK", 0, { status: "DQ" }),
    race(target, "avery-50", "avery-history", "50_FR", 39000),
    race(target, "avery-100", "avery-history", "100_FR", 76000),
    race(target, "blake-200", "blake-history", "200_FR", 108000),
  ], before: [
    race(prior, "before-history-50", "historic-athlete", "50_FR", 30000),
    race(prior, "before-history-100", "historic-athlete", "100_FR", 60000),
    race(prior, "before-history-back", "historic-athlete", "100_BK", 70000),
    race(prior, "before-avery-50", "avery-history", "50_FR", 40000),
    race(prior, "before-avery-100", "avery-history", "100_FR", 80000),
    race(prior, "before-blake-200", "blake-history", "200_FR", 120000),
  ] };
  if (target.id === "latest") {
    for (let index = 1; index <= 13; index++) {
      const athleteId = `featured-${index}`;
      const athleteName = `Featured Swimmer ${index}`;
      result.swims.push({ ...race(target, `featured-race-${index}`, "historic-athlete", "50_FR", 28000 - index * 1000), athleteId, athleteName });
      result.before.push({ ...race(prior, `featured-before-${index}`, "historic-athlete", "50_FR", 32000), athleteId, athleteName });
    }
  }
  return result;
};
const team = { asOf: "2026-12-10", seasonStart: "2026-09-01", seasonSwims: [], roster: historyAthletes.map(person => ({ id: `roster-${person.id}`, athleteId: person.id, name: person.name, group: person.group })), bests: [], meets: history, ...pastData(history[0]) };
const requests = [];
let failNextGeneration = false;
let browser;
let page;
const errors = [];
try {
  await eventually(async () => { try { return (await fetch(base + "/login")).ok; } catch { return false; } }, "Local app did not become ready", 60000);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (["http:", "https:"].includes(url.protocol) && !["127.0.0.1", "localhost"].includes(url.hostname)) return route.abort();
    return route.continue();
  });
  await context.addInitScript(() => {
    window.coachClipboard = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.coachClipboard = text; } } });
  });
  await context.route("**/api/coach*", async route => {
    const id = new URL(route.request().url()).searchParams.get("meet");
    const target = meets.find(item => item.id === id);
    assert.ok(target);
    requests.push(id);
    if (failNextGeneration) { failNextGeneration = false; return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Synthetic temporary failure" }) }); }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ meets, selectedMeetId: id, report: target.state === "scheduled" ? null : buildMeetReport(target, snapshot, "2026-12-10"), refreshedAt: "2026-12-10T20:00:00Z" }) });
  });
  await context.route("**/api/times/team*", route => {
    const id = new URL(route.request().url()).searchParams.get("meet");
    const body = id ? pastData(history.find(item => item.id === id)) : team;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  page = await context.newPage();
  // Keep the historical/upcoming boundary deterministic without freezing timers.
  await page.clock.setFixedTime(new Date("2026-12-10T20:00:00Z"));
  page.setDefaultTimeout(30000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/login");
  await page.getByRole("button", { name: "Sign in with password instead", exact: true }).click();
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill("Synthetic-login-only-2026!");
  await page.getByRole("button", { name: "Sign In with Password", exact: true }).click();
  await page.waitForURL(base + "/tools");
  await page.goto(base + "/tools/coach");
  const generate = () => page.getByRole("button", { name: "Generate Report", exact: true });
  const view = label => page.getByRole("navigation", { name: "Qualification views" }).getByRole("button", { name: new RegExp(`^${label}`) });
  const athleteButton = name => page.getByRole("button", { name: new RegExp(`^${name}`) });
  const athleteNames = () => page.locator("button[aria-expanded]").filter({ has: page.locator("strong") }).evaluateAll(buttons => buttons.map(button => button.querySelector("strong").textContent));
  const selector = page.getByRole("navigation", { name: "Meet selector" });
  const timeline = selector.getByRole("list", { name: "Meet timeline" });
  const viewport = timeline.locator("..");
  const chooseMeet = name => timeline.getByRole("button", { name: new RegExp(name) }).click();
  const assertNoOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Page overflowed horizontally");
  await generate().waitFor();
  await eventually(() => new URL(page.url()).searchParams.get("meet") === `report:${meet.id}`, "The initial meet was not reflected in the URL");
  assert.equal(new URL(page.url()).searchParams.has("report"), false, "Selecting the default meet does not generate a report");
  assert.deepEqual(requests, [], "Opening Coach does not generate reports");
  const today = timeline.getByText("Today", { exact: true });
  assert.ok(await today.isVisible());
  const todayBox = await today.boundingBox();
  const viewportBox = await viewport.boundingBox();
  assert.ok(todayBox.x > viewportBox.x && todayBox.x + todayBox.width < viewportBox.x + viewportBox.width, "Today is visible beside the default selection");
  assert.equal(await timeline.locator('[aria-current="true"]').getAttribute("title"), meet.name);
  assert.equal(await timeline.getByText("Latest results", { exact: true }).count(), 1);
  assert.equal(await timeline.getByText("Next report", { exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: /Browse meets/ }).count(), 0);
  await page.screenshot({ path: join(output, "timeline-desktop.png"), fullPage: true, animations: "disabled" });
  const previousLeft = await viewport.evaluate(node => node.scrollLeft);
  await selector.getByRole("button", { name: "Earlier meets" }).click();
  assert.ok(await viewport.evaluate(node => node.scrollLeft) < previousLeft);
  await selector.getByRole("button", { name: "Jump to today" }).click();
  const centered = await today.boundingBox();
  assert.ok(Math.abs(centered.x + centered.width / 2 - viewportBox.x - viewportBox.width / 2) < 2);
  await chooseMeet(meet.name);
  await generate().waitFor();
  failNextGeneration = true;
  await generate().click();
  await page.getByRole("alert").filter({ hasText: "Could not load the report" }).waitFor();
  await generate().click();
  await athleteButton("Qualified Swimmer").waitFor();
  assert.equal(await page.getByRole("button", { name: "Refresh", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: /^Verify/ }).count(), 0);
  const generatedUrl = new URL(page.url());
  assert.equal(generatedUrl.searchParams.get("meet"), `report:${meet.id}`);
  assert.equal(generatedUrl.searchParams.get("report"), "1");
  await page.goBack();
  await generate().waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Qualification views" }).count(), 0, "Back to before generation hides the cached report");
  await page.goForward();
  await athleteButton("Qualified Swimmer").waitFor();
  const qualifiedRow = athleteButton("Qualified Swimmer");
  assert.deepEqual(await athleteNames(), ["Qualified Swimmer"]);
  assert.equal(await qualifiedRow.locator('[data-status="Qualified"]').count(), 2);
  assert.match(await qualifiedRow.locator('[data-status="Close"]').innerText(), /100 free \+1\.10/);
  assert.equal(await page.getByLabel("Close threshold").count(), 0);
  await qualifiedRow.click();
  const comparisons = page.getByRole("list", { name: "Event comparisons" });
  await comparisons.waitFor();
  const captureReport = async file => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(output, file), fullPage: true, animations: "disabled", style: "nextjs-portal { visibility: hidden }" });
  };
  await captureReport("qualified-desktop.png");
  const alignment = await comparisons.getByRole("button", { name: /^(50|200|1650) free\b/ }).evaluateAll(buttons => {
    const textBounds = node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    return buttons.map(button => {
      const [distance, stroke] = button.firstElementChild.querySelectorAll("span");
      const gaps = [...button.querySelectorAll("[data-tone]")].map(course => {
        const value = course.lastElementChild;
        return textBounds(value).left - value.previousElementSibling.getBoundingClientRect().right;
      });
      return { distanceEnd: textBounds(distance).right, strokeStart: textBounds(stroke).left, gaps };
    });
  });
  assert.equal(alignment.length, 3);
  for (const row of alignment) {
    assert.ok(Math.abs(row.distanceEnd - alignment[0].distanceEnd) < 1, "Event distances share a right edge");
    assert.ok(Math.abs(row.strokeStart - alignment[0].strokeStart) < 1, "Stroke names share a left edge");
    assert.ok(row.gaps.length && row.gaps.every(gap => gap >= 0 && gap <= 12), "Time margins sit directly beside their charts");
  }
  await page.getByRole("button", { name: "Use dark color theme", exact: true }).click();
  await comparisons.getByRole("button", { name: /^100 free/ }).click();
  await captureReport("qualified-dark.png");
  await page.getByRole("button", { name: "Use light color theme", exact: true }).click();
  for (const width of [320, 820, 1040]) {
    await page.setViewportSize({ width, height: 900 });
    await assertNoOverflow();
    assert.ok(await comparisons.evaluate(node => node.scrollWidth <= node.clientWidth), "Both course graphs fit inside the athlete row");
    const fits = await qualifiedRow.evaluate(row => row.scrollWidth <= row.clientWidth);
    assert.ok(fits, `Athlete chips must fit at ${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  // With a tall report open, the timeline stays pinned and consumes vertical wheel input.
  await page.mouse.move(800, 640);
  await page.mouse.wheel(0, 260);
  await eventually(async () => await page.evaluate(() => window.scrollY) > 100, "Page did not scroll outside the timeline");
  const pinned = await viewport.boundingBox();
  assert.ok(pinned.y >= 0 && pinned.y < 24);
  await page.mouse.move(pinned.x + pinned.width / 2, pinned.y + pinned.height / 2);
  const position = await page.evaluate(() => window.scrollY);
  const beforeWheel = await viewport.evaluate(node => node.scrollLeft);
  await page.mouse.wheel(0, -240);
  await eventually(async () => await viewport.evaluate(node => node.scrollLeft) < beforeWheel, "Vertical wheel did not move the meet timeline");
  assert.equal(await page.evaluate(() => window.scrollY), position);
  await page.mouse.wheel(0, 240);
  await eventually(async () => await viewport.evaluate(node => node.scrollLeft) >= beforeWheel - 1, "Timeline did not scroll back");
  assert.equal(await page.evaluate(() => window.scrollY), position);
  await page.evaluate(() => window.scrollTo(0, 0));
  await view("Close").click();
  const alreadyIn = page.getByRole("checkbox", { name: /Already in/ });
  assert.equal(await alreadyIn.isChecked(), false);
  assert.deepEqual(await athleteNames(), ["Near Swimmer"]);
  await page.getByRole("button", { name: "Copy all close", exact: true }).click();
  const closeCopy = await page.evaluate(() => window.coachClipboard);
  assert.match(closeCopy, /Near Swimmer/);
  assert.match(closeCopy, /50 free/);
  assert.match(closeCopy, /within 5%/);
  assert.doesNotMatch(closeCopy, /Qualified Swimmer/);
  await alreadyIn.click();
  await eventually(() => alreadyIn.isChecked(), "Already in did not update after clicking");
  await athleteButton("Qualified Swimmer").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("alreadyIn"), "1");
  await athleteButton("Qualified Swimmer").click();
  await comparisons.waitFor();
  const fifty = comparisons.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Copy event 50 free", exact: true }) });
  const fiftySummary = fifty.getByRole("button", { name: /^50 free/ });
  assert.equal(await fiftySummary.getAttribute("aria-expanded"), "false");
  assert.equal(await fifty.locator('[data-side="under"]').count(), 2);
  assert.equal(await comparisons.locator('[data-side="over"]').count(), 5);
  assert.equal(await comparisons.locator('[data-tone="close"]').count(), 2);
  assert.equal(await comparisons.locator('[data-tone="outside"]').count(), 3);
  assert.match(await fiftySummary.innerText(), /1.22 under/);
  assert.match(await fiftySummary.innerText(), /2.70 under/);
  assert.equal(await fifty.getByText("Cut", { exact: true }).count(), 0);
  await fiftySummary.press("Enter");
  assert.equal(await fiftySummary.getAttribute("aria-expanded"), "true");
  const fiftyText = await fifty.innerText();
  const margins = ["SCY", "LCM"].map(course => { const code = `50_FR_${course}`; const time = snapshot.swims.find(swim => swim.athleteId === "qualified" && swim.eventCode === code).timeMs; return `${((time - cut(code)) / cut(code) * 100).toFixed(2)}%`; });
  for (const fragment of ["SCY", "LCM", "Best", "Cut", "−", ...margins]) assert.ok(fiftyText.includes(fragment), `Missing course comparison: ${fragment}`);
  assert.equal(await fifty.getByRole("link", { name: "Synthetic source meet" }).count(), 2);
  assert.doesNotMatch(fiftyText, /Verify|SCM/);
  const expectedOrder = buildMeetReport(meet, snapshot, "2026-12-10").athletes.find(row => row.athlete.id === "qualified").events.filter(event => event.status !== "age-ineligible").sort((a, b) => bestCourseGapPercent(a) - bestCourseGapPercent(b)).map(event => meet.events.find(item => item.id === event.eventId).label);
  const shownOrder = await comparisons.getByRole("button", { name: /^Copy event / }).evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label").replace("Copy event ", "")));
  assert.deepEqual(shownOrder, expectedOrder);
  await page.getByRole("searchbox", { name: "Search athletes" }).fill("Qualified");
  await page.getByLabel("Training group", { exact: true }).selectOption("Juniors");
  await page.getByLabel("Event", { exact: true }).selectOption("100-free");
  const shared = page.url();
  const sharedParams = new URL(shared).searchParams;
  for (const [key, value] of Object.entries({ q: "Qualified", group: "Juniors", event: "100-free", athlete: "qualified", view: "close", alreadyIn: "1", report: "1" })) assert.equal(sharedParams.get(key), value);
  await page.screenshot({ path: join(output, "report-desktop.png"), fullPage: true, animations: "disabled" });
  await page.reload();
  await comparisons.waitFor();
  assert.equal(await athleteButton("Qualified Swimmer").getAttribute("aria-expanded"), "true");
  assert.equal(sharedParams.has("close"), false);
  assert.equal(await page.getByLabel("Training group").inputValue(), "Juniors");
  assert.equal(await page.getByLabel("Event", { exact: true }).inputValue(), "100-free");
  assert.equal(await page.getByRole("searchbox", { name: "Search athletes" }).inputValue(), "Qualified");
  assert.ok(await alreadyIn.isChecked());
  // The event filter narrows the roster, but the clipboard still gets the complete athlete report.
  await page.getByRole("button", { name: "Copy athlete Qualified Swimmer", exact: true }).click();
  const athleteCopy = await page.evaluate(() => window.coachClipboard);
  assert.deepEqual(athleteCopy.split("\n").slice(0, 2), [
    "Qualified Swimmer (Men) · 2027 WASHINGTON OPEN · Jan 14-17, 2027",
    "2 qualified · 1 near qualifying · 11 bonus options",
  ]);
  assert.deepEqual(athleteCopy.match(/^[A-Z ]+(?: \(\d+\))?$/gm), [
    "QUALIFIED EVENTS (2)", "CLOSE TO QUALIFYING (1)", "BONUS OPTIONS (11)", "ENTRY INFORMATION",
  ]);
  assert.ok(athleteCopy.includes("50 Free\n✓ SCY: 23.28 / 24.50 — 1.22 under (4.98%)\n✓ LCM: 24.30 / 27.00 — 2.70 under (10.00%)"));
  assert.ok(athleteCopy.includes("Within 5% of the qualifying standard\n100 Free\nSCY: 56.10 / 55.00 — 1.10 away (2.00%)"));
  assert.ok(athleteCopy.includes("Choose up to 3\n• 100 Free — 56.10"));
  assert.doesNotMatch(athleteCopy, /Near Swimmer|Missing Swimmer|Synthetic source meet|example\.com/);
  await athleteButton("Qualified Swimmer").click();
  await comparisons.waitFor({ state: "detached" });
  await page.goBack();
  await comparisons.waitFor();
  assert.equal(page.url(), shared);
  await page.goForward();
  await comparisons.waitFor({ state: "detached" });
  await page.goBack();
  await comparisons.waitFor();
  await chooseMeet("Synthetic Past Meet 5");
  await page.getByRole("heading", { name: "Synthetic Past Meet 5", exact: true }).waitFor();
  const athleteSelect = page.getByRole("combobox", { name: "Select athlete", exact: true });
  const eventSelect = page.getByRole("combobox", { name: "Select event", exact: true });
  const reportSection = athleteSelect.locator("xpath=ancestor::section[1]");
  const historySearch = reportSection.getByRole("searchbox", { name: "Search meet athletes", exact: true });
  await historySearch.waitFor();
  assert.equal(await historySearch.inputValue(), "");
  assert.equal(await reportSection.locator("[data-athlete-id]").count(), 0, "Athlete report starts with search and no roster");
  assert.equal(await reportSection.getByRole("table").count(), 0, "No athlete report opens before a selection");
  assert.equal(await reportSection.getByRole("combobox").count(), 2, "Athlete and event selects share one section");
  assert.equal(await athleteSelect.evaluate(element => element.tagName), "SELECT");
  assert.equal(await eventSelect.evaluate(element => element.tagName), "SELECT");
  assert.equal(await athleteSelect.inputValue(), "");
  assert.equal(await eventSelect.inputValue(), "");
  assert.equal(await athleteSelect.locator("option").first().textContent(), "Select an athlete");
  assert.equal(await eventSelect.locator("option").first().textContent(), "Select an event");
  const meetOverview = page.getByRole("region", { name: "Meet overview", exact: true });
  assert.deepEqual(await meetOverview.locator("dt").allTextContents(), ["Athletes", "Swims", "Swims per athlete", "Best times", "Bests per athlete"]);
  assert.equal(await meetOverview.locator("p").count(), 0, "Overview contains only the requested statistics");
  const overviewText = (await meetOverview.innerText()).replace(/\s+/g, " ");
  for (const value of ["Athletes", "Swims", "Best times", "2.7", "1.7"]) assert.ok(overviewText.includes(value), `Missing meet overview metric: ${value}`);
  const featuredAthletes = page.getByRole("heading", { name: "Most improved athletes", exact: true }).locator("xpath=ancestor::section[1]").locator("ol > li");
  const featuredNames = await featuredAthletes.allTextContents();
  assert.ok(featuredNames[0].includes("Blake History") && featuredNames[1].includes("Avery History") && featuredNames[2].includes("History Swimmer"), "Featured athletes rank by cumulative time dropped");
  const featuredSwims = page.getByRole("heading", { name: "Biggest time drops", exact: true }).locator("xpath=ancestor::section[1]").locator("ol > li");
  assert.equal(await featuredSwims.count(), 5);
  for (const title of ["Most improved athletes", "Biggest time drops", "Athlete highlights"]) {
    const section = page.getByRole("heading", { name: title, exact: true }).locator("xpath=ancestor::section[1]");
    assert.equal(await section.locator(":scope > p").count(), 0, `${title} has no heading description`);
    assert.equal(await section.getByRole("button").count(), 0, `${title} remains a permanent top-five list without expansion controls`);
  }
  const assertEqualFeatureRows = async () => {
    const heights = [];
    for (const title of ["Most improved athletes", "Biggest time drops", "Athlete highlights"]) {
      const rows = page.getByRole("heading", { name: title, exact: true }).locator("xpath=ancestor::section[1]").locator("ol > li");
      heights.push(...await rows.evaluateAll(items => items.map(item => item.getBoundingClientRect().height)));
    }
    assert.ok(heights.length > 0 && Math.min(...heights) >= 64 && Math.max(...heights) - Math.min(...heights) <= 2, "Featured list rows have the same compact height");
  };
  await assertEqualFeatureRows();
  const firstDrop = featuredSwims.first();
  assert.match(await firstDrop.innerText(), /Blake H\./);
  assert.match(await firstDrop.innerText(), /2FR\s*SCY/);
  assert.match(await firstDrop.innerText(), /2:00\.00\s*→\s*1:48\.00/);
  assert.doesNotMatch(await featuredSwims.allTextContents().then(rows => rows.join(" ")), /Prelim|Final/);
  const featureHighlights = page.getByRole("heading", { name: "Athlete highlights", exact: true }).locator("xpath=ancestor::section[1]").locator("ol > li");
  const firstHighlight = featureHighlights.first();
  assert.match(await firstHighlight.innerText(), /Avery H\./);
  assert.match(await firstHighlight.innerText(), /1FR\s*SCY/);
  assert.match(await firstHighlight.innerText(), /1:20\.00\s*→\s*1:16\.00/);
  for (const rank of ["Bronze", "Silver"]) {
    const icon = firstHighlight.getByRole("img", { name: new RegExp(rank) });
    assert.ok(await icon.isVisible(), `Highlight shows the ${rank} rank icon`);
    assert.match(await icon.getAttribute("title"), new RegExp(rank), "Rank icon exposes its full hover label");
  }
  assert.ok((await featuredSwims.nth(0).innerText()).includes("10.00%") && (await featuredSwims.nth(1).innerText()).includes("10.00%"), "Featured swims rank by percentage drop");
  const ranksHeading = page.getByRole("heading", { name: "Ranks added", exact: true });
  await ranksHeading.waitFor();
  assert.match(await ranksHeading.locator("../..").innerText(), /\+4/);
  assert.match(await ranksHeading.locator("../..").innerText(), /3 swimmers/);
  const firstCompletions = page.locator("[data-first-completions]");
  assert.equal(await firstCompletions.getAttribute("data-first-completions"), "1", "First completion counts one new eligible athlete/event/course");
  assert.match(await firstCompletions.innerText(), /First completion/);
  assert.match(await firstCompletions.innerText(), /1/);
  await historySearch.fill("50 free");
  assert.equal(await reportSection.locator("[data-athlete-id]").count(), 0, "Athlete search matches names, not event labels");
  await historySearch.fill("History");
  const historySuggestions = reportSection.locator("button[data-athlete-id]");
  await eventually(async () => await historySuggestions.count() === 3, "Name search did not offer matching athletes");
  assert.deepEqual(await historySuggestions.evaluateAll(items => items.map(item => item.dataset.athleteId)), ["avery-history", "blake-history", "historic-athlete"]);
  const openHistoryReport = reportSection.getByRole("button", { name: "View report for History Swimmer", exact: true });
  assert.ok(await historySearch.evaluate(element => element === document.activeElement), "Search input remains focused before clicking its suggestion");
  await openHistoryReport.click();
  assert.equal(new URL(page.url()).searchParams.get("athlete"), "historic-athlete");
  await eventually(async () => await historySearch.inputValue() === "History Swimmer", "Selecting a partial name did not fill the athlete's full name");
  assert.equal(new URL(page.url()).searchParams.get("q"), "History Swimmer", "Search and selected athlete share one complete URL state");
  assert.equal(await athleteSelect.inputValue(), "historic-athlete");
  assert.equal(await eventSelect.inputValue(), "");
  assert.equal(new URL(page.url()).searchParams.has("raceEvent"), false);
  const historicalRaces = page.getByRole("table", { name: "History Swimmer races", exact: true });
  await historicalRaces.waitFor();
  assert.ok(await historicalRaces.locator('[data-race-id="history-50-prelim"]').getByRole("img", { name: /Silver rank/ }).isVisible());
  const resultIds = await historicalRaces.locator("tbody tr[data-race-id]").evaluateAll(rows => rows.map(row => row.dataset.raceId));
  assert.equal(resultIds.length, 5, "Every race, including DQ and no-baseline results, remains available");
  assert.deepEqual(resultIds.slice(0, 3), ["history-50-prelim", "history-50-final", "history-100-added"], "Races sort from greatest drop through added time");
  for (const [id, delta] of [["history-50-prelim", "-3000"], ["history-50-final", "-1500"], ["history-100-added", "1000"]]) assert.equal(await historicalRaces.locator(`[data-race-id="${id}"]`).getAttribute("data-delta-ms"), delta);
  const prelimText = await historicalRaces.locator('[data-race-id="history-50-prelim"]').innerText();
  const finalText = await historicalRaces.locator('[data-race-id="history-50-final"]').innerText();
  for (const value of ["Prelim", "30.00", "27.00", "−3.00s"]) assert.ok(prelimText.includes(value), `Missing prelim comparison: ${value}`);
  for (const value of ["Final", "30.00", "28.50", "−1.50s"]) assert.ok(finalText.includes(value), `Final must compare with pre-meet best: ${value}`);
  assert.match(await historicalRaces.locator('[data-race-id="history-100-added"]').innerText(), /\+1\.00s/);
  assert.match(await historicalRaces.locator('[data-race-id="history-100-dq"]').innerText(), /DQ/);
  assert.equal(await historicalRaces.locator('[data-race-id="history-200-first"]').getAttribute("data-delta-ms"), null);
  const reportText = await reportSection.innerText();
  for (const value of ["History Swimmer", "5", "2", "4.50s"]) assert.ok(reportText.includes(value), `Missing athlete report metric: ${value}`);
  assert.ok(await reportSection.getByRole("link", { name: "View Times", exact: true }).isVisible());
  const historyUrl = page.url();
  await page.reload();
  await historicalRaces.waitFor();
  assert.equal(await historySearch.inputValue(), "History Swimmer");
  assert.equal(new URL(page.url()).searchParams.get("athlete"), "historic-athlete");
  await page.goBack();
  await historicalRaces.waitFor({ state: "detached" });
  assert.equal(await historySearch.inputValue(), "History", "Back restores the partial search before athlete selection");
  await page.goForward();
  await historicalRaces.waitFor();
  assert.equal(page.url(), historyUrl);
  await historySearch.fill("Avery");
  await reportSection.getByRole("button", { name: "View report for Avery History", exact: true }).waitFor();
  assert.equal(await historicalRaces.count(), 1, "Changing search preserves the selected athlete report");
  await reportSection.getByRole("button", { name: "View report for Avery History", exact: true }).click();
  await page.getByRole("table", { name: "Avery History races", exact: true }).waitFor();
  assert.equal(await historySearch.inputValue(), "Avery History");
  assert.equal(new URL(page.url()).searchParams.get("q"), "Avery History");
  assert.equal(new URL(page.url()).searchParams.get("athlete"), "avery-history");
  assert.equal(await historicalRaces.count(), 0, "Selecting another athlete replaces the standalone report");
  await page.goBack();
  await historicalRaces.waitFor();
  assert.equal(await historySearch.inputValue(), "Avery");
  await athleteSelect.selectOption("");
  await historicalRaces.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).searchParams.has("athlete"), false);
  await page.goBack();
  await historicalRaces.waitFor();
  await historySearch.fill("History Swimmer");
  await openHistoryReport.click();
  const assertSharedReportLayout = async () => {
    assert.equal(await reportSection.getByRole("table").count(), 1, "Only one report appears under the shared controls");
    const reportBox = await reportSection.getByRole("table").boundingBox();
    const sectionBox = await reportSection.boundingBox();
    for (const control of [athleteSelect, eventSelect, historySearch]) {
      const box = await control.boundingBox();
      assert.ok(box.y + box.height <= reportBox.y, "Report content appears beneath all selection controls");
      assert.ok(box.x >= sectionBox.x && box.x + box.width <= sectionBox.x + sectionBox.width, "Controls fit inside the shared section");
    }
  };
  await assertSharedReportLayout();
  await page.screenshot({ path: join(output, "history-desktop.png"), fullPage: true, animations: "disabled" });
  const eventOptions = eventSelect.locator('option:not([value=""])');
  assert.equal(await eventOptions.count(), 5, "Athlete search does not filter the event selector");
  assert.doesNotMatch((await eventOptions.allTextContents()).join(" "), /SCY|LCM|SCM/, "Event options show only shorthand event names");
  assert.deepEqual(await eventOptions.evaluateAll(options => options.map(option => option.value)).then(values => values.slice(0, 3)), ["200_FR_SCY", "50_FR_SCY", "100_FR_SCY"], "Event options retain improvement ordering");
  assert.equal(await historySearch.inputValue(), "History Swimmer");
  await eventSelect.selectOption("50_FR_SCY");
  const eventRaces = page.getByRole("table", { name: /50 (free|Free|Freestyle).*SCY results/ });
  await eventRaces.waitFor();
  assert.equal(await eventSelect.inputValue(), "50_FR_SCY");
  assert.equal(new URL(page.url()).searchParams.get("raceEvent"), "50_FR_SCY");
  assert.equal(await historySearch.inputValue(), "History Swimmer", "Choosing an event preserves athlete search");
  assert.equal(await historicalRaces.count(), 0, "Selecting an event replaces the athlete report");
  assert.equal(await athleteSelect.inputValue(), "");
  assert.equal(new URL(page.url()).searchParams.has("athlete"), false);
  assert.equal(await eventRaces.locator("tbody tr[data-race-id]").count(), 3, "Event view retains prelim and final races, without age/gender sections");
  const eventPanel = reportSection;
  assert.match(await eventPanel.innerText(), /[−-]6\.25%/);
  const eventRows = await eventRaces.innerText();
  for (const value of ["History S.", "Avery H.", "30.00", "40.00", "27.00", "28.50", "39.00"]) assert.ok(eventRows.includes(value), `Missing grouped result: ${value}`);
  assert.doesNotMatch(eventRows, /History Swimmer|Avery History/, "Event results use compact athlete names");
  assert.equal(await eventSelect.locator('option[value="50_FR_SCY"]').textContent(), "50FR");
  assert.deepEqual(await eventRaces.getByRole("columnheader").allTextContents(), ["Athlete", "Pre-meet best", "Difference", "Result"]);
  assert.doesNotMatch(await eventPanel.innerText(), /swimmers compared|All ages|genders and rounds/);

  const eventPrelim = eventRaces.locator('[data-race-id="history-50-prelim"]');
  assert.match(await eventPrelim.innerText(), /16.*M/);
  const priorCell = eventPrelim.locator("td").filter({ hasText: "30.00" });
  const resultCell = eventPrelim.locator("td").filter({ hasText: "27.00" });
  assert.ok(await priorCell.getByRole("img", { name: /Bronze/ }).isVisible(), "Pre-meet time is followed by its prior rank icon");
  assert.ok(await resultCell.getByRole("img", { name: /Silver/ }).isVisible(), "Meet time is followed by its result rank icon");
  await assertSharedReportLayout();
  await page.screenshot({ path: join(output, "history-events-desktop.png"), fullPage: true, animations: "disabled" });
  const sharedEvents = page.url();
  await page.reload();
  await eventRaces.waitFor();
  assert.equal(await historySearch.inputValue(), "History Swimmer");
  assert.equal(await eventSelect.inputValue(), "50_FR_SCY");
  await page.goBack();
  await historicalRaces.waitFor();
  assert.equal(await eventSelect.inputValue(), "", "Back restores the prior athlete selection");
  assert.equal(await athleteSelect.inputValue(), "historic-athlete");
  assert.equal(await eventRaces.count(), 0);
  await page.goForward();
  await eventRaces.waitFor();
  assert.equal(page.url(), sharedEvents);
  await eventSelect.selectOption("");
  await eventRaces.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).searchParams.has("raceEvent"), false, "Blank event option clears its URL selection");
  assert.equal(await reportSection.getByRole("table").count(), 0, "Blank event option closes the report");
  await eventSelect.selectOption("100_FR_SCY");
  const hundredFree = page.getByRole("table", { name: /100 (free|Free|Freestyle).*SCY results/ });
  await hundredFree.waitFor();
  assert.deepEqual(await hundredFree.locator("tbody tr").evaluateAll(rows => rows.map(row => row.dataset.raceId)), ["history-100-added", "avery-100"], "Event swims sort by result time even when the faster swim added time");
  await athleteSelect.selectOption("avery-history");
  await page.getByRole("table", { name: "Avery History races", exact: true }).waitFor();
  assert.equal(await eventSelect.inputValue(), "");
  assert.equal(await hundredFree.count(), 0, "Athlete dropdown selection replaces the event report");
  assert.equal(await historySearch.inputValue(), "Avery History");
  assert.equal(new URL(page.url()).searchParams.get("q"), "Avery History");
  assert.equal(new URL(page.url()).searchParams.has("raceEvent"), false);
  await athleteSelect.selectOption("");
  await eventually(async () => await reportSection.getByRole("table").count() === 0, "Blank athlete option did not close the report");
  assert.equal(new URL(page.url()).searchParams.has("athlete"), false);
  const legacyBoth = new URL(historyUrl);
  legacyBoth.searchParams.set("raceEvent", "50_FR_SCY");
  await page.goto(legacyBoth.toString());
  await historicalRaces.waitFor();
  assert.equal(await eventRaces.count(), 0, "Legacy URLs with both selections give the athlete report precedence");
  assert.equal(await reportSection.getByRole("table").count(), 1);
  await eventSelect.selectOption("50_FR_SCY");
  await eventRaces.waitFor();
  assert.equal(await historicalRaces.count(), 0);
  assert.equal(new URL(page.url()).searchParams.has("athlete"), false);
  await historySearch.fill("History");
  await openHistoryReport.click();
  await historicalRaces.waitFor();
  assert.equal(await eventRaces.count(), 0, "Search selection also replaces an event report");
  assert.equal(await eventSelect.inputValue(), "");
  assert.equal(new URL(page.url()).searchParams.has("raceEvent"), false);
  await eventSelect.selectOption("50_FR_SCY");
  await eventRaces.waitFor();

  const rankBreakdown = page.getByRole("region", { name: "Rank breakdown", exact: true });
  const rankFilters = page.getByRole("group", { name: "Filter swims by rank", exact: true });
  const rankResults = page.getByRole("table", { name: "Rank results", exact: true });
  const silver = rankFilters.getByRole("button", { name: /^Silver\b/ });
  const gold = rankFilters.getByRole("button", { name: /^Gold\b/ });
  const unranked = rankFilters.getByRole("button", { name: /^Unranked\b/ });
  assert.equal(await silver.getAttribute("aria-pressed"), "true", "Rank results default to the highest achieved rank");
  const barsBox = await firstCompletions.boundingBox();
  const chipsBox = await rankFilters.boundingBox();
  assert.ok(chipsBox.width > 760 && Math.abs(barsBox.width - chipsBox.width) < 1, "Rank bars fill the breakdown panel");
  assert.match(await rankFilters.getByRole("button").first().innerText(), /^Unranked/);
  assert.equal(await rankFilters.getByRole("button", { name: /^All ranks/ }).count(), 0, "Rank browsing never combines all ranks");
  assert.ok(await gold.isDisabled(), "Ranks with no swims should be disabled");
  assert.deepEqual(await rankResults.locator("tbody tr").evaluateAll(rows => rows.map(row => row.dataset.raceId).sort()), ["avery-100", "avery-50", "blake-200", "history-50-prelim"]);
  const silverText = await rankResults.innerText();
  for (const value of ["Avery History", "Blake History", "History Swimmer", "100 free", "200 free", "50 free"]) assert.ok(silverText.toLowerCase().includes(value.toLowerCase()), `Missing rank-filtered context: ${value}`);
  await rankFilters.getByRole("button", { name: /^Bronze\b/ }).click();
  assert.deepEqual(await rankResults.locator("tbody tr").evaluateAll(rows => rows.map(row => row.dataset.raceId).sort()), ["history-100-added", "history-50-final"]);
  await unranked.click();
  assert.deepEqual(await rankResults.locator("tbody tr").evaluateAll(rows => rows.map(row => row.dataset.raceId).sort()), ["history-100-dq", "history-200-first"]);
  await page.screenshot({ path: join(output, "history-ranks-desktop.png"), fullPage: true, animations: "disabled" });

  await page.setViewportSize({ width: 390, height: 844 });
  await assertNoOverflow();
  await assertSharedReportLayout();
  await assertEqualFeatureRows();
  assert.ok(await eventRaces.locator("..").evaluate(element => element.clientWidth > 0 && ["auto", "scroll"].includes(getComputedStyle(element).overflowX)), "Narrow event results remain scrollable inside their panel");
  const mobileEventScroll = eventRaces.locator("..");
  await mobileEventScroll.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const scrollBox = await mobileEventScroll.boundingBox();
  const finalResultBox = await eventRaces.locator('[data-race-id="history-50-prelim"] td').last().boundingBox();
  assert.ok(finalResultBox.x >= scrollBox.x && finalResultBox.x + finalResultBox.width <= scrollBox.x + scrollBox.width + 2, "Horizontal scrolling reveals the complete final result column");
  await mobileEventScroll.evaluate(element => { element.scrollLeft = 0; });
  assert.ok(await eventRaces.locator('[data-race-id="history-50-prelim"]').getByRole("img", { name: /Silver rank/ }).isVisible(), "Event ranks remain visible on mobile");
  await page.screenshot({ path: join(output, "history-events-mobile.png"), fullPage: true, animations: "disabled" });
  await athleteSelect.selectOption("historic-athlete");
  await historicalRaces.waitFor();
  await assertSharedReportLayout();
  assert.equal(await eventRaces.count(), 0);
  await assertNoOverflow();
  assert.ok(await historicalRaces.locator("..").evaluate(element => element.scrollWidth <= element.clientWidth), "Core athlete comparison columns should fit on mobile");
  assert.ok(await historicalRaces.locator('[data-race-id="history-50-prelim"]').getByRole("img", { name: /Silver rank/ }).isVisible(), "Race ranks remain visible on mobile");
  await page.screenshot({ path: join(output, "history-mobile.png"), fullPage: true, animations: "disabled" });

  await chooseMeet("Synthetic December Meet");
  await page.getByRole("heading", { name: "Synthetic December Meet", exact: true }).waitFor();
  for (const title of ["Most improved athletes", "Biggest time drops", "Athlete highlights"]) {
    const section = page.getByRole("heading", { name: title, exact: true }).locator("xpath=ancestor::section[1]");
    assert.equal(await section.locator("ol > li").count(), 5, `${title} remains capped at five entries`);
    assert.equal(await section.getByRole("button").count(), 0, "Featured cards have no expansion controls");
  }
  await assertEqualFeatureRows();
  assert.equal(await silver.getAttribute("aria-pressed"), "true", "Switching meets resets rank selection to the highest achieved rank");
  assert.equal(await firstCompletions.getAttribute("data-first-completions"), "1");
  assert.equal(await rankResults.locator("tbody tr").count(), 10, "Large rank groups start with ten results");
  const showAllRankResults = rankBreakdown.getByRole("button", { name: /^Show all/ });
  await showAllRankResults.click();
  assert.equal(await rankResults.locator("tbody tr").count(), 17, "Show all reveals every result in the selected rank");
  await unranked.click();
  assert.equal(await rankResults.locator("tbody tr").count(), 2);
  await silver.click();
  assert.equal(await rankResults.locator("tbody tr").count(), 10, "Changing rank resets the result limit to ten");
  await showAllRankResults.click();
  await page.screenshot({ path: join(output, "history-ranks-expanded-mobile.png"), fullPage: true, animations: "disabled" });
  await assertNoOverflow();
  await page.screenshot({ path: join(output, "history-featured-mobile.png"), fullPage: true, animations: "disabled" });
  await page.goto(shared);
  await comparisons.waitFor();
  await assertNoOverflow();
  await captureReport("report-mobile.png");
  await fiftySummary.click();
  assert.equal(await fifty.getByRole("link", { name: "Synthetic source meet" }).count(), 2);
  await assertNoOverflow();
  await captureReport("report-source-mobile.png");
  await fiftySummary.click();
  await selector.getByRole("button", { name: "Jump to today" }).click();
  await assertNoOverflow();
  await page.screenshot({ path: join(output, "timeline-mobile.png"), fullPage: true, animations: "disabled" });
  await page.goto(base + "/tools/team");
  await page.getByRole("heading", { name: "Rank Counts", exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: /Meet Breakdown|Ranks added/ }).count(), 0);
  assert.equal(await page.getByRole("combobox", { name: "Meet", exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedBackend, []);
  await writeFile(join(output, "verification.json"), JSON.stringify({ status: "passed", synthetic: true, checks: ["default meet URL without generation", "inline sticky meet timeline, wheel scrolling, paging, and jump to today", "generation failure and retry", "SCY and LCM graphs, expandable data, sources and percentage ordering", "fixed 5% and contextual close chips in Qualified", "already-in close filter and copied reports", "URL reload and Back/Forward restore filters, athlete and meet", "baseline and result rank icons in compact event rows", "past meet athlete counts, drops, baselines and positive drop totals", "event groups across ages and genders with best-per-swimmer averages", "search-select athlete report and event URLs with browser navigation", "shared native selectors with mutually exclusive athlete and event reports", "permanent top-five cards with equal row heights", "dropdown and search selection, blank options, and legacy URL precedence", "search-first standalone athlete reports", "full-width rank bars and highest-rank default filtering with ten-result limits and Show all", "first-completion chart count", "past meet breakdown moved from Team", "desktop and mobile overflow"], requests, screenshots: ["qualified-desktop.png", "qualified-dark.png", "timeline-desktop.png", "report-desktop.png", "history-desktop.png", "history-mobile.png", "history-events-desktop.png", "history-events-mobile.png", "history-ranks-desktop.png", "history-featured-mobile.png", "history-ranks-expanded-mobile.png", "report-mobile.png", "report-source-mobile.png", "timeline-mobile.png"] }, null, 2));
  console.log(`Verified Coach timeline, SCY/LCM comparisons, close filters, shareable URLs, browser navigation, and moved past breakdowns. Evidence: ${output}`);
} catch (error) {
  await writeFile(join(output, "verification.json"), JSON.stringify({ status: "failed", synthetic: true, error: String(error) }, null, 2));
  if (page) await page.screenshot({ path: join(output, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  dev.kill("SIGTERM");
  await writeFile(join(output, "server.log"), serverLog);
  backend.closeAllConnections();
  await new Promise(done => backend.close(done));
}
