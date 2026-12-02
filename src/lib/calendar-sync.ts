import "server-only";

import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { parseCalendar } from "./calendar";
import { CALENDAR_FEED, calendarDate, monthDays, type CalendarEvent } from "./calendar-shared";
import { claimCalendarSync, publishCalendarSync, failCalendarSync } from "./calendar-store";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const MAX_FEED_BYTES = 16 * 1024 * 1024;

// Expand once, in the background. Keep browsing outside this window available
// through the durable source snapshot instead of silently returning no events.
export async function prepareCalendarSnapshot(source: string, now: Date) {
  const [year, month] = calendarDate(now).slice(0, 7).split("-").map(Number);
  const months = Array.from({ length: 37 }, (_, index) =>
    new Date(Date.UTC(year, month - 1 + index - 12, 1)).toISOString().slice(0, 7));
  const first = monthDays(months[0])[0];
  const last = monthDays(months.at(-1)!).at(-1)!;
  const events = await parseCalendar(source, new Date(`${first}T00:00:00Z`), new Date(new Date(`${last}T00:00:00Z`).getTime() + 2 * 86400000));
  const prepared: Record<string, CalendarEvent[]> = {};
  for (const key of months) {
    const days = monthDays(key);
    prepared[key] = events.filter(event => event.startDay <= days.at(-1)! && event.endDay >= days[0]);
  }
  return {
    compressed: (await compress(source)).toString("base64"),
    revision: createHash("sha256").update(source).digest("hex"),
    months: prepared,
  };
}

async function readFeed(response: Response) {
  if (!response.body) throw new Error("Calendar feed had no body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_FEED_BYTES) throw new Error("Calendar feed exceeds the safe sync limit.");
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const dependencies = {
  claim: claimCalendarSync,
  publish: publishCalendarSync,
  fail: failCalendarSync,
  fetch: globalThis.fetch,
  now: () => new Date(),
};

export async function syncCalendar(deps = dependencies) {
  const claim = await deps.claim();
  if (!claim) return { status: "skipped" as const };
  try {
    const headers = new Headers();
    if (claim.compressed && claim.etag) headers.set("If-None-Match", claim.etag);
    if (claim.compressed && claim.lastModified) headers.set("If-Modified-Since", claim.lastModified);
    const response = await deps.fetch(CALENDAR_FEED, {
      cache: "no-store", headers, signal: AbortSignal.timeout(60000),
    });
    let source: string;
    if (response.status === 304 && claim.compressed) {
      source = (await decompress(Buffer.from(claim.compressed, "base64"))).toString("utf8");
    } else {
      if (!response.ok) throw new Error(`Calendar feed returned HTTP ${response.status}.`);
      source = await readFeed(response);
    }
    const snapshot = await prepareCalendarSnapshot(source, deps.now());
    const syncedAt = await deps.publish(claim.token, {
      ...snapshot,
      etag: response.headers.get("etag") ?? (response.status === 304 ? claim.etag : null),
      lastModified: response.headers.get("last-modified") ?? (response.status === 304 ? claim.lastModified : null),
    });
    return { status: "synced" as const, syncedAt, months: Object.keys(snapshot.months).length };
  } catch (error) {
    // Record bounded diagnostics, never response bodies or credentials. A failed
    // or interrupted sync leaves the last published snapshot untouched.
    const message = error instanceof Error ? error.message.slice(0, 300) : "Calendar sync failed.";
    await deps.fail(claim.token, message);
    throw error;
  }
}
