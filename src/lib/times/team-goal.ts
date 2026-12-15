import "server-only";
import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import {
  buildSeasonTimeline,
  competitiveGroups,
  seasonSnapshot,
  type PublicTeamProgress,
  type SeasonSnapshot,
} from "@/features/swimming/domain/team";
import { teamDate } from "@/lib/dates";
import type { Database } from "@/lib/supabase/database.types";

// Both the live read and dated fallback use the same final frame for the bar.
function publicProgress(timeline: SeasonSnapshot[]): PublicTeamProgress {
  const last = timeline.at(-1)!;
  return {
    seasonStart: timeline[0].date,
    asOf: last.date,
    counts: last.counts,
    timeline,
  };
}

// Use the returned count so a lower PostgREST row limit cannot quietly truncate
// the team total. A failed page must never appear as a partial season.
async function allRows<T>(
  page: (
    start: number,
    end: number,
  ) => PromiseLike<{
    data: T[] | null;
    count: number | null;
    error: unknown;
  }>,
) {
  const rows: T[] = [];
  for (;;) {
    const { data, count, error } = await page(rows.length, rows.length + 999);
    if (error || !data || count === null)
      throw new Error("Unavailable results");
    rows.push(...data);
    if (rows.length === count) return rows;
    if (!data.length || rows.length > count)
      throw new Error("Incomplete results");
  }
}

// This privileged read takes no visitor-supplied parameters. Only the aggregate
// leaves the function or enters the cache. Keep team_dashboard_view private.
const readGoal = unstable_cache(
  async (asOf: string) => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key =
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Team goal is not configured");
    const signal = AbortSignal.timeout(15000);
    const client = createClient<Database>(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) =>
          fetch(input, { ...init, signal, cache: "no-store" }),
      },
    });
    const [year, month] = asOf.split("-").map(Number);
    const seasonStart = `${month < 9 ? year - 1 : year}-09-01`;
    const tomorrow = new Date(Date.parse(asOf) + 86_400_000)
      .toISOString()
      .slice(0, 10);

    // Match the verified dashboard's roster and season filters. An inner join
    // checks account/athlete existence without reading names or contact fields.
    const [roster, standards, swims] = await Promise.all([
      allRows((from, to) =>
        client
          .from("workshare_athletes")
          .select("times_athlete_id,workshare_accounts!inner()", {
            count: "exact",
          })
          .eq("is_archived", false)
          .eq("workshare_accounts.is_archived", false)
          .in("training_group", competitiveGroups)
          .not("times_athlete_id", "is", null)
          .order("id")
          .range(from, to),
      ),
      allRows((from, to) =>
        client
          .from("standards")
          .select("id,data", { count: "exact" })
          .eq("data->>category", "motivational")
          .order("id")
          .range(from, to),
      ),
      allRows((from, to) =>
        client
          .from("unflagged_times_swims")
          .select(
            "athlete_id,swim_date,times_event,times_course,times_age,times_gender,times_time,public_athletes!inner()",
            { count: "exact" },
          )
          .eq("times_team", VELOCITY_TEAM_ID)
          .eq("times_status", "OK")
          .gt("times_time", 0)
          .eq("times_relay", false)
          .is("times_leg", null)
          .eq("times_split", false)
          .gte("swim_date", seasonStart)
          .lt("swim_date", tomorrow)
          .order("id")
          .range(from, to),
      ),
    ]);
    if (!standards.length) throw new Error("Missing standards");
    const sets = standards.map(({ id, data }) => ({
      ...(data as unknown as StandardSet),
      id,
    }));
    const active = new Set(roster.map((row) => row.times_athlete_id));
    const eligible = swims.flatMap((row) => {
      if (!row.athlete_id || !active.has(row.athlete_id)) return [];
      return [
        {
          athleteId: row.athlete_id,
          ageAtSwim: row.times_age,
          gender: row.times_gender ?? "",
          event: row.times_event ?? "",
          course: row.times_course ?? "",
          date: row.swim_date ?? "",
          time: row.times_time ?? 0,
          status: "OK",
          relay: false,
        },
      ];
    });
    return publicProgress(
      buildSeasonTimeline(eligible, sets, { seasonStart, asOf }),
    );
  },
  ["team-goal-v3"],
  { tags: ["ies-times"], revalidate: 60 },
);

// Verified 2026-12-14 against the active roster and eligible season results.
// Each row is the closing count by tier on a scoring day, plus the endpoints.
// Used only if the server lacks credentials or the aggregate read fails.
const datedCounts = [
  ["2026-09-01", 0, 0, 0, 0, 0, 0],
  ["2026-09-19", 16, 18, 5, 6, 0, 0],
  ["2026-09-26", 20, 19, 5, 6, 2, 0],
  ["2026-10-10", 31, 32, 7, 6, 2, 0],
  ["2026-10-11", 34, 41, 10, 8, 2, 0],
  ["2026-10-22", 35, 41, 10, 10, 3, 0],
  ["2026-10-24", 48, 45, 12, 10, 3, 0],
  ["2026-10-25", 63, 49, 13, 10, 3, 0],
  ["2026-10-29", 62, 49, 13, 12, 2, 1],
  ["2026-11-07", 91, 54, 16, 16, 2, 1],
  ["2026-11-08", 106, 68, 15, 19, 2, 1],
  ["2026-11-14", 121, 74, 15, 20, 1, 2],
  ["2026-11-15", 125, 80, 15, 20, 3, 2],
  ["2026-11-21", 122, 82, 18, 20, 3, 2],
  ["2026-11-22", 123, 83, 20, 20, 3, 2],
  ["2026-12-05", 128, 94, 24, 21, 3, 2],
  ["2026-12-06", 140, 101, 27, 23, 3, 2],
  ["2026-12-14", 140, 101, 27, 23, 3, 2],
] as const;
const datedUpdate = publicProgress(
  datedCounts.map(([date, B, BB, A, AA, AAA, AAAA]) =>
    seasonSnapshot(date, { B, BB, A, AA, AAA, AAAA }),
  ),
);

export async function getPublicTeamProgress(): Promise<PublicTeamProgress> {
  try {
    return await readGoal(teamDate());
  } catch {
    return datedUpdate;
  }
}
