import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Race } from "@/features/swimming/domain/times";
import type { MyTimesEvent, MyTimesResponse } from "@/features/swimming/domain/times-query";
import { mergeCollegeMyTimes } from "@/lib/college/my-times";
import type { Database } from "@/lib/supabase/database.types";

vi.mock("server-only", () => ({}));

const input = { course: "SCY", athleteId: "me", includeCollege: true };
const race = (overrides: Partial<Race> = {}): Race => ({
  id: "college-1", resultOrigin: "college", athleteId: "me", team: "college-state",
  course: "SCY", event: "100_FR", time: 52_000, date: "2023-11-01", gender: "F",
  ageAtSwim: 18, meet: "Invitational", meetId: "inv", round: "F",
  status: "OK", official: true, relay: false, ...overrides,
});
function clubEvent(event = "100_FR", time = 55_000): MyTimesEvent {
  const club = race({
    id: "club-" + event, resultOrigin: undefined, team: "velocity-swimming",
    date: "2023-02-01", event, time,
  });
  return {
    event, race: club, rankRace: club, rankAgeGroup: "17-18", rankGender: "F",
    allTimeRank: 1, allTimeCount: 3,
  };
}
const base = (changes: Partial<MyTimesResponse> = {}): { myTimes: MyTimesResponse } => ({
  myTimes: {
    period: "all", athleteId: "me", ages: [17, 18], years: ["2023", "2022"],
    latestAge: 18, latestAgeGroup: "17-18", events: [clubEvent()], ...changes,
  },
});
type Candidate = { athlete_id: string; time: number; event: string };

// Exercise the actual Supabase query builder without using a network or session.
function database(candidates: Candidate[] = [], clubDay?: string, total = candidates.length) {
  const calls: { path: string; params: URLSearchParams; input?: unknown }[] = [];
  const client = createClient<Database>("https://fixture.supabase.co", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (request, init) => {
        const url = new URL(request instanceof Request ? request.url : request);
        const params = url.searchParams;
        const path = url.pathname.split("/").at(-1)!;
        calls.push({ path, params, input: init?.body && JSON.parse(String(init.body)).input });
        if (path === "unflagged_times_swims")
          return Response.json(clubDay ? [{ swim_date: clubDay }] : []);
        if (path !== "ies_times_candidates") throw new Error("Unexpected request " + path);
        const offset = Number(params.get("offset"));
        const rows = candidates.slice(offset, offset + Number(params.get("limit")));
        const range = rows.length ? offset + "-" + (offset + rows.length - 1) : "*";
        return Response.json(rows, { headers: { "Content-Range": range + "/" + total } });
      },
    },
  });
  return { client, calls };
}

it("merges comparison bests by exact age or inclusive years, with newest date then ID breaking ties", async () => {
  const { client, calls } = database();
  const club = clubEvent("100_FR", 52_000);
  const initial = { personalBests: [{ event: club.event, race: club.race! }] };
  const preferred = race({ id: "college-a" });
  const later = race({ id: "college-later", time: 51_000, ageAtSwim: 19, date: "2024-01-01" });
  const results = [
    race({ id: "college-z" }), preferred, later,
    ...([{ course: "LCM" }, { athleteId: "peer" }, { resultOrigin: undefined },
      { team: "other" }, { status: "DQ" }, { split: true }, { relayLeg: 2 }, { relay: true },
      { moderationStatus: "flagged" }, { calculationEligible: false },
    ] satisfies Partial<Race>[]).map((overrides) => race({ ...overrides, time: 44_000 })),
  ];
  const age = await mergeCollegeMyTimes(client, { ...input, ageAtSwim: 18 }, initial, results);
  expect(age.personalBests).toEqual([{ event: "100_FR", race: preferred }]);
  const years = await mergeCollegeMyTimes(client, {
    ...input, startYear: "2023", endYear: "2024",
  }, initial, results);
  expect(years.personalBests).toEqual([{ event: "100_FR", race: later }]);
  expect(initial.personalBests[0].race).toBe(club.race);
  expect(calls).toHaveLength(0);
});

it("ranks the displayed best against both sources, grouping events and deduplicating across pages", async () => {
  const { client, calls } = database([
    ...Array.from({ length: 999 }, () => ({ athlete_id: "a", time: 53_000, event: "100_FR" })),
    { athlete_id: "a", time: 51_000, event: "100_FR" },
    { athlete_id: "me", time: 49_000, event: "100_FR" },
    { athlete_id: "tie", time: 52_000, event: "100_FR" },
    { athlete_id: "b", time: 28_000, event: "50_FR" },
  ]);
  const selected = race();
  const sprint = race({ id: "sprint", event: "50_FR", time: 25_000 });
  const initial = base({ latestAge: 19, latestAgeGroup: "19&O" });
  const result = await mergeCollegeMyTimes(client, {
    ...input, startYear: "2023", endYear: "2023",
  }, initial, [
    selected, sprint,
    race({ athleteId: "a", time: 51_500 }),
    race({ athleteId: "b", time: 50_000, date: "2020-09-01", ageAtSwim: 17 }),
    race({ id: "outside", date: "2022-01-01", time: 48_000 }),
    race({ id: "other-age", date: "2024-01-01", ageAtSwim: 19, event: "200_BK" }),
    race({ athleteId: "unknown", ageAtSwim: null, time: 49_000 }),
    race({ athleteId: "older", ageAtSwim: 19, time: 49_000 }),
    race({ athleteId: "male", gender: "M", time: 49_000 }),
  ]);
  expect(result.myTimes).toMatchObject({
    ages: [17, 18, 19], years: ["2024", "2023", "2022"],
    events: [
      { event: "100_FR", race: selected, rankRace: selected, rankGender: "F",
        rankAgeGroup: "17-18", allTimeRank: 3, allTimeCount: 4 },
      { event: "200_BK", race: null, rankRace: null, allTimeRank: null, allTimeCount: 0 },
      { event: "50_FR", race: sprint, rankRace: sprint, allTimeRank: 1, allTimeCount: 2 },
    ],
  });
  expect(initial.myTimes.events).toEqual([clubEvent()]);
  expect(calls.map(({ params }) => params.get("offset"))).toEqual(["0", "1000"]);
  for (const call of calls) {
    expect(call.input).toEqual({
      team: "velocity-swimming", course: "SCY", ageGroups: ["17-18"], genders: ["F"],
    });
    expect(call.params.get("event")).toBe("in.(100_FR,50_FR)");
    expect(call.params.get("order")).toBe("id.asc");
  }
});

it("updates ranks for club-only athletes and skips unaffected events", async () => {
  const { client, calls } = database([
    { athlete_id: "me", time: 55_000, event: "100_FR" },
    { athlete_id: "peer", time: 56_000, event: "100_FR" },
    { athlete_id: "other", time: 57_000, event: "100_FR" },
  ]);
  const free = clubEvent();
  const back = clubEvent("100_BK");
  const result = await mergeCollegeMyTimes(client, input, base({ events: [free, back] }), [
    race({ athleteId: "peer" }), race({ athleteId: "new", time: 55_000 }),
    race({ event: "100_BK", course: "LCM", athleteId: "peer" }),
  ]);
  expect(result.myTimes?.events).toEqual([back, { ...free, allTimeRank: 2, allTimeCount: 4 }]);
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ event: "100_FR" });
});

it("includes unknown ages in Open without inventing a rank or overriding the last reported age", async () => {
  const { client, calls } = database();
  const unknown = race({ ageAtSwim: null });
  const open = await mergeCollegeMyTimes(client, { ...input, ageGroup: "Open" }, base(), [unknown]);
  expect(open.myTimes).toMatchObject({
    latestAge: 18, latestAgeGroup: "17-18", ages: [17, 18],
    events: [{ race: unknown, rankRace: null, rankAgeGroup: null, allTimeRank: null, allTimeCount: 0 }],
  });
  const restricted = await mergeCollegeMyTimes(client, { ...input, ageGroup: "15&O" }, base(), [unknown]);
  expect(restricted).toEqual(base());
  expect(calls).toHaveLength(0);
});

it("uses the displayed age's primary group even with a broader filter and no previous club age", async () => {
  const { client, calls } = database();
  const adult = race({ ageAtSwim: 20, date: "2024-09-01" });
  const initial = base({ latestAge: null, latestAgeGroup: null, events: [], ages: [], years: [] });
  const result = await mergeCollegeMyTimes(client, { ...input, ageGroup: "15&O" }, initial, [
    adult, race({ time: 49_000, ageAtSwim: null }), race({ athleteId: "teen", time: 50_000 }),
    race({ athleteId: "adult", time: 51_000, ageAtSwim: 22 }),
  ]);
  expect(result.myTimes).toMatchObject({
    latestAge: 20, latestAgeGroup: "19&O", ages: [20], years: ["2024", "2023"],
    events: [{ race: adult, rankRace: adult, rankAgeGroup: "19&O", allTimeRank: 2, allTimeCount: 2 }],
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].input).toMatchObject({ ageGroups: ["19&O"] });
});

it.each([
  ["2024-01-01", 18, "17-18"],
  ["2023-11-01", 19, "19&O"],
  ["2023-10-31", 19, "19&O"],
] as const)("compares the latest club age on %s against all courses, independent of filters", async (day, age, group) => {
  const { client, calls } = database([], day);
  const result = await mergeCollegeMyTimes(client, input, base(), [
    race({ course: "LCM", ageAtSwim: 19 }),
    race({ course: "LCM", ageAtSwim: 25, date: "2999-01-01" }),
  ]);
  expect(result.myTimes).toEqual({ ...base().myTimes, latestAge: age, latestAgeGroup: group });
  expect(calls).toHaveLength(1);
  expect(Object.fromEntries(calls[0].params)).toMatchObject({
    times_team: "eq.velocity-swimming", times_age: "eq.18", athlete_id: "eq.me",
    times_split: "eq.false", times_relay: "eq.false", times_leg: "is.null",
  });
  expect(calls[0].params.has("times_course")).toBe(false);
  expect(calls[0].params.has("times_status")).toBe(false);
});

it("does not report a rank from an incomplete cohort", async () => {
  const { client } = database([], undefined, 5);
  await expect(mergeCollegeMyTimes(client, input, base(), [race()])).rejects.toThrow("Incomplete My Times cohort");
});
