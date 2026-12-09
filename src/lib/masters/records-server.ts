import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { TimesResponse } from "@/features/swimming/domain/times-query";
import type { parseMastersQuery } from "@/features/swimming/domain/masters-records";
import { timesExpiry } from "@/features/swimming/domain/cache-policy";

export async function readMasters(
  query: ReturnType<typeof parseMastersQuery>,
): Promise<TimesResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Masters database is not configured.");
  const client = createClient<Database>(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
  });
  const { data, error } = await client.rpc(
    query.kind === "records_board"
      ? "masters_records_board"
      : "masters_rankings",
    { input: query.input },
  );
  if (error)
    throw Object.assign(new Error("Masters query failed"), {
      code: error.code,
    });
  return {
    ...(data as unknown as Omit<TimesResponse, "expiresAt">),
    expiresAt: timesExpiry(),
  };
}
