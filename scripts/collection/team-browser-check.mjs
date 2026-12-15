import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { chromium } from "playwright";
import { localSupabase, assertLocalBackend } from "../local-supabase.mjs";

const config = localSupabase();
const base = process.env.TEAM_TEST_URL ?? "http://127.0.0.1:3001";
assertLocalBackend(base);
const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(config.API_URL, config.PUBLISHABLE_KEY, {
  auth: { persistSession: false },
});
const prefix = `team-check-${randomUUID()}-`;
const email = `${prefix}member@example.test`;
const password = `Local-${randomUUID()}!`;
const meet = prefix + "meet";
const previous = prefix + "previous";
const account = prefix + "account";
const athletes = ["Avery", "Blake", "Casey", "Dana"].map((name, index) => ({
  id: prefix + index,
  name,
}));
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
}).format(new Date());
const seasonYear =
  Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 9 ? 1 : 0);
const seasonStart = `${seasonYear}-09-01`;
async function checkMissionPhoto(page) {
  const photo = page.getByAltText("Velocity Swimming Practice", {
    exact: true,
  });
  assert.equal(await photo.count(), 1);
  await photo.evaluate((image) => image.decode());
  assert.ok(
    await photo.evaluate((image) => {
      const bounds = image.getBoundingClientRect();
      const section = image.closest("header")?.querySelector("#overview");
      const progress = document.getElementById("team-progress");
      if (!section || !progress) return false;
      const mission = section.getBoundingClientRect();
      return (
        bounds.height >= innerHeight - 1 &&
        bounds.top <= mission.top &&
        bounds.left <= mission.left &&
        bounds.right >= mission.right &&
        bounds.bottom >= mission.bottom - 1 &&
        progress.getBoundingClientRect().top >= bounds.bottom - 1
      );
    }),
    "The full-screen practice photo covers the mission and ends before the ranks",
  );
}
async function checkHomeTeam(page) {
  await checkMissionPhoto(page);
  const team = page.locator("#team");
  const details = team.locator("#team-progress");
  const link = team.locator('header a[href="#team-progress"]');
  assert.equal(await team.getByText(/^As of /).count(), 0);
  assert.equal(await team.locator("header dl").count(), 0);
  assert.equal(
    await details
      .getByRole("group", { name: "Whole Team season ranks" })
      .count(),
    1,
  );
  if (seasonYear === 2026) {
    const top = link.getByRole("progressbar");
    const byRank = details.getByRole("progressbar");
    assert.equal(await top.getAttribute("aria-valuemax"), "1500");
    assert.equal(
      await byRank.getAttribute("aria-valuenow"),
      await top.getAttribute("aria-valuenow"),
    );
    await link.click();
    await page.waitForFunction(() => {
      const ranks = document
        .querySelector("#team-progress dl")
        ?.getBoundingClientRect();
      return ranks && ranks.top >= 0 && ranks.bottom <= innerHeight;
    });
  }
}
const writes = [
  { path: `meets/${meet}`, after: { name: "Team browser meet" } },
  { path: `meets/${previous}`, after: { name: "Previous Team meet" } },
  ...athletes.map(({ id, name }) => ({
    path: `athletes/${id}`,
    after: {
      id,
      name: { first: name, last: "Teamcheck" },
      gender: "F",
      teamId: "velocity-swimming",
      status: "active",
    },
  })),
];
for (const [index, athlete] of athletes.entries()) {
  for (const [event, time] of [
    ["100_FR", 65000 + index * 1000],
    ["50_FR", 30000 + index * 1000],
    ["200_FR", 140000 + index * 2000],
  ]) {
    for (const historical of [true, false]) {
      const id = `${athlete.id}-${event}-${historical}`;
      writes.push({
        path: `swims/${id}`,
        after: {
          id,
          athleteId: athlete.id,
          eventCode: `${event}_SCY`,
          course: "SCY",
          timeMs: time + (historical ? 15000 : 0),
          status: "OK",
          round: "F",
          isOfficial: true,
          isRelay: false,
          gender: "F",
          ageAtSwim: 14,
          teamId: "velocity-swimming",
          raceIdentity: {
            occurrence: id,
            reviewed: true,
            basis: "Team browser fixture",
            sourceUrl: "https://example.test/team",
          },
          meet: {
            id: historical ? previous : meet,
            name: historical ? "Previous Team meet" : "Team browser meet",
            date: historical ? "2026-10-01" : "2026-11-20",
          },
        },
      });
    }
  }
}
// A faster career best must not hide an achievement inside the season.
for (const [label, date, time] of [
  ["pre-season", `${seasonYear}-08-31`, 40000],
  ["season-start", seasonStart, 60000],
  ["future", `${Number(today.slice(0, 4)) + 1}-12-31`, 20000],
]) {
  const id = `${prefix}${label}`;
  writes.push({ path: `meets/${id}`, after: { name: label } });
  writes.push({
    path: `swims/${id}`,
    after: {
      id,
      athleteId: athletes[0].id,
      eventCode: "100_BK_SCY",
      course: "SCY",
      timeMs: time,
      status: "OK",
      round: "F",
      isOfficial: true,
      isRelay: false,
      gender: "F",
      ageAtSwim: 14,
      teamId: "velocity-swimming",
      raceIdentity: {
        occurrence: id,
        reviewed: true,
        basis: "Team season fixture",
        sourceUrl: "https://example.test/team",
      },
      meet: { id: `${prefix}${label}`, name: label, date },
    },
  });
}
writes.push({
  path: `standards/${prefix}standard`,
  after: {
    id: `${prefix}standard`,
    name: "Team motivational fixture",
    governingBody: "USA_Swimming",
    category: "motivational",
    standardType: "age-group",
    seasonYears: "2025–2028",
    effectiveDate: "2025-01-01",
    expirationDate: "2028-12-31",
    sourceUrl: "https://example.test/team-standard",
    cuts: {
      SCY: {
        F: {
          "13-14": Object.fromEntries(
            [
              ["50_FR_SCY", 0.5],
              ["100_FR_SCY", 1],
              ["200_FR_SCY", 2],
            ].map(([event, multiplier]) => [
              event,
              {
                cutsByTier: ["B", "BB", "A", "AA", "AAA", "AAAA"].map(
                  (tierName, index) => ({
                    tierName,
                    timeMs: (100000 - index * 10000) * multiplier,
                    timeDisplay: "",
                  }),
                ),
              },
            ]),
          ),
        },
      },
    },
  },
});
let browser, userId;
try {
  assert.ifError(
    (await admin.rpc("test_write_records", { reads: [], writes })).error,
  );
  assert.ifError(
    (
      await admin
        .from("workshare_accounts")
        .insert({ id: account, full_name: "Team browser account" })
    ).error,
  );
  assert.ifError(
    (
      await admin.from("workshare_athletes").insert([
        ...athletes.map(({ id, name }, index) => ({
          id: id + "-roster",
          account_id: account,
          full_name: `${name} Teamcheck`,
          training_group: ["Prep", "Age Groupers", "Juniors", "Seniors"][index],
          times_athlete_id: id,
          is_archived: false,
        })),
        {
          id: prefix + "unlinked",
          account_id: account,
          full_name: "Unlinked Teamcheck",
          is_archived: false,
          training_group: "Prep",
        },
        {
          id: prefix + "archived",
          account_id: account,
          full_name: "Archived Teamcheck",
          training_group: "Prep",
          is_archived: true,
        },
      ])
    ).error,
  );
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert.ifError(created.error);
  userId = created.data.user.id;
  const jar = new Map();
  const auth = createServerClient(config.API_URL, config.PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => [...jar.values()],
      setAll: (cookies) =>
        cookies.forEach((cookie) => jar.set(cookie.name, cookie)),
    },
  });
  assert.ifError(
    (await auth.auth.signInWithPassword({ email, password })).error,
  );
  assert.ok(
    (await anon.rpc("team_dashboard_view")).error,
    "Anonymous roster access must fail",
  );
  const read = await auth.rpc("team_dashboard_view", { selected_meet: meet });
  assert.ifError(read.error);
  const data = read.data;
  assert.equal(data.meet.id, meet);
  assert.equal(
    data.roster.filter((member) => member.id.startsWith(prefix)).length,
    5,
  );
  assert.ok(
    data.roster.every(
      (member) =>
        Object.keys(member).sort().join() === "athleteId,group,id,name",
    ),
  );
  assert.equal(
    data.bests.filter((race) => race.id.startsWith(prefix)).length,
    13,
  );
  assert.equal(
    data.before.filter((race) => race.id.startsWith(prefix)).length,
    13,
  );
  assert.equal(data.swims.length, 12);
  assert.equal(data.seasonStart, seasonStart);
  assert.equal(data.asOf, today);
  assert.ok(
    data.seasonSwims.some((race) => race.id === `${prefix}season-start`),
  );
  assert.ok(
    !data.seasonSwims.some(
      (race) =>
        race.id === `${prefix}pre-season` || race.id === `${prefix}future`,
    ),
  );
  assert.ok(data.bests.some((race) => race.id === `${prefix}pre-season`));
  assert.ok(!data.bests.some((race) => race.id === `${prefix}future`));
  const meetOnly = await auth.rpc("team_dashboard_view", {
    selected_meet: previous,
    meet_only: true,
  });
  assert.ifError(meetOnly.error);
  assert.deepEqual(Object.keys(meetOnly.data).sort(), [
    "before",
    "meet",
    "swims",
  ]);
  assert.equal(meetOnly.data.meet.id, previous);
  assert.equal(meetOnly.data.swims.length, 12);
  const latest = await auth.rpc("team_dashboard_view");
  assert.ifError(latest.error);
  assert.equal(latest.data.meet.id, latest.data.meets[0].id);
  assert.ok(
    (await auth.from("workshare_accounts").select("*")).data.length === 0,
    "Private account tables stay protected",
  );

  browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addCookies(
    [...jar.values()]
      .filter((cookie) => cookie.value)
      .map(({ name, value }) => ({ name, value, url: base, sameSite: "Lax" })),
  );
  const page = await context.newPage();
  const errors = [];
  const teamRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/times/team")
      teamRequests.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const blockHostedBackend = (route) => {
    errors.push("Hosted backend requested");
    return route.abort();
  };
  await page.route("**/*.supabase.co/**", blockHostedBackend);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(base + "/tools/team");
  await page.getByRole("heading", { name: "Rank Counts" }).waitFor();
  const highlights = page.getByRole("region", { name: "Athlete Highlights" });
  const expectedLeaders = new Set(
    latest.data.bests.map((race) => race.athleteId),
  );
  assert.equal(
    await highlights.getByRole("article").count(),
    Math.min(8, expectedLeaders.size),
  );
  const ranks = page.getByRole("region", { name: "Rank Counts" });
  const team = ranks.locator(":scope > details");
  const groupRows = team.locator(":scope > details");
  const wholeTeam = team.locator(":scope > summary");
  const trends = page.getByRole("region", { name: /Season Trends/ });
  assert.equal(await trends.getByRole("combobox").count(), 1);
  assert.equal(
    await trends.getByRole("button", { name: /play|pause/i }).count(),
    0,
  );
  const goal = page.getByRole("progressbar");
  if (seasonYear === 2026) {
    assert.equal(await goal.getAttribute("aria-valuemax"), "1500");
    const score = await goal.getAttribute("aria-valuetext");
    assert.match(score, /^[\d,]+ of 1,500 points$/);
    const points = score.split(" ")[0];
    await trends
      .getByRole("button", {
        name: new RegExp(`^${points} points?$`),
      })
      .waitFor();
    if (today >= "2026-11-20") {
      await trends.locator('[data-meet-gain="2026-11-20"]').hover();
      await trends
        .getByRole("tooltip")
        .getByText("Team browser meet", { exact: true })
        .waitFor();
    }
  }
  const countBeforeViews = teamRequests.length;
  for (const view of [
    "Season Progress",
    "Competitive Profile",
    "Career View",
  ]) {
    await ranks.getByRole("button", { name: view }).click();
    assert.equal(await ranks.locator("summary:visible").count(), 1);
    await wholeTeam.click();
    assert.equal(await groupRows.count(), 4);
    assert.equal(await ranks.getByRole("link").count(), 0);
    if (view === "Competitive Profile")
      await ranks.getByText("10&U", { exact: true }).waitFor();
    for (const [index, athlete] of athletes.entries()) {
      const group = groupRows.nth(index);
      await group.locator(":scope > summary").click();
      const link = group.getByRole("link", {
        name: `${athlete.name} Teamcheck`,
      });
      await link.waitFor();
      assert.equal(
        await link.getAttribute("href"),
        `/tools/my-times?myAthlete=${encodeURIComponent(athlete.id)}`,
      );
      if (index === 0) await group.getByText("Unlinked Teamcheck").waitFor();
      await group.locator(":scope > summary").click();
    }
  }
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(
    teamRequests.length,
    countBeforeViews,
    "Views and focus do not refetch Team",
  );
  assert.ok(
    teamRequests.every((url) => !url.includes("scope=meet")),
    "No separate meet requests",
  );
  const pause = highlights.getByRole("button", { name: "Pause highlights" });
  if (await pause.isVisible()) await pause.click();
  await highlights.getByText("All event bests").first().click();
  await mkdir("/tmp/velocity-team-check", { recursive: true });
  await page.screenshot({
    path: "/tmp/velocity-team-check/desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Competitive Profile", exact: true })
    .click();
  await wholeTeam.click();
  await groupRows.first().locator(":scope > summary").click();
  await page.screenshot({
    path: "/tmp/velocity-team-check/competitive-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `No overflow at ${width}px`,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const closeNav = page.getByRole("button", {
    name: "Close navigation sidebar",
    exact: true,
  });
  if (await closeNav.isVisible()) await closeNav.click();
  await page
    .getByRole("complementary", { name: "Navigation sidebar" })
    .waitFor({ state: "hidden" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "/tmp/velocity-team-check/mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Season Progress", exact: true })
    .click();
  await page.screenshot({
    path: "/tmp/velocity-team-check/season-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  // A failed refresh must offer recovery instead of rendering zero counts.
  await page.route("**/api/times/team*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Couldn’t load Team. Please try again." }),
    }),
  );
  await page.reload();
  await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
  await page.unroute("**/api/times/team*");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByRole("heading", { name: "Rank Counts" }).waitFor();
  await page.goto(base + "/");
  const homeTeam = page.locator("main > #team:first-child");
  await homeTeam.getByRole("heading", { name: "Athlete Highlights" }).waitFor();
  await checkHomeTeam(page);
  assert.equal(
    await homeTeam.getByRole("heading", { name: /Season Trends/ }).count(),
    0,
  );
  await homeTeam.getByRole("button", { name: "Learn More" }).click();
  await homeTeam.getByRole("heading", { name: "How scoring works" }).waitFor();
  await homeTeam.getByRole("heading", { name: /Season Trends/ }).waitFor();
  await checkMissionPhoto(page);
  const summary = homeTeam.getByRole("group", {
    name: "Whole Team season ranks",
  });
  assert.equal(await summary.locator("dt").count(), 7);
  await summary.getByRole("img", { name: "VS", exact: true }).waitFor();
  await summary.getByText("Total", { exact: true }).waitFor();
  assert.ok(
    await homeTeam
      .locator("#overview")
      .evaluate((overview) =>
        Boolean(
          overview.compareDocumentPosition(
            document.getElementById("team-highlights"),
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ),
  );
  assert.equal(await homeTeam.getByRole("combobox").count(), 0);
  assert.equal(
    await homeTeam.getByRole("group", { name: "Rank Counts view" }).count(),
    0,
  );
  assert.equal(
    await homeTeam.locator("summary").filter({ hasText: "Whole Team" }).count(),
    0,
  );
  assert.equal(await page.locator("main").count(), 1);
  const guest = await browser.newPage({
    viewport: { width: 1440, height: 1100 },
  });
  await guest.route("**/*.supabase.co/**", blockHostedBackend);
  await guest.goto(base + "/");
  await guest
    .getByRole("link", { name: "Sign in for athlete highlights" })
    .waitFor();
  await checkHomeTeam(guest);
  await guest.close();
  assert.deepEqual(errors, []);
  console.log(
    "Team database permissions, roster/bests/meet reads, rank views, desktop/mobile athlete bests, removed meet navigation, and retry checks passed.",
  );
} finally {
  await browser?.close();
  assert.ifError(
    (await admin.from("workshare_accounts").delete().eq("id", account)).error,
  );
  assert.ifError(
    (
      await admin.rpc("test_write_records", {
        reads: [],
        writes: [...writes]
          .reverse()
          .map(({ path }) => ({ path, after: null })),
      })
    ).error,
  );
  if (userId) assert.ifError((await admin.auth.admin.deleteUser(userId)).error);
}
