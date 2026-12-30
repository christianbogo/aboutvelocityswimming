import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium, webkit } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startEmailFixture } from "./browser-fixture.mjs";

const shots = process.env.WD_SHOTS || await mkdtemp(join(tmpdir(), "velocity-email-shots-"));
await mkdir(shots, { recursive: true });
console.log("Synthetic Email screenshots at", shots);
const { base, login, close } = await startEmailFixture();
const endpoint = new URL("/api/mcp/email", base);
const client = new Client({ name: "velocity-email-test", version: "1.0.0" });
let browser;
let page;
const errors = [];
const button = name => page.getByRole("button", { name, exact: true });
const field = name => page.getByLabel(name, { exact: true });
const saved = () => page.getByText("Saved", { exact: true }).waitFor();
async function shot(name) {
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
  await page.screenshot({
    path: join(shots, name + ".png"), fullPage: true, animations: "disabled",
    style: "nextjs-portal { display:none !important }",
  });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Overflow in " + name);
}
async function tool(name, args = {}, error = false) {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(!!response.isError, error, name + " returned unexpected status");
  if (!error) return JSON.parse(response.content[0].text);
}
async function signIn(engine, viewport) {
  browser = await engine.launch();
  page = await browser.newPage({ viewport, hasTouch: viewport.width < 768 });
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: async value => { window.copied = value; } },
    });
  });
  await login(page);
  if (viewport.width < 768) await button("Open navigation sidebar").click();
  await page.getByRole("link", { name: "Email", exact: true }).click();
  await page.waitForURL(base + "/tools/email");
  await page.getByRole("heading", { name: "Email", exact: true }).waitFor();
}
async function copy(label, expected) {
  await button("Copy " + label).click();
  await page.waitForFunction(value => window.copied === value, expected);
}
try {
  assert.equal((await fetch(base + "/tools/email", { redirect: "manual" })).status, 307);
  assert.equal((await fetch(base + "/api/email")).status, 401);
  await signIn(chromium, { width: 1440, height: 1000 });
  const other = await browser.newPage();
  await login(other, "assistant@velocity-swimming.com");
  assert.equal(await other.getByRole("link", { name: "Email", exact: true }).count(), 0);
  assert.equal((await other.request.get(base + "/api/email")).status(), 403);
  await other.goto(base + "/tools/email");
  assert.notEqual(new URL(other.url()).pathname, "/tools/email");
  await other.close();
  await field("Campaign name").waitFor();
  await shot("01-new");
  await field("Campaign name").fill("Winter Invitational · Saturday sessions");
  const rows = Array.from({ length: 100 }, (_, i) =>
    "Taylor " + (i + 1) + "\ttaylor" + (i + 1) + "@example.test\tYour warm-up starts at " + (i < 50 ? "8" : "9") + " a.m. in lane " + (i % 8 + 1) + ".");
  await field("Paste recipients").fill("Name\tTo\tNote\n" + rows.join("\n") + "\nBad row");
  assert.ok(await button("Create campaign").isDisabled());
  await field("Paste recipients").fill("Name\tTo\tNote\n" + rows.join("\n"));
  await button("Create campaign").click();
  await saved();
  // Pause the next save while the owner continues editing in another field.
  const hold = Promise.withResolvers();
  await page.route("**/api/email", async route => {
    await hold.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await Promise.all([
      page.waitForRequest(request => request.url() === base + "/api/email" && request.method() === "PUT"),
      field("From").fill("coach@example.test"),
    ]);
    await field("Cc").fill("second.coach@example.test");
  } finally {
    hold.resolve();
  }
  await saved();
  await page.reload();
  await field("From").waitFor();
  assert.equal(await field("From").inputValue(), "coach@example.test");
  assert.equal(await field("Cc").inputValue(), "second.coach@example.test");
  await field("Bcc").fill("archive@example.test");
  await field("Subject").fill("Saturday at the pool · {{name}}");
  await field("Body").fill("Hi {{firstName}},\n\n");
  await button("{{note}}").click();
  await field("Body").press("End");
  await field("Body").pressSequentially(" Please bring a water bottle.");
  await field("Body").press("Enter");
  await field("Body").press("Enter");
  await field("Body").pressSequentially("See you on deck!");
  await saved();
  await shot("02-shared");
  await button("Review drafts").click();
  await page.getByRole("button", { name: /Taylor 100 / }).click();
  await field("To").waitFor();
  assert.equal(await field("To").inputValue(), "taylor100@example.test");
  await shot("03-draft");
  await field("Bcc").fill("SECOND.COACH@example.test");
  assert.ok(await button("Copy Bcc").isDisabled());
  assert.ok(await button("Copy Cc").isDisabled());
  assert.ok(await button("Mark done").isDisabled());
  await button("Use shared bcc").click();
  await field("Search drafts").fill("taylor100@");
  await field("To").fill("moved@example.test");
  assert.equal(await field("To").inputValue(), "moved@example.test");
  await field("To").fill("taylor100@example.test");
  await page.locator("summary").filter({ hasText: "Taylor 100" }).click();
  const note = await field("Personal note").inputValue();
  await field("Personal note").fill("Lane 7, please.");
  assert.match(await field("Body").inputValue(), /Lane 7, please\./);
  await field("Personal note").fill(note);
  await page.locator("summary").filter({ hasText: "Taylor 100" }).click();
  await field("Search drafts").clear();
  await copy("From", "coach@example.test");
  await copy("To", "taylor100@example.test");
  await copy("Cc", "second.coach@example.test");
  await copy("Bcc", "archive@example.test");
  await copy("Subject", "Saturday at the pool · Taylor 100");
  const body = "Hi Taylor,\n\nYour warm-up starts at 9 a.m. in lane 4. Please bring a water bottle.\n\nSee you on deck!";
  await copy("body", body);
  await button("Mark done").click();
  await saved();
  await shot("03-individual");
  await field("Bcc").fill("");
  assert.ok(await button("Copy Bcc").isDisabled());
  await field("Subject").fill("Personal reminder");
  await saved();
  await button("Mark done").waitFor();
  await page.reload();
  await field("Search drafts").fill("Taylor 100");
  assert.equal(await field("Subject").inputValue(), "Personal reminder");
  assert.equal(await field("Bcc").inputValue(), "");
  await button("Use shared subject").click();
  await button("Use shared bcc").click();
  await saved();
  await field("Search drafts").clear();
  await button("Connect Codex").click();
  await page.getByText("No active key", { exact: true }).waitFor();
  await shot("04-connect");
  await button("Create 30-day key").click();
  const key = await field("One-time key").inputValue();
  assert.ok(/^vem_[\w-]{43}$/.test(key));
  await button("Close").click();
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: "Bearer " + key } },
  }));
  assert.deepEqual((await client.listTools()).tools.map(item => item.name).sort(),
    ["create_email_campaign", "get_email_campaign", "list_email_campaigns", "update_email_campaign"]);
  const [{ id, revision, count }] = (await tool("list_email_campaigns")).campaigns;
  assert.equal(count, 100);
  const last = await tool("get_email_campaign", { id, offset: 99, preview: true });
  assert.equal(last.drafts[0].preview.body, body);
  assert.equal(last.nextOffset, null);
  const patch = {
    id, revision, shared: { subject: "Meet details for {{name}}" },
    edits: [{ id: last.drafts[0].id, body: "Just for Taylor 100", cc: "" }],
  };
  const result = await tool("update_email_campaign", patch);
  assert.equal(result.count, 100);
  assert.equal(result.customFields.body, 1);
  await tool("update_email_campaign", patch, true);
  await tool("update_email_campaign", { ...patch, revision: result.revision, edits: [{ id: crypto.randomUUID(), body: "Invalid" }] }, true);
  await tool("send_email", { id }, true);
  const refreshed = await tool("get_email_campaign", { id, preview: true, offset: 98 });
  assert.equal(refreshed.drafts[0].preview.subject, "Meet details for Taylor 99");
  assert.equal(refreshed.drafts[1].preview.body, "Just for Taylor 100");
  assert.equal(refreshed.drafts[1].preview.cc, "");
  // A stale page must keep the user's changes and leave the remote revision alone.
  await field("Subject").fill("Browser edit");
  await button("Save as copy").waitFor();
  assert.equal((await tool("get_email_campaign", { id })).revision, result.revision);
  await button("Save as copy").click();
  await saved();
  assert.equal((await tool("list_email_campaigns")).campaigns.length, 2);
  await field("Campaign").selectOption(id);
  await page.waitForFunction(() => document.querySelector('[placeholder="Subject line"]')?.value === "Meet details for Taylor 1");
  await field("Search drafts").fill("taylor100@");
  assert.equal(await field("Body").inputValue(), "Just for Taylor 100");
  await button("Use shared body").click();
  await saved();
  await field("Search drafts").clear();
  await page.setViewportSize({ width: 1120, height: 800 });
  await shot("05-narrow");
  await page.setViewportSize({ width: 1440, height: 960 });
  await button("Use dark color theme").click();
  await shot("06-dark");
  const drafts = Array.from({ length: 100 }, (_, i) => ({
    name: "Morgan " + (i + 1), to: "morgan" + (i + 1) + "@example.test", note: "Check in at desk " + (i % 3 + 1) + ".",
  }));
  const created = await tool("create_email_campaign", {
    name: "January practice schedule",
    shared: { from: "coach@example.test", subject: "A note for {{name}}", body: "Hi {{firstName}},\n\n{{note}}\n\nSee you at practice on Monday!" },
    drafts,
  });
  assert.equal(created.count, 100);
  assert.equal(created.needsAttention, 0);
  const editAll = [];
  for (let offset = 0; offset < 100; offset += 25) {
    const slice = await tool("get_email_campaign", { id: created.id, offset, limit: 25 });
    assert.equal(slice.nextOffset, offset === 75 ? null : offset + 25);
    editAll.push(...slice.drafts.map(row => ({ id: row.id, bcc: "archive@example.test" })));
  }
  const updated = await tool("update_email_campaign", { id: created.id, revision: created.revision, edits: editAll });
  assert.equal(updated.customFields.bcc, 100);
  const restored = await tool("update_email_campaign", { id: created.id, revision: updated.revision,
    edits: editAll.map(row => ({ id: row.id, bcc: null })) });
  assert.equal(restored.customFields.bcc, 0);
  await tool("update_email_campaign", { id: created.id, revision: restored.revision,
    edits: [{ id: editAll[0].id, done: true }] }, true);
  await button("Refresh campaigns").click();
  await field("Campaign").selectOption(created.id);
  await page.getByRole("button", { name: /Morgan 1 / }).waitFor();
  await button("Connect Codex").click();
  page.once("dialog", confirm => confirm.accept());
  await button("Revoke key").click();
  await button("Create 30-day key").waitFor();
  await button("Close").click();
  const revoked = await fetch(endpoint, { method: "POST", headers: { Authorization: "Bearer " + key } });
  assert.equal(revoked.status, 401);
  await client.close();
  await browser.close();
  await signIn(webkit, { width: 390, height: 844 });
  await field("To").waitFor();
  await shot("07-mobile");
  await button("Browse drafts").click();
  await field("Search drafts").fill("Morgan 100");
  await page.getByRole("button", { name: /Morgan 100 / }).click();
  await copy("To", "morgan100@example.test");
  await page.setViewportSize({ width: 320, height: 700 });
  await shot("08-compact");
  await button("Add recipients").click();
  await field("Paste recipients").fill("Morgan 101\tmorgan101@example.test\tNew recipient");
  await shot("09-paste-mobile");
  await button("Add drafts").click();
  await saved();
  assert.equal(await field("To").inputValue(), "morgan101@example.test");
  await page.reload();
  await button("Browse drafts").click();
  await field("Search drafts").fill("morgan101@");
  await page.getByRole("button", { name: /Morgan 101 / }).waitFor();
  await page.route("**/api/email", route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Couldn’t check for changes.").waitFor();
  assert.equal(await field("To").inputValue(), "morgan101@example.test");
  await page.route("**/api/email", route => route.fulfill({ status: 403, json: {} }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Your Email session has ended.").waitFor();
  assert.equal(await field("To").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Email passed. Synthetic Chromium and WebKit, 100 drafts in both directions, clipboard, conflict recovery and MCP revocation.");
} catch (error) {
  if (page && !page.isClosed() && !(await page.getByLabel("One-time key").count())) {
    await shot("failure").catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await close();
}
