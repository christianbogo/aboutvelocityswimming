import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";

// Synthetic backend only. Start an isolated frontend using these same URLs:
// NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54339
// NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture
const base = process.env.VELOCITY_COMPARISONS_URL ?? "http://127.0.0.1:3011";
const authPort = Number(process.env.VELOCITY_COMPARISONS_AUTH_PORT ?? 54339);
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "comparisons-member@example.test",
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
        iat: expires - 3600,
      }),
    ).toString("base64url"),
    "fixture",
  ].join("."),
  refresh_token: "comparison-fixture-refresh",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: expires,
  user,
};
const athlete = {
  id: "comparison-owner",
  name: "Taylor Swimmer",
  team_name: "Velocity Swimming",
  is_primary: true,
};
const events = [
  "100_FR",
  "50_FR",
  "200_FR",
  "500_FR",
  "100_BK",
  "100_BR",
  "100_FL",
  "200_IM",
  "400_IM",
];
const standard = {
  id: "comparison-standard",
  name: "2024–2028 USA Swimming Age Group Motivational Standards",
  governingBody: "USA_Swimming",
  category: "motivational",
  standardType: "age-group",
  effectiveDate: "2024-09-01",
  expirationDate: "2028-12-31",
  sourceUrl: "https://example.test/standards",
  cuts: Object.fromEntries(
    ["SCY", "LCM", "SCM"].map((course) => [
      course,
      {
        F: {
          "13-14": Object.fromEntries(
            events.map((event) => [
              `${event}_${course}`,
              {
                cutsByTier: ["B", "BB", "A", "AA", "AAA", "AAAA"].map(
                  (tierName, index) => ({
                    tierName,
                    timeMs: 90000 - index * 10000,
                  }),
                ),
              },
            ]),
          ),
        },
      },
    ]),
  ),
};
function race(event, course, athleteId = athlete.id) {
  return {
    id: `${athleteId}-${course}-${event}`,
    athleteId,
    athleteName: athleteId === athlete.id ? athlete.name : "Jordan Nearby",
    date: "2026-11-18",
    event,
    course,
    time: 51000,
    status: "OK",
    round: "F",
    team: "velocity-swimming",
    gender: "F",
    ageAtSwim: 13,
    official: true,
    relay: false,
    meetId: "comparison-meet",
    meet: "Autumn Invitational",
  };
}
function snapshot(athleteId, course) {
  const eventCourse = course === "ALL" ? "SCY" : course;
  const topEvents = ["100_FR", "100_BK", "200_IM"].map((event) => ({
    event,
    course: eventCourse,
  }));
  const rivals = [
    ["comparison-jordan", "Jordan Nearby", 92],
    ["comparison-casey", "Casey Rival", 90],
    ["comparison-robin", "Robin West", 88.5],
    ["comparison-sky", "Sky Brown", 82],
    ["comparison-lee", "Lee Hart", 80],
  ];
  return {
    athleteId,
    course,
    status: "ready",
    updatedAt: "2026-12-01T12:00:00Z",
    topEvents,
    nemeses: rivals.map(([id, name, score]) => ({
      athleteId: id,
      name,
      qualityScore: score,
      sharedEvents: 3,
      averageGapPercent: 1.8,
      closestEvent: {
        ...topEvents[0],
        yourTime: 51000,
        theirTime: 51400,
      },
    })),
  };
}
let backendHandler;
const authServer = createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url.startsWith("/rest/v1/rpc/athlete_comparisons")) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const result = await backendHandler(body);
    response.statusCode = result.status;
    response.end(JSON.stringify(result.body));
  } else {
    response.end(
      JSON.stringify(request.url.startsWith("/auth/v1/user") ? user : session),
    );
  }
});
await new Promise((resolve, reject) => {
  authServer.once("error", reject);
  authServer.listen(authPort, "127.0.0.1", resolve);
});
const browser = await chromium.launch({ headless: true });

async function fixture(width) {
  const context = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 900 },
    reducedMotion: "reduce",
  });
  for (const name of ["sb-127-auth-token", "sb-localhost-auth-token"])
    await context.addCookies([
      {
        name,
        value:
          "base64-" +
          Buffer.from(JSON.stringify(session)).toString("base64url"),
        url: base,
        sameSite: "Lax",
      },
    ]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/times/comparisons")
      requests.push(new URL(request.url()));
  });
  let mode = "hold";
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  backendHandler = async ({ athlete_id, selected_course }) => {
    if (mode === "hold") await pending;
    return mode === "error"
      ? { status: 500, body: { message: "Synthetic comparison outage" } }
      : {
          status: 200,
          body: {
            ...snapshot(athlete_id, selected_course),
            ...(mode === "pending"
              ? { status: "pending", updatedAt: null, topEvents: [], nemeses: [] }
              : {}),
          },
        };
  };
  const json = (route, body) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  await context.route("**/*", (route) =>
    ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
      ? route.continue()
      : route.abort(),
  );
  await context.route("**/auth/v1/**", (route) =>
    json(
      route,
      new URL(route.request().url()).pathname.endsWith("/user")
        ? user
        : session,
    ),
  );
  await context.route("**/rest/v1/**", (route) => {
    const url = new URL(route.request().url());
    let body = [];
    if (url.pathname.endsWith("/standards"))
      body = [{ id: standard.id, data: standard }];
    if (url.pathname.endsWith("/get_account_athletes")) body = [athlete];
    if (
      url.pathname.endsWith("/is_staff") ||
      url.pathname.endsWith("/is_workshare_staff")
    )
      body = false;
    if (
      url.pathname.endsWith("/public_athletes") &&
      url.searchParams.get("select") === "id,data"
    )
      body = {
        id: url.searchParams.get("id").replace(/^eq\./, ""),
        data: { name: { first: "Jordan", last: "Nearby" } },
      };
    return json(route, body);
  });
  await context.route("**/api/times?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const course = params.get("course") || "SCY";
    const selected = params.get("athleteId") || athlete.id;
    const rows = events.map((event) => ({
      event,
      race: race(event, course, selected),
      rankRace: race(event, course, selected),
      allTimeRank: 3,
      allTimeCount: 100,
      rankAgeGroup: "13-14",
      rankGender: "F",
    }));
    const body =
      params.get("view") === "my_times"
        ? {
            myTimes: {
              period: "all",
              athleteId: selected,
              ages: [13],
              years: ["2026"],
              latestAge: 13,
              latestAgeGroup: "13-14",
              events: rows,
            },
          }
        : { rows: rows.map(({ race }) => ({ race })), total: rows.length };
    return json(route, { ...body, expiresAt: Date.now() + 60000 });
  });
  return {
    page,
    requests,
    errors,
    setMode(value) {
      mode = value;
      if (value !== "hold") release();
    },
    async close() {
      release();
      await context.close();
    },
  };
}
async function frames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}
async function openHighlights(f) {
  await f.page.goto(`${base}/tools/my-times`);
  const close = f.page.getByRole("button", {
    name: "Close navigation sidebar",
    exact: true,
  });
  if (await close.isVisible()) await close.click();
  const highlights = f.page.getByRole("region", {
    name: "Highlights",
    exact: true,
  });
  await highlights
    .locator('[data-highlight-size="featured"]')
    .first()
    .waitFor();
  await highlights.getByText("AA standard", { exact: true }).first().waitFor();
  return highlights;
}
async function noOverflow(page) {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    true,
    "page overflows horizontally",
  );
}
async function switchView(page, previous, next) {
  await page
    .getByRole("button", { name: `View: ${previous}`, exact: true })
    .press("ArrowDown");
  await page
    .getByRole("group", { name: "View options", exact: true })
    .getByRole("button", { name: next, exact: true })
    .click();
}
try {
  for (const width of [1440, 390]) {
    const f = await fixture(width);
    try {
      const highlights = await openHighlights(f);
      const section = f.page.getByRole("region", {
        name: "Nemeses",
        exact: true,
      });
      await section.waitFor({ state: "attached" });
      await frames(f.page);
      assert.equal(
        f.requests.length,
        0,
        "comparison request ran before approaching the section",
      );
      assert.equal(
        await highlights.locator("[data-highlight-size]").count(),
        8,
      );
      const firstBefore = await highlights
        .locator("[data-highlight-size]")
        .first()
        .boundingBox();
      await section.scrollIntoViewIfNeeded();
      await f.page.waitForFunction(
        () =>
          document
            .querySelector('[aria-label="Nemeses"]')
            ?.getAttribute("aria-busy") === "true",
      );
      await section
        .getByText("Loading nemeses…", { exact: true })
        .waitFor();
      assert.equal(
        await highlights.locator("[data-highlight-size]").count(),
        8,
        "slow comparisons hid Highlights",
      );
      assert.equal(f.requests.length, 1);
      assert.equal(f.requests[0].searchParams.get("athlete"), athlete.id);
      f.setMode("ready");
      await section
        .getByRole("link", { name: "View Jordan Nearby’s times", exact: true })
        .waitFor();
      const rankedRows = section.getByRole("listitem");
      assert.equal(await rankedRows.count(), 5);
      assert.match(await rankedRows.first().textContent(), /92\s*\/\s*100/);
      assert.match(await rankedRows.last().textContent(), /Lee Hart/);
      assert.equal(
        await highlights.getByRole("heading", { name: "Similar athletes" }).count(),
        0,
      );
      assert.equal(
        await highlights.locator("[data-highlight-size]").count(),
        8,
      );
      const firstAfter = await highlights
        .locator("[data-highlight-size]")
        .first()
        .boundingBox();
      assert.equal(
        firstBefore.width,
        firstAfter.width,
        "comparison content resized swim cards",
      );
      await noOverflow(f.page);
      await section.screenshot({
        path: `/tmp/velocity-athlete-comparisons-${width}.png`,
      });

      // Fail only this optional request, then retry through its own control.
      f.setMode("error");
      await f.page.evaluate(() =>
        window.dispatchEvent(new Event("ies-times-changed")),
      );
      await section
        .getByRole("button", { name: "Try again", exact: true })
        .waitFor();
      assert.equal(
        await highlights.locator("[data-highlight-size]").count(),
        8,
      );
      f.setMode("ready");
      await section
        .getByRole("button", { name: "Try again", exact: true })
        .click();
      await section
        .getByRole("link", { name: "View Jordan Nearby’s times", exact: true })
        .waitFor();

      // A cold snapshot has its own status; it does not replace the highlights.
      f.setMode("pending");
      await f.page.evaluate(() =>
        window.dispatchEvent(new Event("ies-times-changed")),
      );
      await section.getByText(/^Preparing nemesis rankings/).waitFor();
      assert.equal(
        await highlights.locator("[data-highlight-size]").count(),
        8,
      );
      f.setMode("ready");
      await f.page.evaluate(() =>
        window.dispatchEvent(new Event("ies-times-changed")),
      );
      const destination = section.getByRole("link", {
        name: "View Jordan Nearby’s times",
        exact: true,
      });
      await destination.waitFor();
      const href = new URL(await destination.getAttribute("href"), base);
      assert.equal(href.searchParams.get("myAthlete"), "comparison-jordan");
      assert.equal(
        JSON.parse(href.searchParams.get("myFilters")).course,
        f.requests[0].searchParams.get("course"),
      );

      // Other views never mount or refresh the comparison section.
      await switchView(f.page, "Highlights", "Bests Grid");
      await section.waitFor({ state: "detached" });
      const count = f.requests.length;
      await f.page.evaluate(() =>
        window.dispatchEvent(new Event("ies-times-changed")),
      );
      await frames(f.page);
      assert.equal(f.requests.length, count);
      await switchView(f.page, "Bests Grid", "Swim History");
      await frames(f.page);
      assert.equal(f.requests.length, count);
      await switchView(f.page, "Swim History", "Race View");
      await frames(f.page);
      assert.equal(f.requests.length, count);
      await switchView(f.page, "Race View", "Highlights");
      await section.scrollIntoViewIfNeeded();
      await section
        .getByRole("link", { name: "View Jordan Nearby’s times", exact: true })
        .click();
      await f.page.waitForURL(
        (url) => url.searchParams.get("myAthlete") === "comparison-jordan",
      );
      await f.page
        .getByRole("button", { name: "Athlete: Jordan Nearby", exact: true })
        .waitFor();
      assert.deepEqual(f.errors, []);
      console.log(
        `Athlete comparisons ${width}px: deferred real API access for a verified member, slow/error/pending isolation, retry, other views and navigation passed.`,
      );
    } finally {
      await f.close();
    }
  }
} finally {
  await browser.close();
  await new Promise((resolve) => authServer.close(resolve));
}
