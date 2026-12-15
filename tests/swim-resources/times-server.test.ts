import { beforeEach, afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  client: vi.fn(),
  cache: new Map<string, unknown>(),
  revalidate: vi.fn(),
  reader: null as null | ((...args: unknown[]) => Promise<unknown>),
}));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.client }));
vi.mock("next/cache", () => ({
  unstable_cache: (reader: (...args: unknown[]) => Promise<unknown>) => {
    mocks.reader = reader;
    return async (...args: unknown[]) => {
      const key = JSON.stringify(args);
      if (!mocks.cache.has(key)) mocks.cache.set(key, await reader(...args));
      return mocks.cache.get(key);
    };
  },
  revalidateTag: mocks.revalidate,
}));
import { readTimes, invalidateTimes } from "@/lib/times/server";
import { getCollegeRaces } from "@/lib/college/results";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.cache.clear();
  mocks.revalidate.mockImplementation(() => mocks.cache.clear());
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://public-fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "public-test-key");
  mocks.client.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ data: { rows: [], total: 0 }, error: null });
  vi.spyOn(Date, "now").mockReturnValue(120001);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it("enforces Velocity scope even for direct server callers and shares their cache", async () => {
  await readTimes("rankings", { team: "other-club", course: "SCY" });
  await readTimes("rankings", { course: "SCY" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith("ies_times_query", {
    query_kind: "rankings",
    input: { team: "velocity-swimming", course: "SCY" },
  });
});
it("uses stable server keys and response-relative client freshness", async () => {
  const first = await readTimes("rankings", { genders: ["F"] });
  expect(first.expiresAt).toBe(180001);
  await readTimes("rankings", { genders: ["F"] });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.client.mock.calls[0][2].auth).toEqual({
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  });
  vi.mocked(Date.now).mockReturnValue(180000);
  const later = await readTimes("rankings", { genders: ["F"] });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(later.expiresAt).toBe(240000);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://another-fixture.supabase.co");
  await readTimes("rankings", { genders: ["F"] });
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  invalidateTimes();
  expect(mocks.revalidate).toHaveBeenCalledWith("ies-times", { expire: 0 });
  expect(mocks.revalidate).toHaveBeenCalledWith("public-records", { expire: 0 });
});
it("does not save failed reads in the cache", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
  await expect(readTimes("facets", {})).rejects.toThrow();
  expect(mocks.cache.size).toBe(0);
  await readTimes("facets", {});
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});
it("uses the recent results query for a date-ordered ranking page", async () => {
  const input = { mode: "recent", event: "100_FR", offset: 25 };
  await readTimes("rankings", input);
  expect(mocks.rpc).toHaveBeenCalledWith("ies_times_recent", {
    input: { ...input, team: "velocity-swimming" },
  });
});
it("loads personal bests and complete all-time ranks from the dedicated public query", async () => {
  await readTimes("my_times", {
    athleteId: "a",
    course: "SCY",
    startYear: "2024",
    endYear: "2025",
    rankPeriod: "all",
  });
  expect(mocks.rpc).toHaveBeenCalledWith("ies_my_times_all_time", {
    input: {
      team: "velocity-swimming",
      athleteId: "a",
      course: "SCY",
      startYear: "2024",
      endYear: "2025",
      rankPeriod: "all",
    },
  });
});
it("loads filtered bests without invoking the all-time cohort query", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: { personalBests: [] }, error: null });
  const input = { athleteId: "a", course: "SCY", ageAtSwim: 12 };
  expect(await readTimes("my_times_bests", input)).toEqual({
    personalBests: [],
    expiresAt: expect.any(Number),
  });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith("ies_my_times_bests", {
    input: { ...input, team: "velocity-swimming" },
  });
});

function historyClient(result: unknown, approved = true, countResult = result) {
  const filters: Record<string, ReturnType<typeof vi.fn>> = {};
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "not", "gte", "lte", "lt", "order", "range", "filter"]) {
    filters[method] = vi.fn().mockReturnValue(query);
    query[method] = filters[method];
  }
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
    filters.select.mock.lastCall?.[1]?.head ? countResult : result,
  ).then(resolve);
  const team = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: approved ? { id: "velocity-swimming" } : null, error: null, status: 200,
    }),
  };
  const from = vi.fn((table: string) => table === "public_times_teams" ? team : query);
  mocks.client.mockReturnValue({ rpc: mocks.rpc, from });
  return { from, filters, team };
}

it("pages all published individual performances through the moderated public view", async () => {
  const swims = [70000, 68000].map((time, index) => ({
    id: `race-${index}`, athlete_id: "a", swim_date: "2026-05-10",
    data: {
      eventCode: "100_FR_SCY", timeMs: time, status: "OK", round: "P",
      ageAtSwim: 12, teamId: "velocity-swimming", isRelay: false,
      isOfficial: true, meet: { id: "meet", name: "Spring Meet" },
    },
  }));
  const { from, filters, team } = historyClient({
    data: swims, count: 135, error: null, status: 200,
  });
  const result = await readTimes("history", {
    athleteId: "a", course: "SCY", event: "100_FR", ageGroup: "11-12",
    startDate: "2026-01-01", endDate: "2026-05-10", round: "P",
    status: "OK", official: "official", sort: "oldest", offset: 50, limit: 50,
  });
  expect(result.rows?.map(({ race }) => race.time)).toEqual([70000, 68000]);
  expect(result.rows?.[0].race.meet).toBe("Spring Meet");
  expect(result.total).toBe(135);
  expect(from).toHaveBeenCalledWith("unflagged_times_swims");
  expect(team.eq).toHaveBeenCalledWith("id", "velocity-swimming");
  expect(filters.select).toHaveBeenCalledWith(
    "id,athlete_id,swim_date,data,public_athletes!inner(id)", { count: "exact", head: false },
  );
  for (const args of [
    ["athlete_id", "a"], ["times_team", "velocity-swimming"],
    ["times_course", "SCY"], ["times_relay", false], ["times_split", false],
    ["times_event", "100_FR"], ["data->>round", "P"],
    ["times_status", "OK"], ["times_official", true],
  ]) expect(filters.eq).toHaveBeenCalledWith(...args);
  expect(filters.is).toHaveBeenCalledWith("times_leg", null);
  expect(filters.not).toHaveBeenCalledWith("times_event", "like", "25\\_%");
  expect(filters.gte).toHaveBeenCalledWith("times_age", 11);
  expect(filters.lte).toHaveBeenCalledWith("times_age", 12);
  expect(filters.gte).toHaveBeenCalledWith("swim_date", "2026-01-01");
  expect(filters.lt).toHaveBeenCalledWith("swim_date", "2026-05-11");
  expect(filters.order.mock.calls).toEqual([
    ["swim_date", { ascending: true }], ["id", { ascending: true }],
  ]);
  expect(filters.range).toHaveBeenCalledWith(50, 99);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("loads all courses and 25s for meet analysis through the same moderated public scope", async () => {
  const data = ["25_FR_SCY", "100_BR_LCM", "50_BK_SCM"].map((eventCode, index) => ({
    id: "race-" + index, athlete_id: "a", swim_date: "2026-05-10",
    data: {
      eventCode, timeMs: 18000, status: index === 2 ? "DQ" : "OK",
      ageAtSwim: 8, gender: "F", isRelay: false, isOfficial: true,
      teamId: "velocity-swimming", meet: { id: "meet", name: "Spring Meet" },
    },
  }));
  const { from, filters, team } = historyClient({ data, count: 103, error: null, status: 200 });
  const result = await readTimes("meet_analysis", {
    athleteId: "a", team: "another-team", offset: 100, limit: 100,
  });
  expect(result.total).toBe(103);
  expect(result.rows?.map(({ race }) => [race.event, race.course, race.status])).toEqual([
    ["25_FR", "SCY", "OK"], ["100_BR", "LCM", "OK"], ["50_BK", "SCM", "DQ"],
  ]);
  expect(result.rows?.[0].race).toMatchObject({
    athleteId: "a", ageAtSwim: 8, gender: "F", meetId: "meet", official: true,
  });
  expect(team.eq).toHaveBeenCalledWith("id", "velocity-swimming");
  expect(from).toHaveBeenCalledWith("unflagged_times_swims");
  expect(filters.select).toHaveBeenCalledWith(
    "id,athlete_id,swim_date,data,public_athletes!inner(id)", { count: "exact", head: false },
  );
  expect(filters.eq.mock.calls).toEqual([
    ["athlete_id", "a"], ["times_team", "velocity-swimming"],
    ["times_relay", false], ["times_split", false],
  ]);
  expect(filters.is).toHaveBeenCalledWith("times_leg", null);
  expect(filters.not).not.toHaveBeenCalled();
  expect(filters.order.mock.calls).toEqual([
    ["swim_date", { ascending: true }], ["id", { ascending: true }],
  ]);
  expect(filters.range).toHaveBeenCalledWith(100, 199);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("defaults to newest first and does not restrict history to successful times", async () => {
  const data = [
    { status: "DQ", timeMs: null },
    { status: "NS" },
    { status: "OK", timeMs: 25000, isOfficial: true, resultOrigin: "relay_leadoff", parentRelayResultId: "relay" },
  ].map((result, index) => ({
    id: `race-${index}`, athlete_id: "a", swim_date: "2026-05-10",
    data: { eventCode: "50_FR_SCY", ageAtSwim: 20, isRelay: false, ...result },
  }));
  const { filters } = historyClient({ data, count: 3, error: null, status: 200 });
  const result = await readTimes("history", { athleteId: "a", ageGroup: "19&O" });
  expect(result.rows?.map(({ race }) => [race.status, race.time])).toEqual([
    ["DQ", 0], ["NS", 0], ["OK", 25000],
  ]);
  expect(result.rows?.[2].race).toMatchObject({
    relay: false, official: true, resultOrigin: "relay_leadoff", parentRelayResultId: "relay",
  });
  expect(filters.eq).not.toHaveBeenCalledWith("times_status", expect.anything());
  expect(filters.gte).toHaveBeenCalledWith("times_age", 19);
  expect(filters.lte).not.toHaveBeenCalled();
  expect(filters.order).toHaveBeenCalledWith("swim_date", { ascending: false });
  expect(filters.range).toHaveBeenCalledWith(0, 24);
});

it.each(["history", "meet_analysis"] as const)("returns no %s when Velocity is not an approved public times team", async (kind) => {
  const { from } = historyClient({}, false);
  expect(await readTimes(kind, { athleteId: "a" })).toMatchObject({ rows: [], total: 0 });
  expect(from).not.toHaveBeenCalledWith("unflagged_times_swims");
});

it("queries all courses and treats meet search punctuation as literal text", async () => {
  const { filters } = historyClient({ data: [], count: 0, error: null, status: 200 });
  const meetSearch = String.raw`50%_ [A].* (final) + ? | {x} \ end`;
  await readTimes("history", { athleteId: "a", course: "ALL", meetSearch });
  expect(filters.eq.mock.calls.some(([key]) => key === "times_course")).toBe(false);
  expect(filters.filter).toHaveBeenCalledExactlyOnceWith(
    "times_meet_name", "imatch", String.raw`50%_ \[A\]\.\* \(final\) \+ \? \| \{x\} \\ end`,
  );
  const pattern = new RegExp(filters.filter.mock.lastCall![2], "i");
  expect(pattern.test(`Before ${meetSearch.toUpperCase()} After`)).toBe(true);
  expect(pattern.test("50anything Aanything final end")).toBe(false);
});

it("does not cache failures from a paged history read", async () => {
  historyClient({ data: null, count: null, error: { code: "57014" }, status: 500 });
  await expect(readTimes("history", { athleteId: "a" })).rejects.toThrow("Times query failed");
  expect(mocks.cache.size).toBe(0);
});

it.each([0, 23, 74])("recovers an out-of-range history page with a fresh total of %s", async (total) => {
  const { filters } = historyClient({
    data: null, count: null, status: 416,
    error: { code: "PGRST103", message: "Requested range not satisfiable", details: "An offset of 100 was requested, but there are only 0 rows." },
  }, true, { data: null, count: total, error: null, status: 200 });
  const result = await readTimes("history", {
    athleteId: "a", course: "SCY", event: "100_FR", ageGroup: "11-12",
    startDate: "2026-01-01", endDate: "2026-05-10", round: "P",
    status: "OK", official: "official", meetSearch: "Spring [A]", offset: 100, limit: 50,
  });
  expect(result).toMatchObject({ rows: [], total });
  expect(filters.select).toHaveBeenLastCalledWith(
    "id,athlete_id,swim_date,data,public_athletes!inner(id)", { count: "exact", head: true },
  );
  const eqCalls = filters.eq.mock.calls;
  expect(eqCalls.slice(0, eqCalls.length / 2)).toEqual(eqCalls.slice(eqCalls.length / 2));
  expect(filters.not).toHaveBeenCalledTimes(2);
  expect(filters.is).toHaveBeenCalledTimes(2);
  expect(filters.gte).toHaveBeenCalledTimes(4);
  expect(filters.lte).toHaveBeenCalledTimes(2);
  expect(filters.lt).toHaveBeenCalledTimes(2);
  expect(filters.filter).toHaveBeenCalledTimes(2);
  expect(filters.filter.mock.calls[0]).toEqual(filters.filter.mock.calls[1]);
  // The fresh HEAD query must not carry forward the invalid page range.
  expect(filters.range).toHaveBeenCalledExactlyOnceWith(100, 149);
});

it("pages overlapping club and college history without polluting club-only reads", async () => {
  const college = getCollegeRaces().find(
    (race) => race.athleteName === "Benjamin Grigsby" && race.event === "100_FR",
  )!;
  const { athleteId, course, event } = college;
  const selection = {
    athleteId, course, event, startDate: "2025-04-11", endDate: "2025-04-13",
    sort: "oldest", offset: 1, limit: 1,
  };
  const club = ["2025-04-11", "2025-04-13"].map((swim_date, index) => ({
    id: "club-" + index, athlete_id: athleteId, swim_date,
    data: { eventCode: "100_FR_SCY", status: "OK", timeMs: 55_000, teamId: "velocity-swimming" },
  }));
  const { filters } = historyClient({ data: club, count: 2, status: 200, error: null });
  const combined = await readTimes("history", { ...selection, includeCollege: true });
  expect(combined.rows).toEqual([{ race: college }]);
  expect(combined.total).toBe(3);
  expect(filters.range).toHaveBeenCalledWith(0, 1);
  historyClient({ data: club.slice(1), count: 2, status: 200, error: null });
  const original = await readTimes("history", selection);
  expect(original.rows?.[0].race.id).toBe("club-1");
  expect(original.total).toBe(2);
});

it("loads only the requested swimmer on College and leaves relays to the club RPC", async () => {
  const { athleteId } = getCollegeRaces()[0];
  const page = await readTimes("college", { athleteId });
  expect(page.races?.length).toBeGreaterThan(0);
  expect(page.races?.every(r => r.athleteId === athleteId && r.resultOrigin === "college")).toBe(true);
  expect(mocks.rpc).not.toHaveBeenCalled();
  await readTimes("rankings", { includeCollege: true, relay: true, event: "200_FR-R" });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("ies_times_query", {
    query_kind: "rankings",
    input: { team: "velocity-swimming", relay: true, event: "200_FR-R" },
  });
});

it("keeps a failed recovery count retryable instead of returning a false empty history", async () => {
  historyClient({ data: null, count: null, error: { code: "PGRST103" }, status: 416 }, true, {
    data: null, count: null, error: { code: "57014" }, status: 500,
  });
  await expect(readTimes("history", { athleteId: "a", offset: 50 })).rejects.toThrow("Times query failed");
  expect(mocks.cache.size).toBe(0);
});
it.each([
  ["ranking_years", "ies_times_ranking_years", { years: ["2026"] }],
  [
    "records_board",
    "ies_team_records_board",
    { records: {}, races: [], recordsUpdatedAt: null },
  ],
] as const)(
  "loads %s from its dedicated public query",
  async (view, rpc, data) => {
    mocks.rpc.mockResolvedValueOnce({ data, error: null });
    expect(await readTimes(view, {})).toEqual({
      ...data,
      expiresAt: expect.any(Number),
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(rpc, {
      input: { team: "velocity-swimming" },
    });
  },
);
it.each(["facets", "records"] as const)(
  "retains the legacy %s query for open clients",
  async (view) => {
    await readTimes(view, {});
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("ies_times_query", {
      query_kind: view,
      input: { team: "velocity-swimming" },
    });
  },
);
it("preserves the season RPC for clients opened before the all-time update", async () => {
  for (const rankPeriod of [undefined, "season"]) {
    await readTimes("my_times", { athleteId: "a", rankPeriod });
  }
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.rpc.mock.calls.every(([name]) => name === "ies_my_times")).toBe(
    true,
  );
});

it("coalesces simultaneous cache misses into one database read", async () => {
  let finish!: (value: unknown) => void;
  mocks.rpc.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const reads = Array.from({ length: 8 }, () =>
    readTimes("rankings", { event: "100_FR" }),
  );
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  finish({ data: { rows: [], total: 0 }, error: null });
  await Promise.all(reads);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it("does not let a pre-correction request repopulate the invalidated cache", async () => {
  let finishOld!: (value: unknown) => void;
  mocks.rpc.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      }),
  );
  const old = readTimes("rankings", {});
  invalidateTimes();
  mocks.rpc.mockResolvedValueOnce({
    data: { rows: [], total: 2 },
    error: null,
  });
  const current = await readTimes("rankings", {});
  finishOld({ data: { rows: [], total: 1 }, error: null });
  expect((await old).total).toBe(2);
  expect(current.total).toBe(2);
  expect((await readTimes("rankings", {})).total).toBe(2);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it("also coalesces background revalidation callbacks from separate Next cache reads", async () => {
  let finish!: (value: unknown) => void;
  mocks.rpc.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const reads = Array.from({ length: 8 }, () =>
    mocks.reader!(
      "https://public-fixture.supabase.co",
      "public-test-key",
      "rankings",
      '{"team":"velocity-swimming"}',
    ),
  );
  expect(mocks.rpc).toHaveBeenCalledOnce();
  finish({ data: { rows: [], total: 0 }, error: null });
  await Promise.all(reads);
  expect(mocks.rpc).toHaveBeenCalledOnce();
});
