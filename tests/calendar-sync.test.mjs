import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";

const modulePath = join(process.env.CALENDAR_MODULE_DIR, "calendar-sync.js");
const compiled = new Module(modulePath);
compiled.filename = modulePath;
const require = createRequire(modulePath);
compiled.require = name => ["server-only", "./calendar-store"].includes(name) ? {} : require(name);
compiled._compile(readFileSync(modulePath, "utf8"), modulePath);
const { syncCalendar, prepareCalendarSnapshot } = compiled.exports;
const source = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:practice\r\nDTSTART;TZID=America/Los_Angeles:20261026T170000\r\nDTEND;TZID=America/Los_Angeles:20261026T180000\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEXDATE;TZID=America/Los_Angeles:20261109T170000\r\nSUMMARY:Practice\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:practice\r\nRECURRENCE-ID;TZID=America/Los_Angeles:20261116T170000\r\nDTSTART;TZID=America/Los_Angeles:20261116T170000\r\nDTEND;TZID=America/Los_Angeles:20261116T180000\r\nSTATUS:CANCELLED\r\nSUMMARY:Practice\r\nEND:VEVENT\r\nEND:VCALENDAR`;
const now = new Date("2026-12-02T12:00:00Z");
const claim = { token: "lease", compressed: null, revision: null, syncedAt: null, etag: null, lastModified: null };
function harness(overrides = {}) {
  const publishes = [];
  const failures = [];
  const requests = [];
  const deps = {
    claim: async () => claim,
    publish: async (token, snapshot) => { publishes.push({ token, snapshot }); return now.toISOString(); },
    fail: async (token, message) => { failures.push({ token, message }); return true; },
    fetch: async (url, options) => { requests.push({ url, options }); return new Response(source, { headers: { etag: "revision-1" } }); },
    now: () => now,
    ...overrides,
  };
  return { deps, publishes, failures, requests };
}

test("sync publishes one complete snapshot with recurrence and cancellation preserved", async () => {
  const app = harness();
  assert.deepEqual(await syncCalendar(app.deps), { status: "synced", syncedAt: now.toISOString(), months: 37 });
  assert.equal(app.publishes.length, 1);
  assert.equal(app.publishes[0].token, "lease");
  const snapshot = app.publishes[0].snapshot;
  assert.equal(gunzipSync(Buffer.from(snapshot.compressed, "base64")).toString(), source);
  assert.equal(snapshot.etag, "revision-1");
  assert.equal(snapshot.lastModified, null);
  assert.deepEqual(snapshot.months["2026-11"].map(event => event.startDay), ["2026-11-02"]);
  assert.equal(snapshot.months["2026-11"][0].start, "2026-11-03T01:00:00.000Z");
  assert.deepEqual(snapshot.months["2026-12"], []);
  assert.equal(app.failures.length, 0);
  assert.equal(app.requests[0].options.cache, "no-store");
  assert.ok(app.requests[0].options.signal instanceof AbortSignal);
});

test("a busy lease or backoff performs no download or publish", async () => {
  const app = harness({ claim: async () => null });
  assert.deepEqual(await syncCalendar(app.deps), { status: "skipped" });
  assert.equal(app.requests.length + app.publishes.length + app.failures.length, 0);
});

test("HTTP errors, timeouts and invalid feeds record failure without replacing the snapshot", async () => {
  for (const fetch of [
    async () => new Response("Unavailable", { status: 503 }),
    async () => { throw new DOMException("Timed out", "TimeoutError"); },
    async () => new Response("<html>Sign in</html>"),
    async () => new Response("BEGIN:VCALENDAR\r\nVERSION:2.0"),
  ]) {
    const app = harness({ fetch });
    await assert.rejects(syncCalendar(app.deps));
    assert.equal(app.publishes.length, 0);
    assert.equal(app.failures.length, 1);
    assert.equal(app.failures[0].token, "lease");
  }
});

test("304 reuses the durable source and rolls the prepared window forward", async () => {
  const previous = await prepareCalendarSnapshot(source, new Date("2026-11-02T12:00:00Z"));
  const storedClaim = { ...claim, ...previous, syncedAt: "2026-11-30T23:59:00Z", etag: "old-etag", lastModified: "Mon, 30 Nov 2026 23:59:00 GMT" };
  let requestedHeaders;
  const app = harness({
    claim: async () => storedClaim,
    fetch: async (_url, options) => { requestedHeaders = options.headers; return new Response(null, { status: 304 }); },
  });
  await syncCalendar(app.deps);
  assert.equal(requestedHeaders.get("If-None-Match"), "old-etag");
  assert.equal(requestedHeaders.get("If-Modified-Since"), storedClaim.lastModified);
  const snapshot = app.publishes[0].snapshot;
  assert.equal(snapshot.revision, previous.revision);
  assert.equal(snapshot.etag, "old-etag");
  assert.equal(snapshot.lastModified, storedClaim.lastModified);
  assert.ok(Object.hasOwn(previous.months, "2025-11"));
  assert.equal(Object.hasOwn(snapshot.months, "2025-11"), false);
  assert.ok(Object.hasOwn(snapshot.months, "2028-12"));
});

test("unexpected 304 without a saved source fails and oversized responses never publish", async () => {
  const oversized = new Response(new Uint8Array(16 * 1024 * 1024 + 1));
  for (const response of [new Response(null, { status: 304 }), oversized]) {
    const app = harness({ fetch: async () => response });
    await assert.rejects(syncCalendar(app.deps));
    assert.equal(app.publishes.length, 0);
    assert.equal(app.failures.length, 1);
  }
});

test("a publication rejected after losing the lease does not report successful sync", async () => {
  const app = harness({ publish: async () => { throw new Error("Lease lost"); } });
  await assert.rejects(syncCalendar(app.deps), /Lease lost/);
  assert.equal(app.failures.length, 1);
});
