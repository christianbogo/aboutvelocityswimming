import "server-only";

import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { unstable_cache } from "next/cache";
import { parseCalendar } from "./calendar";
import { monthDays } from "./calendar-shared";
import { readCalendarMonth } from "./calendar-store";

const decompress = promisify(gunzip);
export const CALENDAR_CACHE_TAG = "velocity-calendar-snapshot";

async function readSavedMonth(month: string) {
  const snapshot = await readCalendarMonth(month);
  if (!snapshot) throw new Error("Calendar has not completed its first background sync.");
  let events = snapshot.events;
  if (events === null) {
    if (!snapshot.compressed) throw new Error("Calendar snapshot is incomplete.");
    const source = (await decompress(Buffer.from(snapshot.compressed, "base64"))).toString("utf8");
    const days = monthDays(month);
    events = await parseCalendar(source, new Date(`${days[0]}T00:00:00Z`),
      new Date(new Date(`${days.at(-1)}T00:00:00Z`).getTime() + 2 * 86400000));
  }
  return { events, syncedAt: snapshot.syncedAt };
}

// Cache only database reads. Neither a cold cache nor a revalidation contacts
// Google; failed database refreshes preserve Next's last successful entry.
const readCachedMonth = unstable_cache(readSavedMonth.bind(null),
  ["velocity-calendar-saved-month-v1", process.env.NEXT_PUBLIC_SUPABASE_URL ?? "unconfigured"],
  { revalidate: 60, tags: [CALENDAR_CACHE_TAG] });

export async function getMonthCalendar(month: string) {
  const snapshot = await readCachedMonth(month);
  return { ...snapshot, stale: Date.now() - Date.parse(snapshot.syncedAt) > 30 * 60 * 1000 };
}

export async function getMonthEvents(month: string) {
  return (await getMonthCalendar(month)).events;
}
