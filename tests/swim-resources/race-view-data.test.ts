import { beforeEach, expect, it, vi } from "vitest";
import type { Race } from "@/features/swimming/domain/times";
import {
  IncompleteRaceHistoryError,
  loadRaceHistory,
  summarizeRaceCourse,
} from "@/components/collection/race-view-data";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/components/collection/load-times", () => ({
  loadTimes: mocks.load,
}));
const base: Race = {
  id: "first",
  athleteId: "avery",
  event: "100_FR",
  course: "SCY",
  date: "2026-01-01",
  time: 65000,
  status: "OK",
  round: "F",
  team: "velocity-swimming",
  official: true,
  relay: false,
  meetId: "spring",
  meet: "Spring Invitational",
};
const query = { athleteId: "avery", event: "100_FR", course: "SCY" };
beforeEach(() => vi.clearAllMocks());

it("fetches every page, including more than 100 performances, before returning history", async () => {
  const races = Array.from({ length: 205 }, (_, index) => ({
    ...base,
    id: `race-${index}`,
  }));
  mocks.load.mockImplementation(async (url: string) => {
    const params = new URL(url, "https://example.test").searchParams;
    const offset = Number(params.get("offset"));
    expect(params.get("limit")).toBe("100");
    expect(params.get("sort")).toBe("oldest");
    return {
      total: 205,
      rows: races.slice(offset, offset + 100).map((race) => ({ race })),
    };
  });
  const progress = vi.fn();
  const result = await loadRaceHistory(
    query,
    new AbortController().signal,
    progress,
  );
  expect(result).toHaveLength(205);
  expect(mocks.load).toHaveBeenCalledTimes(3);
  expect(progress.mock.calls).toEqual([
    [100, 205],
    [200, 205],
    [205, 205],
  ]);
});

it("rejects incomplete or shifting result pages instead of treating them as complete", async () => {
  mocks.load
    .mockResolvedValueOnce({ total: 2, rows: [{ race: base }] })
    .mockResolvedValueOnce({ total: 2, rows: [] });
  await expect(
    loadRaceHistory(query, new AbortController().signal, vi.fn()),
  ).rejects.toBeInstanceOf(IncompleteRaceHistoryError);
  mocks.load
    .mockResolvedValueOnce({ total: 2, rows: [{ race: base }] })
    .mockResolvedValueOnce({
      total: 3,
      rows: [{ race: { ...base, id: "next" } }],
    });
  await expect(
    loadRaceHistory(query, new AbortController().signal, vi.fn()),
  ).rejects.toBeInstanceOf(IncompleteRaceHistoryError);
});

it("rejects duplicate pages and results from another athlete or event", async () => {
  mocks.load.mockResolvedValue({ total: 2, rows: [{ race: base }] });
  await expect(
    loadRaceHistory(query, new AbortController().signal, vi.fn()),
  ).rejects.toBeInstanceOf(IncompleteRaceHistoryError);
  mocks.load.mockResolvedValue({
    total: 1,
    rows: [{ race: { ...base, athleteId: "other" } }],
  });
  await expect(
    loadRaceHistory(query, new AbortController().signal, vi.fn()),
  ).rejects.toBeInstanceOf(IncompleteRaceHistoryError);
});

it("cancels between pages without publishing partial history", async () => {
  const controller = new AbortController();
  mocks.load.mockResolvedValue({ total: 2, rows: [{ race: base }] });
  await expect(
    loadRaceHistory(query, controller.signal, () => controller.abort()),
  ).rejects.toThrow();
  expect(mocks.load).toHaveBeenCalledOnce();
});

it("retains same-day swims and derives personal bests only from valid completed times", () => {
  const summary = summarizeRaceCourse([
    base,
    { ...base, id: "second", date: "2026-02-01", time: 62000 },
    { ...base, id: "third", date: "2026-02-01", time: 64000 },
    { ...base, id: "dq", date: "2026-03-01", time: 50000, status: "DQ" },
    { ...base, id: "zero", date: "2026-03-02", time: 0 },
  ]);
  expect(summary.timed).toHaveLength(3);
  expect(summary.points.map(({ best }) => best.time)).toEqual([
    65000, 62000, 62000,
  ]);
  expect(summary.best?.id).toBe("second");
  expect(summary.latest?.id).toBe("second");
  expect(summary.improvement).toBe(3000);
  expect(summary.bestUpdates).toBe(1);
  expect(summary.otherCount).toBe(2);
});

it("handles an empty history and one swim without inventing improvement", () => {
  expect(summarizeRaceCourse([])).toMatchObject({
    timed: [],
    best: undefined,
    latest: undefined,
    improvement: null,
  });
  expect(summarizeRaceCourse([base])).toMatchObject({
    best: base,
    latest: base,
    improvement: null,
    bestUpdates: 0,
  });
});

it("uses daily bests so arbitrary same-day IDs do not change improvement statistics", () => {
  const races = [
    base,
    { ...base, id: "second", time: 60000 },
    { ...base, id: "last-fast", date: "2026-02-01", time: 58000 },
    { ...base, id: "last-slow", date: "2026-02-01", time: 63000 },
  ];
  const original = summarizeRaceCourse(races);
  const renamed = summarizeRaceCourse(
    races.map((race, i) => ({ ...race, id: `reverse-${4 - i}` })),
  );
  expect(original.first?.time).toBe(60000);
  expect(original.latest?.time).toBe(58000);
  expect(original.improvement).toBe(2000);
  expect(renamed.improvement).toBe(original.improvement);
  expect(original.points.map(({ best }) => best.time)).toEqual([
    60000, 60000, 58000, 58000,
  ]);
});
