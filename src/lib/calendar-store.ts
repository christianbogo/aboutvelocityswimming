import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { CalendarEvent } from "./calendar-shared";

export interface CalendarStoredMonth {
  events: CalendarEvent[] | null;
  compressed: string | null;
  revision: string;
  syncedAt: string;
}

export interface CalendarSyncClaim {
  token: string;
  revision: string | null;
  syncedAt: string | null;
  compressed: string | null;
  etag: string | null;
  lastModified: string | null;
}

export interface CalendarSnapshotWrite {
  compressed: string;
  revision: string;
  months: Record<string, CalendarEvent[]>;
  etag: string | null;
  lastModified: string | null;
}

function client(write = false) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = write
    ? process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
    : process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error(write ? "Calendar sync storage is not configured." : "Calendar storage is not configured.");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(write ? 15000 : 5000),
      }),
    },
  });
}

export async function readCalendarMonth(month: string): Promise<CalendarStoredMonth | null> {
  const { data, error } = await client().rpc("calendar_read_month", { p_month: month });
  if (error) throw new Error("Unable to read saved calendar.", { cause: error });
  return data as CalendarStoredMonth | null;
}

export async function claimCalendarSync(): Promise<CalendarSyncClaim | null> {
  const { data, error } = await client(true).rpc("calendar_claim_sync");
  if (error) throw new Error("Unable to claim calendar sync.", { cause: error });
  return data as CalendarSyncClaim | null;
}

export async function publishCalendarSync(token: string, snapshot: CalendarSnapshotWrite): Promise<string> {
  const { data, error } = await client(true).rpc("calendar_publish_sync", { p_token: token, p_snapshot: snapshot });
  if (error) throw new Error("Unable to publish calendar sync.", { cause: error });
  return data as string;
}

export async function failCalendarSync(token: string, message: string): Promise<boolean> {
  const { data, error } = await client(true).rpc("calendar_fail_sync", { p_token: token, p_error: message.slice(0, 500) });
  if (error) throw new Error("Unable to record calendar sync failure.", { cause: error });
  return data as boolean;
}
