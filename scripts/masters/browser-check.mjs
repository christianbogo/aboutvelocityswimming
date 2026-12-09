import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.VELOCITY_TEST_URL ?? "http://127.0.0.1:3001";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/auth/v1/**", (route) => {
    assert.ok(
      ["127.0.0.1", "localhost"].includes(
        new URL(route.request().url()).hostname,
      ),
    );
    return route.continue();
  });
  const signedOut = await page.request.get(
    base + "/api/masters?view=records_board",
  );
  assert.equal(signedOut.status(), 401);
  await page.goto(base + "/login");
  await page.getByRole("button", { name: /password/i }).click();
  await page.locator("input[type=email]").fill("family-a@example.test");
  await page.locator("input[type=password]").fill("Velocity-local-test-2026!");
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/tools");

  const live = await page.request.get(base + "/api/masters?view=records_board");
  assert.equal(live.status(), 200);
  const board = await live.json();
  assert.ok(Array.isArray(board.races));
  assert.ok(board.races.every((race) => race.team === "velocity-masters"));
  assert.ok(
    !Object.keys(board.records).some((key) => /:(?:8&U|13-14|19&O):/.test(key)),
  );
  const bad = await page.request.get(
    base +
      "/api/masters?view=rankings&course=SCY&ageGroup=13-14&event=100_FR&gender=F&relay=false",
  );
  assert.equal(bad.status(), 400);

  const swim = {
    id: "masters-fixture",
    athleteId: "usms-fixture",
    athleteName: "Masters Fixture",
    team: "velocity-masters",
    gender: "F",
    ageAtSwim: 29,
    date: "2026-06-19",
    datePrecision: "meet",
    meetStartDate: "2026-06-19",
    meetEndDate: "2026-06-21",
    course: "SCM",
    event: "100_FR",
    time: 61000,
    status: "OK",
    official: true,
    relay: false,
    meet: "Masters fixture meet",
  };
  const relay = {
    ...swim,
    id: "mixed-fixture",
    event: "200_FR-R",
    gender: "X",
    relay: true,
    relayAgeGroup: "120-159",
    members: [{ leg: 1, name: "Mixed Teammate" }],
  };
  await page.route("**/api/masters?*", (route) => {
    const rankings =
      new URL(route.request().url()).searchParams.get("view") === "rankings";
    return route.fulfill({
      json: {
        races: rankings ? [swim] : [swim, relay],
        records: {
          "SCM:25-29:100_FR:F": [swim.id],
          "SCM:120-159:200_FR-R:X": [relay.id],
        },
        recordsUpdatedAt: "2026-12-08T18:00:00Z",
        expiresAt: Date.now() + 60_000,
      },
    });
  });
  await page.goto(base + "/tools/masters");
  const records = page.getByRole("region", {
    name: "Masters records",
    exact: true,
  });
  await records
    .getByRole("button", { name: "SCM 25-29 records", exact: true })
    .click();
  const record = records.getByRole("button", {
    name: "View women 25-29 SCM 100 FR rankings",
    exact: true,
  });
  await record.waitFor();
  await record.click();
  await page.getByRole("region", { name: "Masters performances" }).waitFor();
  await page
    .getByRole("cell", { name: "Masters Fixture", exact: true })
    .waitFor();
  assert.match(await page.locator("main").innerText(), /Jun 19.*21, 2026/);
  assert.equal(await page.locator('main a[href*="my-times"]').count(), 0);
  await page.getByRole("button", { name: "Back to Masters records" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  // Remount the responsive shell so the screenshot is not mid-sidebar transition.
  await page.reload();
  await record.waitFor({ state: "visible" });
  assert.equal(
    await records.getByRole("button", { name: "SCY", exact: true }).isVisible(),
    true,
  );
  assert.equal(
    await records.getByRole("button", { name: "SCM", exact: true }).isVisible(),
    true,
  );
  await records
    .getByRole("button", { name: "Mixed relays", exact: true })
    .click();
  await records
    .getByRole("button", { name: "SCM 120-159 records", exact: true })
    .click();
  await records
    .getByRole("button", {
      name: "View mixed 120-159 SCM 200 FR-R rankings",
      exact: true,
    })
    .waitFor({ state: "visible" });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.screenshot({
    path: "/tmp/velocity-masters-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await records
    .getByRole("button", {
      name: "View mixed 120-159 SCM 200 FR-R rankings",
      exact: true,
    })
    .waitFor({ state: "visible" });
  await page.screenshot({
    path: "/tmp/velocity-masters-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  assert.deepEqual(errors, []);
  console.log(
    `Masters browser checks passed; real board ${board.races.length} race rows, desktop/mobile and mixed relays verified.`,
  );
} finally {
  await browser.close();
}
