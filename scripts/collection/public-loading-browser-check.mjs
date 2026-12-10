import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { artifactPath } from "../verification-artifacts.mjs";

// Read-only verification against a local production build. The proxy sends the
// real Next HTML shell, then holds its actual completion segment until measured.
// No component is recreated and no database data is modified.
const upstream = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3017";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(upstream).hostname));
let held;
const proxyErrors = [];
const proxy = createServer(async (request, response) => {
  try {
    const result = await fetch(new URL(request.url, upstream), {
      headers: {
        accept: request.headers.accept ?? "*/*",
        "user-agent": request.headers["user-agent"] ?? "Public layout browser check",
      },
    });
    response.statusCode = result.status;
    for (const [key, value] of result.headers) {
      if (!["content-length", "content-encoding", "transfer-encoding"].includes(key)) response.setHeader(key, value);
    }
    const gate = held;
    if (gate && request.url === gate.path && result.headers.get("content-type")?.includes("text/html")) {
      held = undefined;
      const html = await result.text();
      // Route-prefetch shells cannot know the query yet. For Records, hold the
      // explicit URL-aware data-wait fallback after that brief generic shell.
      const requestedView = new URL(gate.path, upstream).searchParams.get("view") ?? "club";
      const marker = gate.marker === "public-records"
        ? html.search(new RegExp(`data-loading-skeleton="public-records"[^>]*data-records-view="${requestedView}"[^>]*data-records-loading-stage="data"`))
        : html.indexOf(`data-loading-skeleton="${gate.marker}"`);
      assert.ok(marker >= 0, `${gate.path} emits its real loading skeleton in the server response`);
      const completion = html.indexOf('<div hidden id="S:', marker);
      assert.ok(completion > marker, `${gate.path} streams a completion after its loading shell`);
      response.write(html.slice(0, completion));
      await gate.ready;
      response.end(html.slice(completion));
    } else response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    proxyErrors.push(error.message);
    if (!response.headersSent) response.statusCode = 502;
    response.end("Local verification proxy could not load this page.");
  }
});
await new Promise((resolve, reject) => {
  proxy.once("error", reject);
  proxy.listen(0, "127.0.0.1", resolve);
});
const base = `http://127.0.0.1:${proxy.address().port}`;
const browser = await chromium.launch({ headless: true });
const errors = [];
const artifacts = [];
const measurements = [];
function hold(path, marker) {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  held = { path, marker, ready };
  return release;
}
async function rectangle(locator) {
  return locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
}
function aligned(before, after, keys, label, tolerance = 1) {
  for (const key of keys) {
    assert.ok(Math.abs(before[key] - after[key]) <= tolerance,
      `${label} ${key} stays aligned (${before[key]} to ${after[key]})`);
  }
}
async function screenshot(page, name) {
  const path = artifactPath(`public-loading/${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none; }" });
  artifacts.push(path);
}
async function noOverflow(page, label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label} does not overflow`);
}
function contentAnchor(root, marker, width) {
  if (marker === "public-records") return root.locator("tbody tr").first();
  if (width <= 800) return root.locator('[class*="mobilePicker"]').first();
  return root.locator('[class*="monthGrid"]').first().locator(":scope > div").nth(7);
}
async function streamed(context, path, marker, loadedSelector, width) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  const release = hold(path, marker);
  try {
    await page.goto(base + path, { waitUntil: "commit" });
    const stage = marker === "public-records" ? '[data-records-loading-stage="data"]' : "";
    const skeleton = page.locator(`[data-loading-skeleton="${marker}"]${stage}:visible`).first();
    await skeleton.waitFor();
    const requestedView = new URL(path, base).searchParams.get("view") ?? "club";
    if (marker === "public-records")
      assert.equal(await skeleton.getAttribute("data-records-view"), requestedView, "Records skeleton reflects the shared URL view");
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page, `${path} loading at ${width}px`);
    assert.equal(await skeleton.evaluate((element) => element.getAnimations({ subtree: true }).length), 0, "Reduced-motion skeleton does not animate");
    const bounds = await rectangle(skeleton);
    const controls = marker === "public-records"
      ? skeleton.locator("[data-records-filter-skeleton]")
      : skeleton.locator('[class*="toolbar"]').first();
    const controlBounds = await rectangle(controls);
    const anchorBounds = await rectangle(contentAnchor(skeleton, marker, width));
    const name = `${marker}-${width}${path.includes("?") ? `-${requestedView}` : ""}`;
    await screenshot(page, `${name}-loading`);
    release();
    const loaded = page.locator(loadedSelector).first();
    await loaded.waitFor();
    await skeleton.waitFor({ state: "hidden" });
    const loadedControls = marker === "public-records"
      ? loaded.getByRole("region", { name: "Records filters", exact: true })
      : loaded.locator('[class*="toolbar"]').first();
    const finalBounds = await rectangle(loaded);
    const finalControls = await rectangle(loadedControls);
    const finalAnchor = await rectangle(contentAnchor(loaded, marker, width));
    aligned(bounds, finalBounds, ["x", "y", "width"], `${path} container`);
    aligned(controlBounds, finalControls, ["x", "y", "width", "height"], `${path} controls`);
    aligned(anchorBounds, finalAnchor, ["x", "y", "width"], `${path} first content anchor`);
    if (marker === "public-records")
      aligned(anchorBounds, finalAnchor, ["height"], `${path} first content anchor`);
    await noOverflow(page, `${path} loaded at ${width}px`);
    await screenshot(page, `${name}-loaded`);
    const calendarRows = marker === "schedule" && width > 800
      ? await loaded.locator('[class*="monthGrid"]').first().evaluate((element) => {
        const days = [...element.children].slice(7);
        return Array.from({ length: days.length / 7 }, (_, row) => {
          const week = days.slice(row * 7, row * 7 + 7);
          return { height: week[0].getBoundingClientRect().height, groups: week.map((day) => day.querySelectorAll('[class*="eventRow"]').length) };
        });
      }) : undefined;
    measurements.push({ path, width, loading: bounds, loaded: finalBounds, controls: controlBounds, loadingAnchor: anchorBounds, loadedAnchor: finalAnchor, calendarRows });
    return page;
  } catch (error) {
    release();
    throw error;
  }
}

try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: "reduce", colorScheme: width === 390 ? "dark" : "light" });
    const records = await streamed(context, "/records", "public-records", "[data-public-records]", width);
    const recordControls = records.getByRole("region", { name: "Records filters", exact: true });
    const recordBounds = await rectangle(recordControls);
    const recordStyle = await recordControls.evaluate((element) => {
      const css = getComputedStyle(element);
      return { borderRadius: css.borderRadius, backgroundColor: css.backgroundColor, borderColor: css.borderColor };
    });
    const recordCourseStyle = await recordControls.getByRole("button", { name: "Course: SCY", exact: true }).evaluate((element) => {
      const text = element.children[1];
      return { height: element.getBoundingClientRect().height, fontSize: getComputedStyle(text).fontSize, fontWeight: getComputedStyle(text).fontWeight };
    });
    const standards = await context.newPage();
    standards.on("pageerror", (error) => errors.push(error.message));
    await standards.goto(base + "/standards");
    const standardControls = standards.getByRole("region", { name: "Time standards filters", exact: true });
    await standardControls.waitFor();
    aligned(recordBounds, await rectangle(standardControls), ["x", "width"], `Standards and Records at ${width}px`);
    assert.deepEqual(await standardControls.evaluate((element) => {
      const css = getComputedStyle(element);
      return { borderRadius: css.borderRadius, backgroundColor: css.backgroundColor, borderColor: css.borderColor };
    }), recordStyle, "Standards and Records share filter surface styling");
    const course = standardControls.getByRole("button", { name: /^Course:/ });
    assert.deepEqual(await course.evaluate((element) => {
      const text = element.children[1];
      return { height: element.getBoundingClientRect().height, fontSize: getComputedStyle(text).fontSize, fontWeight: getComputedStyle(text).fontWeight };
    }), recordCourseStyle, "Standards and Records share filter sizing and typography");
    await course.click();
    const menu = standardControls.getByRole("group", { name: "Course options", exact: true });
    await menu.waitFor();
    const menuBounds = await rectangle(menu);
    assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= width + 1, "Standards dropdown stays inside viewport");
    await course.press("Escape");
    await noOverflow(standards, `Standards ${width}px`);
    await screenshot(standards, `standards-${width}`);
    await streamed(context, "/schedule", "schedule", 'section[aria-label="Team calendar"][aria-busy="false"]', width);
    await context.close();
  }

  const shared = await browser.newContext({ viewport: { width: 390, height: 1000 }, reducedMotion: "reduce" });
  for (const path of ["/records?view=hall-of-fame", "/records?view=masters&course=SCM&age=120-159&type=mixed"])
    await streamed(shared, path, "public-records", "[data-public-records]", 390);
  await shared.close();

  // Hold actual adjacent-month API responses to exercise an uncached client transition.
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  let releaseMonths;
  const months = new Promise((resolve) => { releaseMonths = resolve; });
  await context.route("**/api/calendar?*", async (route) => {
    const response = await route.fetch();
    await months;
    await route.fulfill({ response });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/schedule");
  const calendar = page.locator('section[aria-label="Team calendar"]');
  await calendar.locator('[class*="toolbar"]').first().waitFor();
  const before = await rectangle(calendar.locator('[class*="toolbar"]').first());
  await calendar.getByRole("button", { name: "Next month", exact: true }).click();
  await page.locator('[data-loading-skeleton="schedule-month"]:visible').waitFor();
  aligned(before, await rectangle(calendar.locator('[class*="toolbar"]').first()), ["x", "y", "width", "height"], "Calendar month transition toolbar");
  await screenshot(page, "schedule-month-transition");
  releaseMonths();
  await page.locator('section[aria-label="Team calendar"][aria-busy="false"]').waitFor();
  await context.unrouteAll({ behavior: "wait" });
  await context.close();
  assert.deepEqual(proxyErrors, []);
  assert.deepEqual(errors, [], "No runtime or hydration errors");
  console.log(JSON.stringify({ checks: "Actual streamed Records/Schedule skeletons, matching control geometry, Standards/Records visual cohesion, mobile menus, reduced motion, and uncached month transition passed", measurements, artifacts }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ measurements, artifacts }, null, 2));
  throw error;
} finally {
  await browser.close();
  proxy.closeAllConnections();
  await new Promise((resolve) => proxy.close(resolve));
}
