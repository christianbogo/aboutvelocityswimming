import assert from "node:assert/strict";
import { chromium } from "playwright";

// Read-only: the local app may use seeded local data or the configured public
// boards. Browsers must never query records or Supabase directly.
const base = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3001";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  const dataRequests = [];
  const filterNavigations = [];
  let trackFilterNavigations = false;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/\/api\/(?:times|masters)|\/rest\/v1\//.test(request.url())) dataRequests.push(request.url());
    const url = new URL(request.url());
    if (trackFilterNavigations && url.pathname === "/records" &&
      (request.isNavigationRequest() || request.headers().rsc === "1" || url.searchParams.has("_rsc"))) {
      filterNavigations.push(request.url());
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem("velocity:times:records-selection:v1", JSON.stringify({ course: "LCM", ageGroup: "11-12", mobileGender: "M" }));
  });
  const response = await page.goto(base + "/records");
  assert.equal(response.status(), 200);
  await page.locator("[data-public-records]:visible").waitFor();
  assert.equal(await page.getByRole("heading", { name: "Team records", exact: true }).count(), 0);
  assert.equal(await page.getByText("Celebrating the swims that set the standard.", { exact: true }).count(), 0);
  assert.equal(await page.getByText("A dash means no record is available for that event.", { exact: true }).count(), 0);
  const filters = page.getByRole("region", { name: "Records filters", exact: true });
  const college = filters.getByRole("switch", { name: "Include College", exact: true });
  const trigger = (label) => filters.getByRole("button", { name: new RegExp(`^${label}: `) });
  const options = (label) => filters.getByRole("group", { name: `${label} options`, exact: true });
  async function choose(label, value) {
    await trigger(label).click();
    await options(label).getByRole("button", { name: value, exact: true }).click();
    await options(label).waitFor({ state: "hidden" });
    // A closing menu can leave the pointer over another filter, opening its
    // hover menu. Park outside the panel before the next interaction or resize.
    await page.mouse.move(0, 0);
  }
  async function selected(label, value) {
    await filters.getByRole("button", { name: `${label}: ${value}`, exact: true }).waitFor();
  }
  async function dimensions() {
    return filters.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const slots = [...element.querySelectorAll("button[aria-expanded]")]
        .filter((button) => button.getBoundingClientRect().width > 0)
        .map((button) => {
          const rect = button.getBoundingClientRect();
          return [rect.x - bounds.x, rect.y - bounds.y, rect.width, rect.height].map(Math.round);
        });
      return { width: Math.round(bounds.width), height: Math.round(bounds.height), slots };
    });
  }
  async function disabled(label) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    assert.equal(await trigger(label).isDisabled(), true, `${label} is unavailable but remains visible`);
    await trigger(label).hover();
    assert.equal(await options(label).count(), 0, `${label} cannot open on hover`);
    await trigger(label).dispatchEvent("keydown", { key: "ArrowDown" });
    assert.equal(await options(label).count(), 0, `${label} cannot open with the keyboard`);
  }
  function urlSelection() {
    return Object.fromEntries(new URL(page.url()).searchParams);
  }
  await filters.waitFor();
  trackFilterNavigations = true;
  await selected("View", "USA Swimming");
  await selected("Course", "SCY");
  await selected("Age group", "13–14");
  await selected("Record type", "All records");
  await disabled("Record type");
  const desktopDimensions = await dimensions();
  assert.equal(desktopDimensions.slots.length, 4);
  assert.equal(await trigger("Gender").count(), 0, "Desktop displays both genders without a redundant filter");
  assert.equal(await college.isChecked(), false);
  await choose("Age group", "Open");
  await college.press("Space");
  assert.equal(await college.isChecked(), true);
  await page.getByRole("region", { name: "SCY Open record table", exact: true }).waitFor();
  assert.equal(urlSelection().age, "Open");
  await trigger("Course").focus();
  await trigger("Course").press("ArrowDown");
  await options("Course").waitFor();
  assert.equal(await options("Course").getByRole("button").count(), 2);
  await trigger("Course").press("Escape");
  assert.equal(await trigger("Course").getAttribute("aria-expanded"), "false");
  assert.ok(await trigger("Course").evaluate((element) => element === document.activeElement));
  await choose("Age group", "11–12");
  await page.getByRole("region", { name: "SCY 11–12 record table", exact: true }).waitFor();
  await choose("Course", "Long course meters");
  await page.getByRole("region", { name: "LCM 11–12 record table", exact: true }).waitFor();
  assert.deepEqual(urlSelection(), { view: "club", course: "LCM", age: "11-12", gender: "F" });
  const clubShareUrl = page.url();
  await choose("Course", "Short course yards");
  await page.goBack();
  await selected("Course", "LCM");
  await selected("Age group", "11–12");
  assert.equal(page.url(), clubShareUrl);
  await page.goForward();
  await selected("Course", "SCY");
  await page.screenshot({ path: "/private/tmp/velocity-records-desktop.png", fullPage: true, animations: "disabled" });

  await choose("View", "US Masters");
  assert.equal(await college.count(), 0);
  await page.getByRole("region", { name: "Masters records", exact: true }).waitFor();
  await selected("Course", "SCY");
  await selected("Age group", "18-24");
  await selected("Masters group", "VS Masters");
  const mastersDesktopDimensions = await dimensions();
  assert.equal(mastersDesktopDimensions.slots.length, 5);
  await choose("Masters group", "Wenatchee Valley Masters");
  assert.equal(urlSelection().group, "wenatchee");
  const wenatcheeShareUrl = page.url();
  await choose("Masters group", "All Wenatchee Masters");
  assert.equal(urlSelection().group, "all");
  await page.goBack();
  await selected("Masters group", "Wenatchee Valley Masters");
  await page.goForward();
  await selected("Masters group", "All Wenatchee Masters");
  await choose("Masters group", "VS Masters");
  await trigger("Course").click();
  assert.equal(await options("Course").getByRole("button").count(), 3);
  await options("Course").getByRole("button", { name: "Short course meters", exact: true }).click();
  await choose("Age group", "25-29");
  await page.getByRole("region", { name: "SCM 25-29 record table", exact: true }).waitFor();
  await choose("Record type", "Mixed relays");
  await selected("Relay age group", "72-99");
  await choose("Relay age group", "120-159");
  await page.getByRole("region", { name: "SCM 120-159 record table", exact: true }).waitFor();
  assert.deepEqual(urlSelection(), { view: "masters", course: "SCM", age: "120-159", gender: "F", type: "mixed", group: "vs" });
  const mastersShareUrl = page.url();
  assert.deepEqual(await dimensions(), mastersDesktopDimensions, "Mixed relays retain the desktop filter geometry");
  await choose("Course", "Short course yards");
  await selected("Relay age group", "18+");
  await choose("Course", "Long course meters");
  await selected("Relay age group", "72-99");
  await choose("Relay age group", "120-159");
  assert.equal(await page.locator('main a[href^="/tools/"]').count(), 0);

  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Masters mixed relays fit ${width}px`);
    assert.ok(await trigger("Relay age group").evaluate((element) => element.getBoundingClientRect().height >= 44), "Filter labels and values have a generous touch target");
    await trigger("Relay age group").click();
    const menu = await options("Relay age group").boundingBox();
    assert.ok(menu && menu.x >= 0 && menu.x + menu.width <= width + 1, `Age menu stays within ${width}px`);
    await options("Relay age group").getByRole("button", { name: "120-159", exact: true }).click();
    await page.mouse.move(0, 0);
    await trigger("Masters group").click();
    const groupMenu = await options("Masters group").boundingBox();
    assert.ok(groupMenu && groupMenu.x >= 0 && groupMenu.x + groupMenu.width <= width + 1, `Masters group menu stays within ${width}px`);
    await options("Masters group").getByRole("button", { name: "Wenatchee Valley Masters", exact: true }).click();
    await page.mouse.move(0, 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Wenatchee Masters fits ${width}px`);
    await choose("Masters group", "VS Masters");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const mastersMobileDimensions = await dimensions();
  assert.equal(mastersMobileDimensions.slots.length, 6);
  await disabled("Gender");
  await page.screenshot({ path: "/private/tmp/velocity-masters-mobile.png", fullPage: true, animations: "disabled" });
  await choose("Record type", "Individual");
  await selected("Age group", "18-24");
  assert.deepEqual(await dimensions(), mastersMobileDimensions, "Mixed and individual Masters keep the same mobile filter geometry");
  await choose("Gender", "Men");
  await choose("View", "USA Swimming");
  await selected("Course", "SCY");
  await selected("Age group", "11–12");
  await choose("Gender", "Boys");
  assert.equal(urlSelection().gender, "M");
  const mobileDimensions = await dimensions();
  assert.equal(mobileDimensions.slots.length, 5, "USA Swimming keeps all mobile filter sections");
  assert.equal(await college.isChecked(), true);
  await page.screenshot({ path: "/private/tmp/velocity-records-mobile.png", fullPage: true, animations: "disabled" });
  await trigger("Age group").click();
  await page.screenshot({ path: "/private/tmp/velocity-records-filters-mobile.png", fullPage: false, animations: "disabled" });
  await trigger("Age group").press("Escape");
  await page.getByRole("radio", { name: "Use dark color theme", exact: true }).check();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "/private/tmp/velocity-records-mobile-dark.png", fullPage: true, animations: "disabled" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  await choose("View", "Hall of Fame");
  await selected("View", "Hall of Fame");
  assert.equal(await college.isChecked(), true);
  await college.click();
  assert.equal(await college.isChecked(), false);
  for (const label of ["Course", "Age group", "Record type", "Gender"]) await disabled(label);
  await selected("Course", "All courses");
  await selected("Age group", "All ages");
  await selected("Record type", "All records");
  assert.deepEqual(urlSelection(), { view: "hall-of-fame" });
  assert.deepEqual(await dimensions(), mobileDimensions, "Hall of Fame keeps the same mobile filter geometry");
  assert.equal(await page.getByRole("heading", { name: "Hall of Fame", exact: true }).count(), 0);
  assert.equal(await page.getByText("Top 10, including ties, by appearances in Velocity’s current records.", { exact: true }).count(), 0);
  assert.equal(await page.getByText("All courses and age groups. Individual and relay records count once per athlete in each record category.", { exact: true }).count(), 0);
  const leaderboardNames = ["USA Swimming women", "USA Swimming men", "US Masters women", "US Masters men"];
  for (const name of leaderboardNames) {
    const table = page.getByRole("table", { name, exact: true });
    await table.waitFor();
    assert.ok(await table.getByRole("row").count() > 1, `${name} contains ranked record holders`);
  }
  assert.equal(await page.getByRole("table").count(), 4);
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Hall of Fame fits ${width}px`);
    for (const name of leaderboardNames) {
      const bounds = await page.getByRole("table", { name, exact: true }).boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `${name} stays within ${width}px`);
    }
    if (width === 1440) assert.deepEqual(await dimensions(), desktopDimensions, "Hall of Fame retains all four desktop filter sections");
    if (width !== 320) await page.screenshot({ path: `/private/tmp/velocity-records-hall-of-fame-${width}.png`, fullPage: true, animations: "disabled" });
  }
  await choose("View", "USA Swimming");
  await selected("Course", "SCY");
  await selected("Age group", "11–12");
  await choose("View", "US Masters");
  await selected("Course", "LCM");
  await selected("Age group", "18-24");
  await selected("Masters group", "VS Masters");
  assert.deepEqual(dataRequests, [], "Switching views, including Hall of Fame, and filters performs no browser database/API reads");
  assert.deepEqual(filterNavigations, [], "Filter changes and history navigation do not trigger document or RSC requests");
  trackFilterNavigations = false;

  await page.goto(wenatcheeShareUrl);
  await selected("Masters group", "Wenatchee Valley Masters");
  await page.reload();
  await selected("Masters group", "Wenatchee Valley Masters");
  await page.goto(mastersShareUrl);
  await selected("View", "US Masters");
  await selected("Course", "SCM");
  await selected("Record type", "Mixed relays");
  await selected("Relay age group", "120-159");
  await page.reload();
  await selected("View", "US Masters");
  await selected("Course", "SCM");
  await selected("Relay age group", "120-159");
  await page.getByRole("region", { name: "SCM 120-159 record table", exact: true }).waitFor();
  await page.goto(clubShareUrl);
  await selected("View", "USA Swimming");
  await selected("Course", "LCM");
  await selected("Age group", "11–12");
  await page.goto(base + "/records?view=hall-of-fame");
  await selected("View", "Hall of Fame");
  assert.equal(await page.getByRole("table").count(), 4);

  for (const [from, target] of [["/tools/records", "/records"], ["/tools/masters", "/records?team=masters"], ["/tools/times?view=records", "/records"]]) {
    const redirect = await page.request.get(base + from, { maxRedirects: 0 });
    assert.equal(redirect.status(), 308);
    assert.ok(redirect.headers().location.includes(target));
  }
  await page.goto(base + "/tools/masters");
  await page.getByRole("region", { name: "Masters records", exact: true }).waitFor();
  await selected("View", "US Masters");
  assert.deepEqual(errors, []);
  console.log("Public records passed: three Masters groups, shareable filter URLs, reload and Back/Forward restoration, responsive desktop/mobile filters, disabled controls, four Hall of Fame leaderboards without intro copy, preserved program selections, anonymous access, keyboard dismissal, relay age rules, dark theme, legacy redirects, and zero filter-triggered record or navigation requests.");
} finally {
  await browser.close();
}
