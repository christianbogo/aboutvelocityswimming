import type { Race } from "@/features/swimming/domain/times";
import { timesUrl } from "@/features/swimming/domain/times-query";
import { loadTimes } from "./load-times";

export type RaceHistoryQuery = {
  athleteId: string;
  event: string;
  course: string;
};

export class IncompleteRaceHistoryError extends Error {
  constructor() {
    super(
      "The results changed while loading. Please try again to load the complete history.",
    );
  }
}

/** Fetch every page before returning an event's history or calculating its trend. */
export async function loadRaceHistory(
  query: RaceHistoryQuery,
  signal: AbortSignal,
  progress: (loaded: number, total: number) => void,
) {
  const races: Race[] = [];
  const seen = new Set<string>();
  let expectedTotal: number | undefined;
  do {
    signal.throwIfAborted();
    const response = await loadTimes(
      timesUrl("history", {
        ...query,
        sort: "oldest",
        offset: races.length,
        limit: 100,
      }),
      signal,
    );
    signal.throwIfAborted();
    const total = response.total;
    const rows = response.rows;
    if (!Number.isSafeInteger(total) || total! < 0 || !Array.isArray(rows)) {
      throw new IncompleteRaceHistoryError();
    }
    if (expectedTotal !== undefined && total !== expectedTotal) {
      throw new IncompleteRaceHistoryError();
    }
    expectedTotal = total!;
    if (rows.length === 0 && races.length < expectedTotal) {
      throw new IncompleteRaceHistoryError();
    }
    for (const { race } of rows) {
      if (
        seen.has(race.id) ||
        race.event !== query.event ||
        race.event.startsWith("25_") ||
        race.athleteId !== query.athleteId ||
        (query.course !== "ALL" && race.course !== query.course)
      ) {
        throw new IncompleteRaceHistoryError();
      }
      seen.add(race.id);
      races.push(race);
    }
    if (races.length > expectedTotal) throw new IncompleteRaceHistoryError();
    progress(races.length, expectedTotal);
  } while (races.length < expectedTotal);
  return races.sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

export function isTimedRace(race: Race) {
  return (
    (race.status === "OK" || !race.status) &&
    Number.isFinite(race.time) &&
    race.time > 0
  );
}

export function summarizeRaceCourse(races: Race[]) {
  const timed = races
    .filter(isTimedRace)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const days = new Map<string, Race[]>();
  for (const race of timed) {
    const key = race.date.slice(0, 10);
    const swims = days.get(key) ?? [];
    swims.push(race);
    days.set(key, swims);
  }
  let best: Race | undefined;
  let first: Race | undefined;
  let latest: Race | undefined;
  let bestDays = 0;
  const points: { race: Race; best: Race; personalBest: boolean }[] = [];
  for (const swims of days.values()) {
    const dayBest = swims.reduce((fastest, race) =>
      race.time < fastest.time ? race : fastest,
    );
    const improved = !best || dayBest.time < best.time;
    if (improved) {
      best = dayBest;
      bestDays++;
    }
    first ??= dayBest;
    latest = dayBest;
    for (const race of swims) {
      points.push({
        race,
        best: best!,
        personalBest: improved && race.time === dayBest.time,
      });
    }
  }
  const improvement =
    days.size > 1 && first && best ? first.time - best.time : null;
  return {
    timed,
    points,
    best,
    first,
    latest,
    otherCount: races.length - timed.length,
    bestUpdates: Math.max(0, bestDays - 1),
    improvement,
    improvementPercent:
      improvement !== null && first ? (improvement / first.time) * 100 : null,
  };
}

export function raceDateLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Date unavailable";
}
