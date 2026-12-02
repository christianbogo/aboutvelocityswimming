import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

// Exercise Next's real cache with deterministic persistence and time; only the
// backend transport and build-time server-only marker are stubbed.
globalThis.AsyncLocalStorage = AsyncLocalStorage;
const require = createRequire(import.meta.url);
const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external");
const serverPath = join(process.env.CALENDAR_MODULE_DIR, "calendar-server.js");
const compiledService = readFileSync(serverPath, "utf8");
function loadService(readCalendarMonth, source = compiledService) {
  const compiled = new Module(serverPath);
  compiled.filename = serverPath;
  const serverRequire = createRequire(serverPath);
  compiled.require = name => name === "server-only" ? {} : name === "./calendar-store" ? { readCalendarMonth } : serverRequire(name);
  compiled._compile(source, serverPath);
  return compiled.exports.getMonthCalendar;
}
const syncedAt = "2026-12-02T12:00:00.000Z";
const practice = { id: "practice", title: "Practice", start: "2026-12-03T01:00:00.000Z", end: "2026-12-03T02:00:00.000Z", startDay: "2026-12-02", endDay: "2026-12-02", allDay: false, location: "Pool", description: "" };
const saved = (events = [practice]) => ({ events, compressed: null, revision: "revision", syncedAt });
function harness(t, snapshot = saved()) {
  const entries = new Map();
  const stores = [];
  let now = Date.parse(syncedAt);
  let reads = 0;
  let backend = async () => snapshot;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async () => { assert.fail("Page reads must never contact Google."); });
  const readStore = async month => { reads++; return backend(month); };
  const readCalendar = loadService(readStore);
  const cache = {
    generateSimpleCacheKey: async key => createHash("sha256").update(key).digest("hex"),
    get: async key => {
      const entry = entries.get(key);
      return entry && { value: entry.value, isStale: now >= entry.expiresAt };
    },
    set: async (key, value) => {
      assert.ok(Buffer.byteLength(JSON.stringify(value)) < 2 * 1024 * 1024);
      entries.set(key, { value, expiresAt: now + value.revalidate * 1000 });
    },
  };
  return {
    entries,
    get reads() { return reads; },
    advance(ms) { now += ms; },
    backend(callback) { backend = callback; },
    alternateBundle() { return loadService(readStore, compiledService.replace(/\bsource\b/g, "renamedSource")); },
    read(month = "2026-12", read = readCalendar) {
      const store = { incrementalCache: cache, route: "/schedule", isStaticGeneration: false };
      stores.push(store);
      return workAsyncStorage.run(store, () => read(month));
    },
    async settle() {
      await Promise.all(stores.splice(0).flatMap(store => Object.values(store.pendingRevalidates ?? {})));
    },
  };
}

test("a cold page reads saved events; warm pages and API bundles reuse them without Google", async t => {
  const app = harness(t);
  const first = await app.read();
  await app.settle();
  assert.deepEqual(first, { events: [practice], syncedAt, stale: false });
  assert.deepEqual(await app.read(), first);
  assert.deepEqual(await app.read("2026-12", app.alternateBundle()), first);
  await app.settle();
  assert.equal(app.reads, 1);
  assert.equal(app.entries.size, 1);
});

test("unprepared historical months expand the durable source and cache just the result", async t => {
  const source = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:history\r\nDTSTART;TZID=America/Los_Angeles:20011005T170000\r\nDTEND;TZID=America/Los_Angeles:20011005T180000\r\nSUMMARY:Historical practice\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const app = harness(t, { ...saved(null), compressed: gzipSync(source).toString("base64") });
  const result = await app.read("2001-10");
  await app.settle();
  assert.equal(result.events[0].title, "Historical practice");
  assert.equal(result.events[0].startDay, "2001-10-05");
  assert.deepEqual(await app.read("2001-10"), result);
  await app.settle();
  assert.equal(app.reads, 1);
  const cached = JSON.parse([...app.entries.values()][0].value.data.body);
  assert.equal(cached.compressed, undefined);
});

test("slow database revalidation returns saved events and eventually picks up the sync", async t => {
  const app = harness(t);
  await app.read();
  await app.settle();
  app.advance(60001);
  let release;
  app.backend(() => new Promise(resolve => { release = resolve; }));
  assert.equal((await app.read()).events[0].title, "Practice");
  assert.equal(typeof release, "function");
  release(saved([{ ...practice, title: "Practice moved" }]));
  await app.settle();
  assert.equal((await app.read()).events[0].title, "Practice moved");
  await app.settle();
});

test("database refresh failure preserves events while freshness continues aging", async t => {
  const app = harness(t);
  await app.read();
  await app.settle();
  const errors = [];
  t.mock.method(console, "error", (...args) => errors.push(args));
  app.backend(async () => { throw new Error("Database unavailable"); });
  app.advance(31 * 60000);
  const result = await app.read();
  await app.settle();
  assert.deepEqual(result.events, [practice]);
  assert.equal(result.syncedAt, syncedAt);
  assert.equal(result.stale, true);
  assert.equal(errors.length, 1);
  app.backend(async () => ({ ...saved([]), syncedAt: new Date(Date.now()).toISOString() }));
  await app.read();
  await app.settle();
  assert.deepEqual((await app.read()).events, [], "a successful empty month replaces obsolete events");
  assert.equal((await app.read()).stale, false);
  await app.settle();
});

test("an unseeded or unavailable database fails without on-demand Google fallback or poisoned cache", async t => {
  const app = harness(t, null);
  await assert.rejects(app.read(), /first background sync/);
  app.backend(async () => { throw new Error("Database unavailable"); });
  await assert.rejects(app.read(), /Database unavailable/);
  assert.equal(app.entries.size, 0);
  app.backend(async () => saved([]));
  assert.deepEqual((await app.read()).events, []);
  await app.settle();
});
