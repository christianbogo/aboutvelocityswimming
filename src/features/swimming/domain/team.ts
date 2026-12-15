import type { StandardSet } from "@/features/swim-resources/types/schema";
import {
  motivationalRankForRace,
  motivationalRanks,
  type MotivationalRank,
} from "./motivational-ranks";
import { pointsForCounts, pointsForRank } from "./rank-points";
import type { ScoringRace } from "./result-cuts";

export const teamGoal = { seasonStart: "2026-09-01", points: 1500 };

export type TeamProgress = {
  seasonStart: string;
  asOf: string;
  counts: Record<string, number>;
};

export type SeasonSnapshot = {
  date: string;
  counts: TeamProgress["counts"];
  points: number;
  total: number;
  meets: { points: string[]; total: string[] };
};

export type PublicTeamProgress = TeamProgress & { timeline: SeasonSnapshot[] };

export const competitiveGroups = [
  "Prep",
  "Age Groupers",
  "Juniors",
  "Seniors",
] as const;

export function seasonSnapshot(
  date: string,
  counts: TeamProgress["counts"],
  meets: SeasonSnapshot["meets"] = { points: [], total: [] },
): SeasonSnapshot {
  return {
    date,
    counts: { ...counts },
    points: pointsForCounts(counts),
    total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    meets,
  };
}

/** End-of-day standings for eligible swims. Only the signed-in view supplies meet labels. */
export function buildSeasonTimeline<
  T extends ScoringRace & { athleteId: string },
>(
  swims: T[],
  sets: StandardSet[],
  { seasonStart, asOf }: Pick<TeamProgress, "seasonStart" | "asOf">,
  meetName?: (swim: T) => string,
) {
  const races = swims
    .filter((swim) => {
      const date = swim.date.slice(0, 10);
      return (
        date >= seasonStart && date <= asOf && Number.isFinite(Date.parse(date))
      );
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const best = new Map<string, MotivationalRank["tier"]>();
  const counts = Object.fromEntries(
    motivationalRanks.map(({ tier }) => [tier, 0]),
  );
  const timeline: SeasonSnapshot[] = [];
  const pointMeets = new Set<string>();
  const eventMeets = new Set<string>();
  function record(date: string) {
    timeline.push(
      seasonSnapshot(date, counts, {
        points: [...pointMeets].sort(),
        total: [...eventMeets].sort(),
      }),
    );
    pointMeets.clear();
    eventMeets.clear();
  }

  let day = seasonStart;
  for (const swim of races) {
    const rank = motivationalRankForRace(swim, sets);
    if (!rank) continue;
    const key = JSON.stringify([swim.athleteId, swim.event, swim.course]);
    const previous = best.get(key);
    const { tier } = rank.rank;
    if (pointsForRank(tier) <= pointsForRank(previous)) continue;
    const date = swim.date.slice(0, 10);
    if (date !== day) {
      record(day);
      day = date;
    }
    const meet = meetName?.(swim);
    if (meet) pointMeets.add(meet);
    // A promotion earns extra points without adding another ranked event.
    if (previous) counts[previous]--;
    else if (meet) eventMeets.add(meet);
    counts[tier]++;
    best.set(key, tier);
  }
  record(day);
  if (day !== asOf) record(asOf);
  return timeline;
}
