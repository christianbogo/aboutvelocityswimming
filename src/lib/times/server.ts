import "server-only";
import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { unstable_cache, revalidateTag } from "next/cache";
import type { Database } from "@/lib/supabase/database.types";
import type {
  TimesInput,
  TimesKind,
  TimesResponse,
} from "@/features/swimming/domain/times-query";
import { timesExpiry } from "@/features/swimming/domain/cache-policy";
import { diagnosticCode } from "@/lib/request-diagnostics";
import { normalizeRace, type Race } from "@/features/swimming/domain/times";
import { invalidatePublicRecords } from "@/lib/records/server";
import { collegeResultsVersion, getCollegeRaces } from "@/lib/college/results";
import { matchesCollegeRace } from "@/lib/college/matches";
import { mergeCollegeMyTimes } from "@/lib/college/my-times";
import { readCollegeRankings } from "@/lib/college/rankings";
const tag = "ies-times";
let generation = 0;
class InvalidatedTimesRead extends Error {}
const pending = new Map<string, Promise<Omit<TimesResponse, "expiresAt">>>();
const pendingCached = new Map<
  string,
  Promise<Omit<TimesResponse, "expiresAt">>
>();
export function invalidateTimes() {
  generation++;
  revalidateTag(tag, { expire: 0 });
  invalidatePublicRecords();
}
const readCached = unstable_cache(
  async (url: string, key: string, kind: TimesKind, serialized: string) => {
    const startedGeneration = generation;
    const requestKey = JSON.stringify([
      url,
      key,
      kind,
      serialized,
      startedGeneration,
    ]);
    let read = pending.get(requestKey);
    if (!read) {
      read = readDatabase(url, key, kind, serialized);
      pending.set(requestKey, read);
    }
    try {
      const result = await read;
      // Reject an in-flight read started in this worker before invalidation.
      // Shared Next cache tags handle invalidation across worker instances.
      if (startedGeneration !== generation) throw new InvalidatedTimesRead();
      return result;
    } finally {
      if (pending.get(requestKey) === read) pending.delete(requestKey);
    }
  },
  ["velocity-times-v8", collegeResultsVersion],
  { tags: [tag], revalidate: 60 },
);
async function readDatabase(
  url: string,
  key: string,
  kind: TimesKind,
  serialized: string,
): Promise<Omit<TimesResponse, "expiresAt">> {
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
  const { includeCollege, ...input }: TimesInput = JSON.parse(serialized);
  if (kind === "college") {
    const races = getCollegeRaces()
      .filter((race) => race.athleteId === input.athleteId)
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          a.event.localeCompare(b.event) ||
          a.round.localeCompare(b.round),
      );
    return { races };
  }
  const college =
    includeCollege === true && !input.relay ? getCollegeRaces() : [];
  if (college.length) {
    if (kind === "rankings") {
      if (Array.isArray(input.ageGroups) && input.ageGroups.includes("Open"))
        delete input.ageGroups;
      const eligible = college.filter((race) =>
        matchesCollegeRace(race, input),
      );
      if (eligible.length) return readCollegeRankings(client, input, eligible);
    }
    if (
      (kind === "my_times" || kind === "history") &&
      input.ageGroup === "Open"
    )
      delete input.ageGroup;
    if (kind === "race") {
      const race = college.find((race) => race.id === input.raceId);
      if (race) return { rows: [{ race }], total: 1 };
    }
  }
  const started = performance.now();
  let query;
  switch (kind) {
    case "history":
    case "meet_analysis":
      query = readSwimHistory(
        client,
        kind,
        input,
        kind === "history" ? college : [],
      );
      break;
    case "my_times":
      query = client.rpc(
        input.rankPeriod === "all" ? "ies_my_times_all_time" : "ies_my_times",
        { input },
      );
      break;
    case "my_times_bests":
      query = client.rpc("ies_my_times_bests", { input });
      break;
    case "ranking_years":
      query = client.rpc("ies_times_ranking_years", { input });
      break;
    case "records_board":
      query = client.rpc("ies_team_records_board", { input });
      break;
    default:
      query =
        kind === "rankings" && input.mode === "recent"
          ? client.rpc("ies_times_recent", { input })
          : client.rpc("ies_times_query", { query_kind: kind, input });
  }
  const { data, error, status } = await query;
  if (error) {
    console.error("[velocity:times] database read failed", {
      kind,
      durationMs: Math.round(performance.now() - started),
      status,
      code: diagnosticCode(error),
    });
    throw Object.assign(new Error("Times query failed"), {
      code: error.code,
    });
  }
  if (process.env.VELOCITY_LOG_TIMES_READS === "1") {
    console.info("[velocity:times] database read completed");
  }
  const base = data as unknown as Omit<TimesResponse, "expiresAt">;
  if (
    college.length &&
    (kind === "my_times_bests" ||
      (kind === "my_times" && input.rankPeriod === "all"))
  )
    return mergeCollegeMyTimes(client, input, base, college);
  if (college.length && kind === "ranking_years") {
    const years = new Set(base.years);
    for (const race of college) years.add(race.date.slice(0, 4));
    return { ...base, years: [...years].sort().reverse() };
  }
  return base;
}

type HistoryKind = "history" | "meet_analysis";

async function readSwimHistory(
  client: SupabaseClient<Database>,
  kind: HistoryKind,
  input: TimesInput,
  college: Race[],
) {
  // Use the same approved-team, public-athlete and moderation boundaries as
  // My Times. No private archive records or privileged credentials enter here.
  const team = await client
    .from("public_times_teams")
    .select("id")
    .eq("id", VELOCITY_TEAM_ID)
    .maybeSingle();
  if (team.error) return team;
  if (!team.data)
    return { data: { rows: [], total: 0 }, error: null, status: 200 };

  const ascending = kind === "meet_analysis" || input.sort === "oldest";
  const offset = Number(input.offset ?? 0);
  const limit = Math.min(Number(input.limit ?? 25), 100);
  const extra = college.filter((race) => matchesCollegeRace(race, input));
  // Each college result can shift the club page by at most one position.
  // Fetch that overlap before merging, including for deep history pages.
  const first = Math.max(0, offset - extra.length);
  const result = await swimHistoryQuery(client, kind, input)
    .order("swim_date", { ascending })
    .order("id", { ascending })
    .range(first, offset + limit - 1);
  if (result.error?.code === "PGRST103" && first > 0) {
    // PostgREST returns 416, without a count, when refreshed results no longer
    // reach this page. Return a fresh total so the UI can select a valid page.
    const count = await swimHistoryQuery(client, kind, input, true);
    if (count.error) return count;
    return {
      data: { rows: [], total: (count.count ?? 0) + extra.length },
      error: null,
      status: 200,
    };
  }
  if (result.error) return result;
  const races = (result.data ?? []).map((row) =>
    normalizeRace({
      id: row.id!,
      athlete_id: row.athlete_id!,
      swim_date: row.swim_date!,
      data: row.data,
    }),
  );
  if (extra.length) {
    races.push(...extra);
    races.sort((a, b) => {
      const left = a.date === b.date ? a.id : a.date;
      const right = a.date === b.date ? b.id : b.date;
      return (ascending ? 1 : -1) * (left < right ? -1 : left > right ? 1 : 0);
    });
  }
  return {
    data: {
      rows: races
        .slice(offset - first, offset - first + limit)
        .map((race) => ({ race })),
      total: (result.count ?? 0) + extra.length,
    },
    error: null,
    status: result.status,
  };
}

function swimHistoryQuery(
  client: SupabaseClient<Database>,
  kind: HistoryKind,
  input: TimesInput,
  head = false,
) {
  let query = client
    .from("unflagged_times_swims")
    .select("id,athlete_id,swim_date,data,public_athletes!inner(id)", {
      count: "exact",
      head,
    })
    .eq("athlete_id", String(input.athleteId))
    .eq("times_team", VELOCITY_TEAM_ID)
    .eq("times_relay", false)
    .is("times_leg", null)
    .eq("times_split", false);
  // Some meets offer 25s. Analyze every course and event for this athlete.
  if (kind === "meet_analysis") return query;
  query = query.not("times_event", "like", "25\\_%");
  if (input.course !== "ALL")
    query = query.eq("times_course", String(input.course || "SCY"));
  if (input.meetSearch) {
    // Escape every regex metacharacter for a literal, case-insensitive substring.
    // Unlike ILIKE, imatch does not turn a typed asterisk into a wildcard.
    const literal = String(input.meetSearch).replace(
      /[\\^$.*+?()[\]{}|]/g,
      "\\$&",
    );
    query = query.filter("times_meet_name", "imatch", literal);
  }
  if (input.event) query = query.eq("times_event", String(input.event));
  if (input.round) query = query.eq("data->>round", String(input.round));
  if (input.status) query = query.eq("times_status", String(input.status));
  if (input.official)
    query = query.eq("times_official", input.official === "official");
  if (input.ageGroup) {
    const group = String(input.ageGroup);
    const range = /^(\d+)-(\d+)$/.exec(group);
    const bound = /^(\d+)&([UO])$/.exec(group);
    const min = range
      ? Number(range[1])
      : bound?.[2] === "O"
        ? Number(bound[1])
        : 0;
    const max = range
      ? Number(range[2])
      : bound?.[2] === "U"
        ? Number(bound[1])
        : null;
    query = query.gte("times_age", min);
    if (max !== null) query = query.lte("times_age", max);
  }
  if (input.startDate) query = query.gte("swim_date", String(input.startDate));
  if (input.endDate) {
    const exclusiveEnd = new Date(`${input.endDate}T00:00:00Z`);
    exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
    query = query.lt("swim_date", exclusiveEnd.toISOString().slice(0, 10));
  }
  if (input.startYear)
    query = query.gte("swim_date", `${input.startYear}-01-01`);
  if (input.endYear)
    query = query.lt("swim_date", `${Number(input.endYear) + 1}-01-01`);
  return query;
}
export async function readTimes(
  kind: TimesKind,
  input: TimesInput,
): Promise<TimesResponse> {
  input = Object.fromEntries(
    Object.entries({ ...input, team: VELOCITY_TEAM_ID }).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Times database is not configured.");
  for (let attempt = 0; attempt < 2; attempt++) {
    const startedGeneration = generation;
    const serialized = JSON.stringify(input);
    const requestKey = JSON.stringify([
      url,
      key,
      kind,
      serialized,
      startedGeneration,
    ]);
    let read = pendingCached.get(requestKey);
    if (!read) {
      read = readCached(url, key, kind, serialized);
      pendingCached.set(requestKey, read);
    }
    try {
      const result = await read;
      if (startedGeneration !== generation) throw new InvalidatedTimesRead();
      // The refresh deadline belongs to this response, not the cached database
      // value. A stale-while-revalidate hit must not trigger a one-second loop.
      return { ...result, expiresAt: timesExpiry() };
    } catch (error) {
      if (!(error instanceof InvalidatedTimesRead) || attempt > 0) throw error;
    } finally {
      if (pendingCached.get(requestKey) === read)
        pendingCached.delete(requestKey);
    }
  }
  throw new InvalidatedTimesRead();
}
