import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bestRankRaces, countRanks } from "@/components/collection/team-data";
import { pointsForCounts } from "@/features/swimming/domain/rank-points";
import { getPublicTeamProgress } from "@/lib/times/team-goal";
import { sets, swim } from "./team-fixtures";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (read: unknown) => read }));

const races = [
  swim("promotion", 75000),
  swim("first", 95000, { date: "2026-09-19" }),
  swim("later-faster", 50000, { ageAtSwim: 15, date: "2026-12-01" }),
  swim("other-course", 85000, { course: "LCM" }),
  swim("other-athlete", 65000, { athleteId: "two" }),
  swim("off-roster", 50000, { athleteId: "former" }),
];
const tables: Record<string, unknown[]> = {
  workshare_athletes: ["one", "one", "two"].map((times_athlete_id) => ({
    times_athlete_id,
  })),
  standards: sets.map((data) => ({ id: data.id, data })),
  unflagged_times_swims: races.map((race) => ({
    athlete_id: race.athleteId,
    swim_date: race.date,
    times_event: race.event,
    times_course: race.course,
    times_age: race.ageAtSwim,
    times_gender: race.gender,
    times_time: race.time,
  })),
};

// Exercise the actual Supabase query builder against synthetic two-row pages.
const requests: URL[] = [];
function readPage(input: string) {
  const url = new URL(input);
  requests.push(url);
  const rows = tables[url.pathname.split("/").at(-1)!];
  const offset = Number(url.searchParams.get("offset"));
  const page = rows.slice(offset, offset + 2);
  return Response.json(page, {
    headers: {
      "Content-Range": `${offset}-${offset + page.length - 1}/${rows.length}`,
    },
  });
}

beforeEach(() => {
  requests.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://team.example.test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
  vi.stubGlobal("fetch", readPage);
  vi.setSystemTime(new Date("2027-01-01T02:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("publishes only whole-team rank counts with the same scoring and Pacific dates as Team", async () => {
  const progress = await getPublicTeamProgress();
  const counts = countRanks(
    bestRankRaces(
      races.filter((r) => r.athleteId !== "former"),
      sets,
    ),
    sets,
  );
  expect(pointsForCounts(progress.counts)).toBe(17);
  const empty = { B: 0, BB: 0, A: 0, AA: 0, AAA: 0, AAAA: 0 };
  const meets = { points: [], total: [] };
  expect(progress).toEqual({
    counts,
    asOf: "2026-12-31",
    seasonStart: "2026-09-01",
    timeline: [
      { date: "2026-09-01", points: 0, total: 0, counts: empty, meets },
      {
        date: "2026-09-19",
        points: 1,
        total: 1,
        counts: { ...empty, B: 1 },
        meets,
      },
      { date: "2026-11-01", points: 17, total: 3, counts, meets },
      { date: "2026-12-31", points: 17, total: 3, counts, meets },
    ],
  });
  const params = (table: string) =>
    requests.find((url) => url.pathname.endsWith("/" + table))!.searchParams;
  const roster = params("workshare_athletes");
  expect(roster.get("select")).toBe(
    "times_athlete_id,workshare_accounts!inner()",
  );
  expect(roster.get("is_archived")).toBe("eq.false");
  expect(roster.get("workshare_accounts.is_archived")).toBe("eq.false");
  expect(roster.get("times_athlete_id")).toBe("not.is.null");
  expect(roster.get("training_group")).toMatch(
    /^in\.\(Prep,"?Age Groupers"?,Juniors,Seniors\)$/,
  );
  const swims = params("unflagged_times_swims");
  expect(swims.get("select")).toContain("public_athletes!inner()");
  expect(swims.getAll("swim_date")).toEqual([
    "gte.2026-09-01",
    "lt.2027-01-01",
  ]);
  expect(Object.fromEntries(swims)).toMatchObject({
    times_team: "eq.velocity-swimming",
    times_status: "eq.OK",
    times_time: "gt.0",
    times_relay: "eq.false",
    times_leg: "is.null",
    times_split: "eq.false",
    order: "id.asc",
  });
});

it("starts a new season on September 1 Pacific time and accepts the legacy server key", async () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", undefined);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-legacy-key");
  vi.setSystemTime(new Date("2026-09-01T07:00:00Z"));
  expect(await getPublicTeamProgress()).toMatchObject({
    asOf: "2026-09-01",
    seasonStart: "2026-09-01",
    timeline: [{ date: "2026-09-01", points: 0, total: 0 }],
  });
});

it("does not report a partial score or leak an upstream error when a page fails", async () => {
  vi.stubGlobal("fetch", (input: string) =>
    input.includes("offset=2")
      ? Response.json({ message: "private row information" }, { status: 403 })
      : readPage(input),
  );
  const progress = await getPublicTeamProgress();
  expect(progress).toMatchObject({
    asOf: "2026-12-14",
    seasonStart: "2026-09-01",
    counts: { B: 140, BB: 101, A: 27, AA: 23, AAA: 3, AAAA: 2 },
  });
  expect(JSON.stringify(progress)).not.toContain("private row information");
});

it("keeps the date of the last verified public update when no server key exists", async () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", undefined);
  const progress = await getPublicTeamProgress();
  expect(progress.asOf).toBe("2026-12-14");
  expect(pointsForCounts(progress.counts)).toBe(882);
  expect(progress.timeline[0]).toMatchObject({
    date: progress.seasonStart,
    points: 0,
  });
  expect(progress.timeline[1]).toMatchObject({
    date: "2026-09-19",
    points: 137,
  });
  expect(progress.timeline.at(-1)).toEqual({
    date: progress.asOf,
    points: 882,
    total: 296,
    counts: progress.counts,
    meets: { points: [], total: [] },
  });
  for (const [index, day] of progress.timeline.entries()) {
    expect(day.meets).toEqual({ points: [], total: [] });
    if (!index) continue;
    const previous = progress.timeline[index - 1];
    expect(day.date > previous.date).toBe(true);
    expect(day.points).toBeGreaterThanOrEqual(previous.points);
    expect(day.total).toBeGreaterThanOrEqual(previous.total);
  }
  expect(requests).toHaveLength(0);
});
