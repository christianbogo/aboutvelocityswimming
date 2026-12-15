import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import {
  raceAgeGroup,
  validTime,
  type Race,
} from "@/features/swimming/domain/times";
import type {
  MyTimesEvent,
  MyTimesResponse,
  TimesInput,
  TimesResponse,
} from "@/features/swimming/domain/times-query";
import { teamDate } from "@/lib/dates";
import type { Database } from "@/lib/supabase/database.types";
import { matchesCollegeRace } from "./matches";

type Client = SupabaseClient<Database>;
type ResponseData = Omit<TimesResponse, "expiresAt">;
type Cohort = {
  gender: string;
  ageGroup: string;
  // Event -> athlete -> fastest eligible time, across both sources.
  events: Map<string, Map<string, number>>;
};

function better(race: Race, previous?: Race | null) {
  // Personal bests use the most recent equal time, unlike team records.
  return (
    !previous ||
    race.time < previous.time ||
    (race.time === previous.time &&
      (race.date > previous.date ||
        (race.date === previous.date && race.id < previous.id)))
  );
}

function unranked(event: string, race: Race | null): MyTimesEvent {
  return {
    event,
    race,
    rankRace: null,
    allTimeRank: null,
    allTimeCount: 0,
    rankAgeGroup: null,
    rankGender: null,
  };
}

async function latestAge(client: Client, detail: MyTimesResponse, own: Race[]) {
  const today = teamDate();
  const latest = own
    .filter(
      (race): race is Race & { ageAtSwim: number } =>
        race.ageAtSwim != null && race.date.slice(0, 10) <= today,
    )
    .sort(
      (a, b) =>
        b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)) ||
        b.ageAtSwim - a.ageAtSwim,
    )[0];
  if (!latest || latest.ageAtSwim === detail.latestAge) return {};

  // The all-time RPC supplies the latest reported age, but not its date.
  // Check that age across all courses, including DQs, only when it differs.
  if (detail.latestAge != null) {
    const tomorrow = new Date(Date.parse(today) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const { data, error } = await client
      .from("unflagged_times_swims")
      .select("swim_date,public_athletes!inner(id)")
      .eq("athlete_id", detail.athleteId)
      .eq("times_team", VELOCITY_TEAM_ID)
      .eq("times_age", detail.latestAge)
      .eq("times_relay", false)
      .is("times_leg", null)
      .eq("times_split", false)
      .lt("swim_date", tomorrow)
      .order("swim_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const clubDay = data?.swim_date?.slice(0, 10);
    const collegeDay = latest.date.slice(0, 10);
    if (
      !clubDay ||
      clubDay > collegeDay ||
      (clubDay === collegeDay && detail.latestAge > latest.ageAtSwim)
    )
      return {};
  }
  return { latestAge: latest.ageAtSwim, latestAgeGroup: raceAgeGroup(latest) };
}

async function rankCohort(
  client: Client,
  course: string,
  cohort: Cohort,
  events: Map<string, MyTimesEvent>,
) {
  const { ageGroup, gender } = cohort;
  const affected = [...cohort.events.keys()];
  const input = {
    team: VELOCITY_TEAM_ID,
    course,
    ageGroups: [ageGroup],
    genders: [gender],
    ...(affected.length === 1 && { event: affected[0] }),
  };
  // Fetch only the events where college results could affect the rank or
  // denominator. Count distinct swimmers even if a peer appears on many pages.
  let offset = 0;
  let total: number | undefined;
  for (;;) {
    const { data, count, error } = await client
      .rpc("ies_times_candidates", { input }, { count: "exact" })
      .select("athlete_id,time,event")
      .in("event", affected)
      .order("id")
      .range(offset, offset + 999);
    if (error) throw error;
    if (
      !data ||
      count == null ||
      (total !== undefined && total !== count) ||
      offset + data.length > count ||
      (!data.length && offset !== count)
    )
      throw new Error("Incomplete My Times cohort");
    total = count;
    for (const row of data) {
      const peers = cohort.events.get(row.event)!;
      peers.set(
        row.athlete_id,
        Math.min(row.time, peers.get(row.athlete_id) ?? Infinity),
      );
    }
    offset += data.length;
    if (offset === count) break;
  }
  for (const [event, peers] of cohort.events) {
    const race = events.get(event)!.race!;
    // A year/age filter chooses the displayed time only. Compare to every
    // peer's all-time best in the displayed swim's primary age group.
    peers.set(race.athleteId, race.time);
    let rank = 1;
    for (const time of peers.values()) if (time < race.time) rank++;
    events.set(event, {
      event,
      race,
      rankRace: race,
      allTimeRank: rank,
      allTimeCount: peers.size,
      rankAgeGroup: ageGroup,
      rankGender: gender,
    });
  }
}

export async function mergeCollegeMyTimes(
  client: Client,
  input: TimesInput,
  base: ResponseData,
  races: Race[],
): Promise<ResponseData> {
  const course = String(input.course || "SCY");
  const college = races.filter(
    (race) =>
      race.resultOrigin === "college" &&
      race.team.startsWith("college-") &&
      race.athleteId &&
      validTime(race) &&
      race.relayLeg == null &&
      !race.event.endsWith("-R"),
  );
  if (!college.length) return base;
  const own = college.filter((race) => race.athleteId === input.athleteId);
  const courseSwims = own.filter((race) => race.course === course);
  const { ageAtSwim, ageGroup, startYear, endYear } = input;
  const selected = courseSwims.filter((race) =>
    matchesCollegeRace(race, { ageAtSwim, ageGroup, startYear, endYear }),
  );

  if (base.personalBests) {
    const bests = new Map(
      base.personalBests.map((entry) => [entry.event, entry]),
    );
    for (const race of selected) {
      if (better(race, bests.get(race.event)?.race))
        bests.set(race.event, { event: race.event, race });
    }
    return {
      ...base,
      personalBests: [...bests.values()].sort((a, b) =>
        a.event.localeCompare(b.event),
      ),
    };
  }
  const detail = base.myTimes;
  if (detail?.period !== "all" || detail.athleteId !== input.athleteId)
    return base;

  const ages = new Set(detail.ages);
  const years = new Set(detail.years);
  const events = new Map(detail.events.map((entry) => [entry.event, entry]));
  for (const race of courseSwims) {
    if (race.ageAtSwim != null) ages.add(race.ageAtSwim);
    years.add(race.date.slice(0, 4));
    if (!events.has(race.event))
      events.set(race.event, unranked(race.event, null));
  }
  for (const race of selected) {
    if (better(race, events.get(race.event)?.race))
      events.set(race.event, unranked(race.event, race));
  }

  const cohorts = new Map<string, Cohort>();
  for (const race of college) {
    const target = events.get(race.event)?.race;
    if (
      !target ||
      race.course !== course ||
      target.gender !== race.gender ||
      (race.gender !== "F" && race.gender !== "M" && race.gender !== "X")
    )
      continue;
    const group = raceAgeGroup(race);
    if (!group || group !== raceAgeGroup(target)) continue;
    if (
      race.athleteId === detail.athleteId &&
      target.resultOrigin !== "college"
    )
      continue;
    const key = race.gender + ":" + group;
    let cohort = cohorts.get(key);
    if (!cohort) {
      cohort = { ageGroup: group, gender: race.gender, events: new Map() };
      cohorts.set(key, cohort);
    }
    const peers = cohort.events.get(race.event) ?? new Map<string, number>();
    peers.set(
      race.athleteId,
      Math.min(peers.get(race.athleteId) ?? Infinity, race.time),
    );
    cohort.events.set(race.event, peers);
  }
  const [latest] = await Promise.all([
    latestAge(client, detail, own),
    ...[...cohorts.values()].map((cohort) =>
      rankCohort(client, course, cohort, events),
    ),
  ]);
  return {
    ...base,
    myTimes: {
      ...detail,
      ...latest,
      ages: [...ages].sort((a, b) => a - b),
      years: [...years].sort().reverse(),
      events: [...events.values()].sort((a, b) =>
        a.event.localeCompare(b.event),
      ),
    },
  };
}
