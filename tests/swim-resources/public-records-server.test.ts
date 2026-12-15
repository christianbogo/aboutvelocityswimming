import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Race } from "@/features/swimming/domain/times";

const mocks = vi.hoisted(() => ({
  college: vi.fn<() => Race[]>(),
  rpc: vi.fn(),
  client: vi.fn(),
  cache: new Map<string, unknown>(),
  revalidate: vi.fn(),
  options: {} as { tags?: string[]; revalidate?: number },
  reader: null as null | ((...args: unknown[]) => Promise<unknown>),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/college/results", () => ({
  collegeResultsVersion: "test-college",
  getCollegeRaces: mocks.college,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.client }));
vi.mock("next/cache", () => ({
  unstable_cache: (
    reader: (...args: unknown[]) => Promise<unknown>,
    _key: string[],
    options: typeof mocks.options,
  ) => {
    mocks.options = options;
    mocks.reader = reader;
    return async (...args: unknown[]) => {
      const key = JSON.stringify(args);
      if (!mocks.cache.has(key)) mocks.cache.set(key, await reader(...args));
      return mocks.cache.get(key);
    };
  },
  revalidateTag: mocks.revalidate,
}));
import {
  invalidatePublicRecords,
  readPublicRecordBoard,
  readPublicRecords,
} from "@/lib/records/server";

function race(team = "velocity-swimming"): Race {
  return {
    id: `${team}-winner`, athleteId: "athlete-id", athleteName: "Record Holder",
    date: "2026-12-01", event: "100_FR", course: "SCY", time: 55000,
    status: "OK", round: "F", team, gender: "F", official: true,
    relay: false, meetId: "meet-id", meet: "Meet name",
  };
}
function board(team = "velocity-swimming") {
  return {
    races: [race(team)],
    records: { "SCY:18-24:100_FR:F": [`${team}-winner`] },
    recordsUpdatedAt: "2026-12-01T00:00:00Z",
  };
}
function respond(data: unknown, error: unknown = null) {
  return { abortSignal: vi.fn().mockResolvedValue({ data, error }) };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.college.mockReturnValue([]);
  mocks.cache.clear();
  mocks.revalidate.mockImplementation(() => mocks.cache.clear());
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-fixture");
  mocks.client.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockImplementation((_name: string, { input }: { input: { team: string } }) => respond(
    board(input.team === "all-wenatchee-masters" ? "wenatchee-valley-masters" : input.team),
  ));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("shares one five-minute server snapshot per program and Masters group across visitors", async () => {
  const first = await readPublicRecords();
  expect(first.club?.races[0].team).toBe("velocity-swimming");
  expect(first.masters?.races[0].team).toBe("velocity-masters");
  expect(first.mastersWenatchee?.races[0].team).toBe("wenatchee-valley-masters");
  expect(first.mastersAll?.races[0].team).toBe("wenatchee-valley-masters");
  expect(await readPublicRecords()).toEqual(first);
  expect(mocks.rpc).toHaveBeenCalledTimes(4);
  expect(mocks.rpc).toHaveBeenCalledWith("ies_team_records_board", {
    input: { team: "velocity-swimming" },
  });
  expect(mocks.rpc).toHaveBeenCalledWith("masters_records_board", {
    input: { team: "velocity-masters" },
  });
  expect(mocks.rpc).toHaveBeenCalledWith("masters_records_board", {
    input: { team: "wenatchee-valley-masters" },
  });
  expect(mocks.rpc).toHaveBeenCalledWith("masters_records_board", {
    input: { team: "all-wenatchee-masters" },
  });
  expect(mocks.options).toEqual({ tags: ["public-records"], revalidate: 300 });
  expect(mocks.client.mock.calls[0][1]).toBe("publishable-fixture");
  expect(mocks.client.mock.calls[0][2].auth).toEqual({
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
  });
});

it("does not share cached data between different database configurations", async () => {
  await readPublicRecordBoard("club");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://another.supabase.co");
  await readPublicRecordBoard("club");
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it("keeps Masters groups independent and accepts both canonical teams only for the combined board", async () => {
  const vs = race("velocity-masters"), wenatchee = { ...race("wenatchee-valley-masters"), athleteId: "wenatchee-athlete" }, unrelated = race("other-masters");
  mocks.rpc.mockImplementation((_name: string, { input }: { input: { team: string } }) => input.team === "wenatchee-valley-masters"
    ? respond(null, { code: "57014" })
    : respond({ races: [vs, wenatchee, unrelated], records: { "SCY:18-24:100_FR:F": [vs.id, wenatchee.id, unrelated.id] }, recordsUpdatedAt: null }));
  const result = await readPublicRecords();
  expect(result.masters?.races.map((entry) => entry.id)).toEqual([vs.id]);
  expect(result.mastersWenatchee).toBeNull();
  expect(result.mastersAll?.races.map((entry) => entry.id)).toEqual([vs.id, wenatchee.id]);
  expect(result.mastersAll?.records["SCY:18-24:100_FR:F"]).toEqual([vs.id, wenatchee.id]);
  expect(result.mastersAll?.hallOfFame.women[0].records).toBe(1);
  expect(result.mastersAll?.hallOfFame.women).toHaveLength(2);
  await readPublicRecords();
  expect(mocks.rpc).toHaveBeenCalledTimes(5);
});

it("extends the club snapshot only with winning college swims and recomputes age-group credit", async () => {
  const holder = race();
  const relay = {
    ...holder, id: "relay", relay: true, event: "200_FR-R", athleteId: "",
    members: [{ leg: 1, name: "College Holder" }],
  };
  const records = {
    "SCY:17-18:100_FR:F": [holder.id],
    "SCY:19&O:100_FR:F": [holder.id],
    "SCY:Open:100_FR:F": [holder.id],
    "SCY:17-18:200_FR-R:F": [relay.id],
  };
  mocks.rpc.mockReturnValueOnce(respond({ records, races: [holder, relay] }));
  const swimmer = {
    ...race("college-test"), id: "college-winner", resultOrigin: "college" as const,
    athleteId: "college-athlete", athleteName: "College Holder", teamName: "Test College",
    ageAtSwim: 18, time: 51000, privateSource: "not public",
    splits: [{ distance: 50, cumulativeMs: 25000 }],
  };
  mocks.college.mockReturnValue([
    swimmer,
    { ...swimmer, id: "slower", time: 58000, ageAtSwim: 20 },
    { ...swimmer, id: "unknown-age", athleteId: "other", athleteName: "Open Only", time: 49000, ageAtSwim: null },
  ]);
  const result = await readPublicRecords();
  expect(mocks.college).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledTimes(4);
  expect(result.masters?.college).toBeUndefined();
  expect(result.mastersWenatchee?.college).toBeUndefined();
  expect(result.mastersAll?.college).toBeUndefined();
  expect(result.club?.records).toEqual(records);
  expect(result.club?.hallOfFame.women[0]).toMatchObject({ name: "Record Holder", records: 2 });
  const changes = result.club?.college;
  expect(changes?.records).toEqual({
    "SCY:17-18:100_FR:F": ["college-winner"],
    "SCY:Open:100_FR:F": ["unknown-age"],
  });
  expect(changes?.races.map((swim) => swim.id)).toEqual(["college-winner", "unknown-age"]);
  expect(changes?.races[0]).toMatchObject({ team: "college-test", teamName: "Test College", resultOrigin: "college" });
  expect(changes?.races[0]).not.toHaveProperty("privateSource");
  expect(changes?.races[0]).not.toHaveProperty("splits");
  expect(changes?.races[0]).not.toHaveProperty("ageAtSwim");
  expect(changes?.hallOfFame.women).toMatchObject([
    { id: "college-athlete", name: "College Holder", records: 2, individual: 1, relays: 1 },
    { id: holder.athleteId, name: "Record Holder", records: 1 },
  ]);
});

it("retains ties across colleges and club, crediting each athlete's earliest equivalent swim", async () => {
  const holder = race();
  const tie: Race = {
    ...race("college-test"), resultOrigin: "college", athleteId: "new",
    athleteName: "Another Holder", teamName: "Test College", ageAtSwim: 19,
  };
  const records = { "SCY:19&O:100_FR:F": [holder.id], "SCY:Open:100_FR:F": [holder.id] };
  mocks.rpc.mockReturnValueOnce(respond({ records, races: [holder] }));
  mocks.college.mockReturnValue([
    tie, { ...tie, id: "earlier", date: "2025-12-01" },
    { ...tie, id: "same-day", athleteId: holder.athleteId, athleteName: holder.athleteName },
  ]);
  const result = await readPublicRecordBoard("club");
  expect(result.college?.records).toEqual({
    "SCY:19&O:100_FR:F": ["earlier", holder.id],
    "SCY:Open:100_FR:F": ["earlier", holder.id],
  });
  expect(result.college?.races.map((swim) => swim.id)).toEqual(["earlier"]);
  expect(result.college?.hallOfFame.women).toMatchObject([
    { id: "new", records: 1, rank: 1 }, { id: holder.athleteId, records: 1, rank: 1 },
  ]);
});

it("rejects invalid college performances, relays, splits, ID collisions and unrelated teams", async () => {
  const college: Race = {
    ...race("college-test"), resultOrigin: "college", teamName: "Test College", ageAtSwim: 22,
  };
  const invalid: Partial<Race>[] = [
    { status: "DQ" }, { calculationEligible: false }, { moderationStatus: "flagged" },
    { course: "SCM" }, { gender: "X" }, { event: "200_FR-R" }, { relay: true },
    { split: true }, { relayLeg: 2 }, { time: 0 }, { athleteId: "" },
    { team: "velocity-masters" }, { id: race().id }, { resultOrigin: undefined },
  ];
  mocks.college.mockReturnValue(invalid.map((extra, index) => ({ ...college, id: String(index), ...extra })));
  expect((await readPublicRecordBoard("club")).college).toBeUndefined();
});

it("keeps the successful program when the other fails, and retries failures", async () => {
  mocks.rpc.mockImplementation((name: string) => name === "masters_records_board"
    ? respond(null, { code: "57014" }) : respond(board()));
  expect(await readPublicRecords()).toMatchObject({ club: board(), masters: null });
  expect(mocks.cache.size).toBe(1);
  mocks.rpc.mockImplementation(() => respond(board("velocity-masters")));
  expect((await readPublicRecords()).masters).not.toBeNull();
  expect(mocks.rpc).toHaveBeenCalledTimes(7);
  expect(console.error).toHaveBeenCalledWith(
    "[velocity:records] public board unavailable", { program: "masters", group: "vs", code: "57014" },
  );
});

it("distinguishes an empty board from malformed responses", async () => {
  mocks.rpc.mockReturnValueOnce(respond({ records: {}, races: [], recordsUpdatedAt: null }));
  expect(await readPublicRecordBoard("club")).toEqual({
    records: {}, races: [], recordsUpdatedAt: null,
    hallOfFame: { women: [], men: [], unassignedRelayAppearances: 0 },
  });
  mocks.rpc.mockReturnValueOnce(respond({ records: {} }));
  await expect(readPublicRecordBoard("masters")).rejects.toThrow("Invalid public records response");
  expect(mocks.cache.size).toBe(1);
});

it("only serializes eligible matching-team display data and relay member names", async () => {
  const source = board();
  const displayed = {
    ...source.races[0],
    members: [{ leg: 1, name: "Relay Swimmer", athleteId: "linked-profile", timeMs: 10000 }],
    splits: [{ distance: 50, cumulativeMs: 25000 }],
    privateSource: "future-field",
  };
  mocks.rpc.mockReturnValueOnce(respond({
    ...source,
    races: [displayed, race("velocity-masters"), { ...race(), id: "flagged", moderationStatus: "flagged" }],
    records: { ...source.records, "SCY:25-29:100_FR:F": ["velocity-masters-winner", "flagged"] },
  }));
  const result = await readPublicRecordBoard("club");
  expect(result.races).toHaveLength(1);
  expect(result.races[0].members).toEqual([{ leg: 1, name: "Relay Swimmer" }]);
  expect(result.races[0]).not.toHaveProperty("splits");
  expect(result.races[0]).not.toHaveProperty("privateSource");
  expect(result.records["SCY:25-29:100_FR:F"]).toEqual([]);
});

it("coalesces simultaneous page requests and cache refresh callbacks", async () => {
  let finish!: (value: unknown) => void;
  mocks.rpc.mockReturnValue({ abortSignal: () => new Promise((resolve) => { finish = resolve; }) });
  const requests = Array.from({ length: 8 }, () => readPublicRecordBoard("club"));
  const refreshes = Array.from({ length: 8 }, () => mocks.reader!(
    "https://fixture.supabase.co", "publishable-fixture", "club",
  ));
  expect(mocks.rpc).toHaveBeenCalledOnce();
  finish({ data: board(), error: null });
  await Promise.all([...requests, ...refreshes]);
  expect(mocks.rpc).toHaveBeenCalledOnce();
});

it("aggregates mixed relay members before removing their IDs and gender from display races", async () => {
  const relay = {
    ...race("velocity-masters"), relay: true, athleteId: "", gender: "X",
    course: "SCM", event: "200_FR-R",
    members: [
      { leg: 1, athleteId: "woman", name: "Woman Holder", gender: "F" },
      { leg: 2, athleteId: "man", name: "Man Holder", gender: "M" },
    ],
  };
  mocks.rpc.mockReturnValueOnce(respond({
    races: [relay], records: { "SCM:120-159:200_FR-R:X": [relay.id] }, recordsUpdatedAt: null,
  }));
  const result = await readPublicRecordBoard("masters");
  expect(result.hallOfFame.women).toEqual([{ id: "woman", name: "Woman Holder", records: 1, individual: 0, relays: 1, rank: 1 }]);
  expect(result.hallOfFame.men).toEqual([{ id: "man", name: "Man Holder", records: 1, individual: 0, relays: 1, rank: 1 }]);
  expect(result.races[0].members).toEqual([{ leg: 1, name: "Woman Holder" }, { leg: 2, name: "Man Holder" }]);
});

it("expires the shared cache and rejects in-flight values from before a correction", async () => {
  let finishOld!: (value: unknown) => void;
  mocks.rpc.mockReturnValueOnce({ abortSignal: () => new Promise((resolve) => { finishOld = resolve; }) });
  const old = readPublicRecordBoard("club");
  invalidatePublicRecords();
  expect(mocks.revalidate).toHaveBeenCalledWith("public-records", { expire: 0 });
  const corrected = { ...board(), recordsUpdatedAt: "2026-12-02T00:00:00Z" };
  mocks.rpc.mockReturnValueOnce(respond(corrected));
  expect(await readPublicRecordBoard("club")).toMatchObject(corrected);
  finishOld({ data: board(), error: null });
  expect(await old).toMatchObject(corrected);
  expect(await readPublicRecordBoard("club")).toMatchObject(corrected);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});
