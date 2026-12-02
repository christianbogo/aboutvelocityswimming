import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { artifactPath } from "../verification-artifacts.mjs";
import { individual } from "../../tests/fixtures/results/files.ts";

// Local UI fixtures only. Start Next with VELOCITY_TEST_BUILD=true and a local
// NEXT_PUBLIC_SUPABASE_URL whose port matches VELOCITY_LAYOUT_AUTH_PORT.
const base = process.env.VELOCITY_LAYOUT_URL ?? "http://127.0.0.1:3001";
const authPort = Number(process.env.VELOCITY_LAYOUT_AUTH_PORT ?? 54329);
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "christiancutter02@gmail.com",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};
const expires = Math.floor(Date.now() / 1000) + 3600;
const session = {
  access_token: [
    Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url",
    ),
    Buffer.from(
      JSON.stringify({
        sub: user.id,
        aud: "authenticated",
        role: "authenticated",
        exp: expires,
      }),
    ).toString("base64url"),
    "fixture",
  ].join("."),
  refresh_token: "tools-fixture-refresh-token",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: expires,
  user,
};
const standard = {
  id: "tools-standard",
  name: "2024–2028 USA Swimming Age Group Motivational Standards",
  governingBody: "USA_Swimming",
  category: "motivational",
  standardType: "age-group",
  seasonYears: "2024–2028",
  effectiveDate: "2024-09-01",
  expirationDate: "2028-12-31",
  sourceUrl: "https://example.test/standard",
  cuts: Object.fromEntries(
    ["SCY", "LCM", "SCM"].map((course) => [
      course,
      Object.fromEntries(
        ["F", "M"].map((gender) => [
          gender,
          {
            "13-14": {
              [`100_FR_${course}`]: {
                cutsByTier: ["B", "BB", "A", "AA", "AAA", "AAAA"].map(
                  (tierName, index) => ({
                    tierName,
                    timeMs: 80000 - index * 5000,
                  }),
                ),
              },
            },
          },
        ]),
      ),
    ]),
  ),
};
const authServer = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(
    JSON.stringify(request.url.startsWith("/auth/v1/user") ? user : session),
  );
});
await new Promise((resolve, reject) => {
  authServer.once("error", reject);
  authServer.listen(authPort, "127.0.0.1", resolve);
});
authServer.unref();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
for (const name of ["sb-127-auth-token", "sb-localhost-auth-token"])
  await context.addCookies([
    {
      name,
      value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
      url: base,
      sameSite: "Lax",
    },
  ]);
const page = await context.newPage();
page.setDefaultTimeout(20000);
const errors = [];
const timesQueries = [];
const dataQueries = [];
page.on("pageerror", (error) => errors.push(error.message));
const fulfill = (route, body) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
await context.route("**/*", (route) =>
  ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname)
    ? route.continue()
    : route.abort(),
);
await context.route("**/auth/v1/**", (route) =>
  fulfill(
    route,
    new URL(route.request().url()).pathname.endsWith("/user") ? user : session,
  ),
);
await context.route("**/rest/v1/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  return fulfill(
    route,
    path.endsWith("/standards")
      ? [{ id: standard.id, data: standard }]
      : path.endsWith("/get_account_athletes")
        ? [
            {
              id: "avery",
              name: "Avery Swimmer",
              team_name: "Velocity Swimming",
              is_primary: true,
            },
          ]
        : path.endsWith("/is_staff") || path.endsWith("/is_workshare_staff")
          ? true
          : [],
  );
});
await context.route("**/api/times?**", (route) => {
  const params = new URL(route.request().url()).searchParams;
  timesQueries.push(Object.fromEntries(params));
  const course = params.get("course") ?? "SCY";
  const race = {
    id: `avery-${course}`,
    athleteId: "avery",
    athleteName: "Avery Swimmer",
    date: "2026-11-18",
    event: "100_FR",
    course,
    time: 60000,
    status: "OK",
    round: "F",
    team: "velocity-swimming",
    gender: "F",
    ageAtSwim: 13,
    official: true,
    relay: false,
    meetId: "meet-one",
    meet: "Winter Invitational",
  };
  return fulfill(route, {
    expiresAt: Date.now() + 60000,
    myTimes: {
      period: "all",
      athleteId: "avery",
      ages: [13],
      years: ["2026"],
      latestAge: 13,
      latestAgeGroup: "13-14",
      events: [
        {
          event: "100_FR",
          race,
          rankRace: race,
          allTimeRank: 2,
          allTimeCount: 10,
          rankAgeGroup: "13-14",
          rankGender: "F",
        },
      ],
    },
  });
});
await context.route("**/api/times/comparisons?**", (route) => {
  const params = new URL(route.request().url()).searchParams;
  return fulfill(route, {
    athleteId: params.get("athlete"),
    course: params.get("course"),
    status: "ready",
    updatedAt: "2026-11-18",
    topEvents: [],
    nemeses: [],
  });
});
await context.route("**/api/times/moderation?**", (route) =>
  fulfill(route, { results: [], total: 0 }),
);
await context.route("**/api/times/import", (route) =>
  fulfill(route, {
    outcomes: route
      .request()
      .postDataJSON()
      .rows.map((row) => ({
        filename: row.source.filename,
        line: row.source.line,
        status: row.source.filename === "synthetic.sd3" ? "saved" : "error",
        message:
          row.source.filename === "synthetic.sd3"
            ? "Synthetic saved result"
            : "Synthetic missing identity",
      })),
  }),
);
await context.route("**/api/times/manage?**", (route) => {
  const params = new URL(route.request().url()).searchParams;
  dataQueries.push(Object.fromEntries(params));
  const kind = params.get("kind");
  const data =
    kind === "athlete"
      ? {
          id: "avery",
          name: { first: "Avery", last: "Swimmer" },
          gender: "F",
          status: "active",
          dob: "2013-01-02",
        }
      : kind === "meet"
        ? {
            id: "meet-one",
            name: "Winter Invitational",
            dates: { startDate: "2026-11-18", endDate: "2026-11-20" },
            location: "Wenatchee",
          }
        : kind === "standard"
          ? standard
          : {
              id: "swim-one",
              athleteName: { first: "Avery", last: "Swimmer" },
              relayName: "A",
              eventCode: "100_FR_SCY",
              status: "OK",
              timeMs: 60000,
              meet: { name: "Winter Invitational", date: "2026-11-18" },
            };
  return fulfill(
    route,
    params.has("id")
      ? { id: data.id, data, version: "v1" }
      : { rows: [{ id: data.id, data, version: "v1" }], hasMore: false },
  );
});
async function noOverflow() {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
    "Page must not overflow horizontally",
  );
}
async function screenshot(name) {
  const path = artifactPath(`${name}.png`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  console.log(path);
}
async function mobile() {
  await page.setViewportSize({ width: 390, height: 844 });
  const close = page.getByRole("button", {
    name: "Close navigation sidebar",
    exact: true,
  });
  if (await close.isVisible()) await close.click();
}
try {
  await page.goto(`${base}/tools/my-times`);
  await page
    .getByRole("button", { name: "Course: All", exact: true })
    .waitFor();
  await page.waitForFunction(() =>
    document
      .querySelector("[data-times-page]")
      ?.textContent.includes("Avery Swimmer"),
  );
  await page.getByRole("button", { name: "Course: All", exact: true }).click();
  assert.equal(
    await page
      .getByRole("group", { name: "Course options" })
      .getByRole("button", { name: "All", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  await page.keyboard.press("Escape");
  await screenshot("times-desktop");
  assert.deepEqual(
    [
      ...new Set(
        timesQueries
          .filter((query) => query.view === "my_times")
          .map((query) => query.course),
      ),
    ].sort(),
    ["LCM", "SCM", "SCY"],
  );
  await mobile();
  await noOverflow();
  await screenshot("times-mobile");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto(`${base}/tools/standards`);
    const region = page.getByRole("region", { name: "Standards", exact: true });
    const standardButton = region.getByRole("button", {
      name: "Standard",
      exact: true,
    });
    await standardButton.waitFor();
    const courseButton = region.getByRole("button", { name: /^Course:/ });
    const standardBox = await standardButton.boundingBox();
    const courseBox = await courseButton.boundingBox();
    assert.ok(
      standardBox.y + standardBox.height <= courseBox.y + 1,
      "Standard has its own row above the other filters",
    );
    await courseButton.click();
    await region
      .getByRole("group", { name: "Course options" })
      .getByRole("button", { name: "LCM", exact: true })
      .click();
    await region
      .getByRole("button", { name: "Course: LCM", exact: true })
      .waitFor();
    await noOverflow();
    await screenshot(`standards-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/tools/data`);
  const nav = page.getByRole("navigation", { name: "Data sections" });
  await nav.waitFor();
  await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Data", exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByText("Manage results, swimmers, meets, and time standards.", {
        exact: true,
      })
      .count(),
    0,
  );
  const courseFilter = page.getByLabel(/^Course/);
  assert.equal(await courseFilter.count(), 1);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/times/manage?") &&
        new URL(response.url()).searchParams.get("course") === "LCM",
    ),
    courseFilter.selectOption("LCM"),
  ]);
  assert.equal(dataQueries.at(-1).offset, "0");
  await screenshot("data-results-desktop");
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  assert.equal(await courseFilter.inputValue(), "");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    if (width === 390) await mobile();
    for (const [section, view, filter, value, key] of [
      ["Results", "results", "Result status", "DQ", "status"],
      ["Swimmers", "athletes", "Roster status", "alumni", "status"],
      ["Meets", "meets", "Sanction number", "false", "hasSanction"],
      ["Standards", "standards", "Validity", "expired", "validity"],
    ]) {
      await nav.getByRole("button", { name: section, exact: true }).click();
      await page.waitForURL(
        (url) => (url.searchParams.get("view") ?? "results") === view,
      );
      await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url().includes("/api/times/manage?") &&
            new URL(response.url()).searchParams.get(key) === value,
        ),
        page.getByLabel(new RegExp(`^${filter}`)).selectOption(value),
      ]);
      await noOverflow();
      await screenshot(`data-${section.toLowerCase()}-${width}`);
      if (section === "Swimmers") {
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await page.getByRole("region", { name: "Record editor" }).waitFor();
        await noOverflow();
        await screenshot(`data-editor-${width}`);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      }
    }
    await nav.getByRole("button", { name: "Import File", exact: true }).click();
    await page
      .getByRole("heading", { name: "Import meet results", exact: true })
      .waitFor();
    const fixture = individual();
    const secondFixture = Buffer.from(
      new TextDecoder()
        .decode(fixture.bytes)
        .replaceAll("Synthetic", "Alternate")
        .replaceAll("TEST00000001", "TEST00000002"),
    );
    await page.getByLabel("Result files", { exact: true }).setInputFiles([
      {
        name: fixture.name,
        mimeType: "application/octet-stream",
        buffer: Buffer.from(fixture.bytes),
      },
      {
        name: "synthetic-two.sd3",
        mimeType: "application/octet-stream",
        buffer: secondFixture,
      },
    ]);
    await page
      .getByRole("button", { name: "Import files", exact: true })
      .click();
    await page
      .getByText("Synthetic missing identity", { exact: true })
      .waitFor();
    await page.getByLabel("Show rows", { exact: true }).selectOption("saved");
    await page.getByText("Synthetic saved result", { exact: true }).waitFor();
    assert.equal(
      await page
        .getByText("Synthetic missing identity", { exact: true })
        .count(),
      0,
    );
    await page.getByLabel(/^File/).selectOption("synthetic-two.sd3");
    await page
      .getByText("No import rows match these filters.", { exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Clear filters", exact: true })
      .click();
    await page
      .getByLabel("Search import details", { exact: true })
      .fill("identity");
    assert.equal(
      await page.getByText("Synthetic saved result", { exact: true }).count(),
      0,
    );
    await page
      .getByRole("button", { name: "Clear filters", exact: true })
      .click();
    await noOverflow();
    await screenshot(`data-import-${width}`);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Tools UI passed desktop/mobile rendering, all-course Times default, Standards filter interaction, and Data query forwarding.",
  );
} catch (error) {
  console.error({ errors, dataQueries });
  await screenshot("tools-ui-failure");
  throw error;
} finally {
  await browser.close();
  await new Promise((resolve) => authServer.close(resolve));
}
