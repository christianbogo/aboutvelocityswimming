import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { artifactPath } from "../verification-artifacts.mjs";

// Start a separate local frontend with NEXT_PUBLIC_SUPABASE_URL pointing at
// this fixture port. This script never reads or writes a hosted database.
const base = process.env.STANDARDS_SETTINGS_TEST_URL ?? "http://127.0.0.1:3033";
const backendPort = Number(process.env.STANDARDS_SETTINGS_TEST_PORT ?? 54339);
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
assert.ok(Number.isInteger(backendPort) && backendPort > 1024);
const cuts = { cutsByTier: [{ tierName: "B", timeMs: 60000 }] };
const current = {
  id: "visibility-motivational",
  name: "2024–2028 USA Swimming Age Group Motivational Standards",
  governingBody: "USA_Swimming",
  category: "motivational",
  standardType: "age-group",
  seasonYears: "2024–2028",
  effectiveDate: "2024-09-01",
  expirationDate: "2028-12-31",
  sourceUrl: "https://example.test/standards",
  cuts: { SCY: { F: { "13-14": { "100_FR_SCY": cuts } } } },
};
const meet = {
  ...current,
  id: "visibility-meet",
  name: "2027 Regional Championship Standards",
  category: "championship",
  seasonYears: "2026–2027",
  effectiveDate: "2026-09-01",
  expirationDate: "2027-08-31",
};
const expired = {
  ...current,
  id: "visibility-expired",
  name: "2020–2024 USA Swimming Motivational Standards",
  seasonYears: "2020–2024",
  effectiveDate: "2020-09-01",
  expirationDate: "2024-08-31",
};
const standards = [current, meet, expired];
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
const jwt = [
  Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url"),
  Buffer.from(JSON.stringify({ sub: user.id, aud: "authenticated", role: "authenticated", exp: expires, iat: expires - 3600 })).toString("base64url"),
  "fixture",
].join(".");
const session = {
  access_token: jwt,
  refresh_token: "standards-visibility-fixture-refresh",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: expires,
  user,
};
const visibility = new Map();
let rejectWrites = false;
let rejectReads = false;
let nextWriteGate;
const writes = [];
const server = createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "authorization,apikey,content-type,x-client-info,prefer,accept");
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (request.method === "OPTIONS") return response.end();
  const path = new URL(request.url, `http://127.0.0.1:${backendPort}`).pathname;
  let data = [];
  if (path === "/auth/v1/user") data = user;
  else if (path.startsWith("/auth/v1/")) data = session;
  else if (["/rest/v1/rpc/is_staff", "/rest/v1/rpc/is_workshare_staff"].includes(path)) data = true;
  else if (path === "/rest/v1/standards") data = standards.map((value) => ({ id: value.id, data: value }));
  else if (path === "/rest/v1/standards_public_visibility") {
    if (request.method === "POST") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const row = JSON.parse(raw);
      const gate = nextWriteGate;
      nextWriteGate = undefined;
      if (gate) await gate;
      if (rejectWrites) {
        response.statusCode = 403;
        return response.end(JSON.stringify({ code: "42501", message: "Fixture permission denied" }));
      }
      assert.ok(standards.some((value) => value.id === row.standard_id));
      assert.equal(typeof row.visible, "boolean");
      visibility.set(row.standard_id, row.visible);
      writes.push(row);
      data = row;
    } else if (rejectReads) {
      response.statusCode = 400;
      return response.end(JSON.stringify({ code: "PGRST205", message: "Fixture read unavailable" }));
    } else data = [...visibility].map(([standard_id, visible]) => ({ standard_id, visible }));
  }
  response.end(JSON.stringify(data));
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(backendPort, "127.0.0.1", resolve);
});
const browser = await chromium.launch({ headless: true });
const errors = [];
const hostedRequests = [];
const adminRequests = [];
const artifacts = [];
const checks = [];
async function configureContext(context) {
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
      hostedRequests.push(`${url.origin}${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  await context.route("**/api/workshare/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    adminRequests.push(pathname);
    const data = pathname.endsWith("/registration")
      ? { revision: null, pending: [], archived: [], declined: [] }
      : [];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
  });
  context.on("page", (page) => {
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
  });
}
async function screenshot(page, name) {
  const path = artifactPath(`standards-settings/${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none; }" });
  artifacts.push(path);
}
try {
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  await configureContext(adminContext);
  for (const name of ["sb-127-auth-token", "sb-localhost-auth-token"]) {
    await adminContext.addCookies([{ name, value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), url: base, sameSite: "Lax" }]);
  }
  const page = await adminContext.newPage();
  await page.goto(`${base}/tools/admin?tab=settings`);
  const setting = (standard, checked) => page.getByRole("switch", { name: `Show on website: ${standard.name}`, exact: true, ...(checked === undefined ? {} : { checked }) });
  await setting(current, true).waitFor();
  assert.equal(await page.getByRole("switch").count(), 3);
  assert.deepEqual(adminRequests, [], "Opening Settings does not load account, athlete, or season data");
  assert.equal(await page.getByRole("tab", { name: "Settings", exact: true }).getAttribute("aria-selected"), "true");
  assert.equal(await page.getByLabel("Workshare season").count(), 0);
  checks.push("Direct Settings tab, no account/season fetches, default-visible editions");
  await screenshot(page, "desktop-light");

  const anonymous = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await configureContext(anonymous);
  const publicPage = await anonymous.newPage();
  const publicPicker = publicPage.getByRole("button", { name: "Standard", exact: true });
  await publicPage.goto(`${base}/standards?standard=${meet.id}`);
  await publicPicker.filter({ hasText: meet.name }).waitFor();
  let releaseWrite;
  nextWriteGate = new Promise((resolve) => { releaseWrite = resolve; });
  await setting(meet).click();
  await page.getByText("Saving visibility…", { exact: true }).waitFor();
  assert.equal(await setting(meet).getAttribute("aria-checked"), "true", "Pending save keeps last confirmed state");
  assert.equal(await setting(current).isDisabled(), true);
  assert.equal(await page.getByRole("tab", { name: "Accounts", exact: true }).isDisabled(), true);
  releaseWrite();
  await setting(meet, false).waitFor();
  await page.reload();
  await setting(meet, false).waitFor();
  await publicPage.reload();
  await publicPicker.filter({ hasText: current.name }).waitFor();
  await publicPicker.click();
  const publicDialog = publicPage.getByRole("dialog", { name: "Standard", exact: true });
  assert.equal(await publicDialog.getByRole("button", { name: meet.name, exact: true }).count(), 0);
  assert.equal(await publicDialog.getByRole("button", { name: current.name, exact: true }).count(), 1);
  await publicDialog.press("Escape");
  await setting(meet).click();
  await setting(meet, true).waitFor();
  await publicPage.reload();
  await publicPicker.filter({ hasText: meet.name }).waitFor();
  checks.push("Confirmed saves lock controls, persist on reload, hide bookmarked public choice, and restore it");

  rejectWrites = true;
  await setting(meet).click();
  await page.getByRole("alert").waitFor();
  assert.equal(await setting(meet).getAttribute("aria-checked"), "true");
  assert.equal(await setting(meet).isDisabled(), true);
  assert.equal(visibility.get(meet.id), true);
  rejectWrites = false;
  await page.getByRole("button", { name: "Reload settings", exact: true }).click();
  await setting(meet, true).waitFor();
  await setting(meet).waitFor({ state: "visible" });
  checks.push("Failed save preserves confirmed visibility and recovers through reload");

  for (const standard of standards) {
    await setting(standard).click();
    await setting(standard, false).waitFor();
  }
  await publicPage.reload();
  await publicPage.getByText("No time standards are currently displayed.", { exact: true }).waitFor();
  assert.equal(await publicPicker.count(), 0);
  assert.equal(await page.getByRole("switch").count(), 3, "Hidden standards remain in Admin");
  await setting(current).click();
  await setting(current, true).waitFor();
  await publicPage.reload();
  await publicPicker.filter({ hasText: current.name }).waitFor();
  checks.push("All-hidden empty state and restoration without deleting standards");

  rejectReads = true;
  await publicPage.reload();
  await publicPage.getByRole("region", { name: "Standards", exact: true }).getByRole("alert").waitFor();
  assert.equal(await publicPicker.count(), 0, "Visibility read failure never falls back to unfiltered cuts");
  rejectReads = false;
  await publicPage.getByRole("button", { name: "Try again", exact: true }).click();
  await publicPicker.waitFor();
  checks.push("Public visibility-read errors fail closed and Retry recovers");

  for (const width of [390, 700, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    for (const toggle of await page.getByRole("switch").all()) assert.ok((await toggle.boundingBox()).height >= 44);
    if (width === 390) await screenshot(page, "mobile-light");
  }
  await page.evaluate(() => {
    localStorage.setItem("velocity-theme", "dark");
    document.documentElement.setAttribute("data-theme", "dark");
    document.documentElement.setAttribute("data-theme-preference", "dark");
  });
  await screenshot(page, "desktop-dark");
  await page.setViewportSize({ width: 390, height: 950 });
  await screenshot(page, "mobile-dark");
  const settingsTab = page.getByRole("tab", { name: "Settings", exact: true });
  await settingsTab.focus();
  await settingsTab.press("ArrowLeft");
  await page.getByRole("tab", { name: "Registration", exact: true, selected: true }).waitFor();
  await page.getByRole("tab", { name: "Registration", exact: true }).press("End");
  await page.getByRole("tab", { name: "Settings", exact: true, selected: true }).waitFor();
  await setting(current, true).waitFor();
  checks.push("Desktop/mobile layout, 44px switches, light/dark themes, keyboard tab navigation");
  assert.deepEqual(errors, []);
  assert.deepEqual(hostedRequests, []);
  console.log(JSON.stringify({ checks, writes: writes.length, errors, hostedRequests, artifacts }, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
