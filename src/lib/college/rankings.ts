import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import {
  athleteName,
  normalizeRace,
  type Race,
} from "@/features/swimming/domain/times";
import type { TimesInput } from "@/features/swimming/domain/times-query";
import type { Database } from "@/lib/supabase/database.types";
import { collegeSwimmers } from "@/data/college-swimmers";

type Client = SupabaseClient<Database>;
type Candidate = Pick<
  Database["public"]["Functions"]["ies_times_candidates"]["Returns"][number],
  "id" | "athlete_id" | "time" | "date" | "event" | "course" | "search_name"
>;

const aliases = new Map(
  collegeSwimmers.map((s) => [
    s.athleteId,
    [s.name, s.alias].filter(Boolean).join("\n"),
  ]),
);

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Match the public ranking RPC. Best selection and ties both span the two teams. */
export function collegeRankingPage(
  club: Candidate[],
  college: Race[],
  input: TimesInput,
) {
  const all = club.concat(
    college.map((race) => ({
      id: race.id,
      athlete_id: race.athleteId,
      time: race.time,
      date: race.date,
      course: race.course,
      event: race.event,
      search_name: race.athleteName || "",
    })),
  );
  const recent = input.mode === "recent";
  const bests = !recent && input.mode !== "performances";
  let field = all;
  if (bests) {
    const fastest = new Map<string, Candidate>();
    for (const row of all) {
      const key = [row.athlete_id, row.course, row.event].join(":");
      const old = fastest.get(key);
      if (
        !old ||
        row.time < old.time ||
        (row.time === old.time &&
          (row.date > old.date || (row.date === old.date && row.id < old.id)))
      ) {
        fastest.set(key, row);
      }
    }
    field = [...fastest.values()];
  }
  field.sort(
    (a, b) =>
      (recent ? compare(b.date, a.date) : 0) ||
      a.time - b.time ||
      (bests ? compare(a.athlete_id, b.athlete_id) : 0) ||
      compare(a.id, b.id),
  );
  const search = String(input.search || "")
    .trim()
    .toLowerCase();
  const start = Number(input.offset || 0);
  const limit = Number(input.limit || 25);
  const rows: { id: string; rank?: number }[] = [];
  let total = 0,
    rank = 0;
  field.forEach((row, i) => {
    if (!i || row.time !== field[i - 1].time) rank = i + 1;
    if (
      search &&
      !row.search_name.toLowerCase().includes(search) &&
      !aliases.get(row.athlete_id)?.toLowerCase().includes(search)
    )
      return;
    if (total++ >= start && rows.length < limit)
      rows.push(recent ? { id: row.id } : { id: row.id, rank });
  });
  return { rows, total };
}

// Read only the small public candidate projection for one event. Only the
// requested page needs full race data, including splits and moderation state.
async function candidates(client: Client, input: TimesInput) {
  const result: Candidate[] = [];
  let total: number | undefined;
  for (;;) {
    const { data, error, count } = await client
      .rpc("ies_times_candidates", { input }, { count: "exact" })
      .select("id,athlete_id,date,event,course,time,search_name")
      .order("id")
      .range(result.length, result.length + 999);
    if (error) throw error;
    if (
      count == null ||
      (total !== undefined && count !== total) ||
      !data ||
      result.length + data.length > count ||
      (!data.length && count !== result.length)
    )
      throw new Error("Incomplete ranking results");
    total = count;
    result.push(...data);
    if (result.length === count) break;
  }
  if (new Set(result.map((c) => c.id)).size !== result.length)
    throw new Error("Ranking results changed during read");
  return result;
}

export async function readCollegeRankings(
  client: Client,
  input: TimesInput,
  college: Race[],
) {
  const club = await candidates(client, input);
  const { rows, total } = collegeRankingPage(club, college, input);
  const byId = new Map(college.map((race) => [race.id, race]));
  const ids = rows.map((r) => r.id).filter((id) => !byId.has(id));
  if (ids.length) {
    const { data, error } = await client
      .from("unflagged_times_swims")
      .select("id,athlete_id,swim_date,data,public_athletes!inner(id,data)")
      .eq("times_team", VELOCITY_TEAM_ID)
      .in("id", ids);
    if (error) throw error;
    for (const row of data) {
      const race = normalizeRace({
        id: row.id!,
        athlete_id: row.athlete_id!,
        swim_date: row.swim_date!,
        data: row.data,
      });
      byId.set(race.id, {
        ...race,
        athleteName: athleteName(row.public_athletes),
        resultType: "swim",
        moderationStatus: "clear",
        calculationEligible: true,
      });
    }
  }
  return {
    rows: rows.map(({ id, ...rank }) => {
      const race = byId.get(id);
      if (!race) throw new Error("Ranking results changed during read");
      return { race, ...rank };
    }),
    total,
  };
}
