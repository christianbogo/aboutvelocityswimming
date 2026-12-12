import {
  buildTeamMeet,
  countRanks,
  eligibleTeamRace,
  rankAdditionRaces,
  teamBests,
  type TeamMeetData,
  type TeamMember,
} from "@/components/collection/team-data";
import { compareEvents } from "@/components/collection/event-layout";
import { motivationalRankForRace, motivationalRanks, type MotivationalRank } from "@/components/collection/motivational-ranks";
import type { Race } from "@/components/collection/times-data";
import type { StandardSet } from "@/features/swim-resources/types/schema";

export interface MeetRaceComparison {
  race: Race;
  /** Best recorded time before the meet, not an entry or seed time. */
  before: Race | null;
  /** Result minus pre-meet best: negative means a time drop. */
  deltaMs: number | null;
  deltaPercent: number | null;
}

export interface MeetSwimSummary {
  swimCount: number;
  droppedCount: number;
  totalDroppedMs: number;
  comparableCount: number;
}

export interface MeetRankUp {
  athleteId: string;
  name: string;
  comparison: MeetRaceComparison;
  /** Rank of the same pre-meet best used in the time comparison. */
  beforeRank: MotivationalRank | null;
  afterRank: MotivationalRank;
  ranksGained: number;
}

function day(value: string) {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function comparableRace(race: Race) {
  return eligibleTeamRace(race) && day(race.date) !== null && Boolean(race.athleteId) &&
    /^[1-9]\d*_(FR|BK|BR|FL|IM)$/.test(race.event) && ["SCY", "LCM", "SCM"].includes(race.course);
}

function raceKey(race: Race) {
  return JSON.stringify([race.athleteId, race.event, race.course]);
}

/** Intermediate splits and relay records are not extra individual starts. */
function recordedStart(race: Race) {
  return !race.relay && (!race.split || race.resultOrigin === "relay_leadoff") &&
    ["OK", "DQ", "DNF"].includes(race.status.trim().toUpperCase());
}

function summarize(results: MeetRaceComparison[]): MeetSwimSummary {
  const comparable = results.filter(result => result.deltaMs !== null);
  const drops = comparable.filter(result => result.deltaMs! < 0);
  return {
    swimCount: results.filter(result => recordedStart(result.race)).length,
    droppedCount: drops.length,
    totalDroppedMs: drops.reduce((sum, result) => sum - result.deltaMs!, 0),
    comparableCount: comparable.length,
  };
}

function compareResults(a: MeetRaceComparison, b: MeetRaceComparison) {
  return (a.deltaMs ?? Infinity) - (b.deltaMs ?? Infinity) ||
    compareEvents(a.race.event, b.race.event) ||
    a.race.course.localeCompare(b.race.course) ||
    (a.race.athleteName ?? "").localeCompare(b.race.athleteName ?? "") ||
    a.race.athleteId.localeCompare(b.race.athleteId) ||
    a.race.date.localeCompare(b.race.date) ||
    a.race.round.localeCompare(b.race.round) ||
    a.race.id.localeCompare(b.race.id);
}

/** Match the times visible in event tables, including flagged recorded times. */
function compareEventResults(a: MeetRaceComparison, b: MeetRaceComparison) {
  const time = ({ race }: MeetRaceComparison) => race.status === "OK" && Number.isFinite(race.time) && race.time > 0 ? race.time : Infinity;
  return time(a) - time(b) || compareResults(a, b);
}

/**
 * Keep Team's rank gains and highlights while adding exact-course comparisons.
 * All result records stay visible, including starts without a usable time.
 */
export function buildCoachMeetBreakdown(data: TeamMeetData, roster: TeamMember[], sets: StandardSet[]) {
  const ranks = buildTeamMeet(data, roster, sets);
  const start = data.meet ? day(data.meet.start) : null;
  const end = data.meet ? day(data.meet.date) : null;
  const eligibleBefore = data.before.filter(race =>
    comparableRace(race) && (!data.meet || (start && race.meetId !== data.meet.id && day(race.date)! < start)),
  );
  const before = new Map(teamBests(eligibleBefore).map(race => [raceKey(race), race]));
  const results: MeetRaceComparison[] = data.swims.map(race => {
    const candidate = before.get(raceKey(race));
    const raceDay = day(race.date);
    const baseline = candidate && (start || (raceDay && day(candidate.date)! < raceDay)) ? candidate : null;
    const withinMeet = !data.meet || (start && end && raceDay && raceDay >= start && raceDay <= end);
    const deltaMs = baseline && comparableRace(race) && withinMeet ? race.time - baseline.time : null;
    return { race, before: baseline, deltaMs, deltaPercent: deltaMs !== null && baseline ? deltaMs / baseline.time * 100 : null };
  }).sort(compareResults);
  const athletes = ranks.athletes.map(athlete => {
    const athleteResults = results.filter(result => result.race.athleteId === athlete.athleteId);
    return { ...athlete, results: athleteResults, ...summarize(athleteResults) };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.athleteId.localeCompare(b.athleteId));
  const byEvent = new Map<string, MeetRaceComparison[]>();
  for (const result of results) {
    const key = `${result.race.event}_${result.race.course}`;
    const group = byEvent.get(key) ?? [];
    group.push(result);
    byEvent.set(key, group);
  }
  const events = [...byEvent].map(([id, eventResults]) => {
    const { event, course } = eventResults[0].race;
    // One swimmer contributes once to event ranking, even after prelims and finals.
    const bestByAthlete = new Map<string, MeetRaceComparison>();
    for (const result of eventResults) {
      if (result.deltaPercent === null) continue;
      const previous = bestByAthlete.get(result.race.athleteId);
      if (!previous || result.race.time < previous.race.time ||
        (result.race.time === previous.race.time && result.race.id < previous.race.id)) {
        bestByAthlete.set(result.race.athleteId, result);
      }
    }
    const compared = [...bestByAthlete.values()];
    const additions = rankAdditionRaces(
      data.before.filter(race => race.event === event && race.course === course),
      eventResults.map(result => result.race),
      sets,
    );
    return {
      id, event, course, results: [...eventResults].sort(compareEventResults), ...summarize(eventResults),
      swimmerCount: new Set(eventResults.filter(result => recordedStart(result.race)).map(result => result.race.athleteId)).size,
      changes: countRanks(additions, sets),
      additions,
      comparedSwimmerCount: compared.length,
      averageDeltaPercent: compared.length ? compared.reduce((sum, result) => sum + result.deltaPercent!, 0) / compared.length : null,
    };
  }).sort((a, b) => (a.averageDeltaPercent ?? Infinity) - (b.averageDeltaPercent ?? Infinity) ||
    compareEvents(a.event, b.event) || a.course.localeCompare(b.course) || a.id.localeCompare(b.id));
  const summary = summarize(results);
  const athleteCount = athletes.filter(athlete => athlete.swimCount > 0).length;
  const mostImprovedAthletes = athletes.filter(athlete => athlete.totalDroppedMs > 0)
    .sort((a, b) => b.totalDroppedMs - a.totalDroppedMs || a.name.localeCompare(b.name) || a.athleteId.localeCompare(b.athleteId));
  const biggestTimeDrops = results.filter(result => result.deltaPercent !== null && result.deltaPercent < 0)
    .sort((a, b) => a.deltaPercent! - b.deltaPercent! || compareResults(a, b));

  // The feed provides the pre-meet best, not a complete rank history. Use that
  // same baseline for the transition and the time comparison shown to coaches.
  const rankLevel = (rank: MotivationalRank | null) => motivationalRanks.findIndex(item => item.tier === rank?.tier);
  const rankableResults = results.filter(({ race }) => {
    const raceDay = day(race.date);
    return comparableRace(race) && (!data.meet || (start && end && raceDay && raceDay >= start && raceDay <= end));
  });
  // First recorded completions, not lifetime firsts; rounds share one event/course key.
  const firstCompletionCount = new Set(rankableResults.filter(result => result.before === null).map(result => raceKey(result.race))).size;
  const comparisons = new Map(rankableResults.map(comparison => [comparison.race.id, comparison]));
  const names = new Map(athletes.map(athlete => [athlete.athleteId, athlete.name]));
  const rankUps: MeetRankUp[] = rankAdditionRaces(eligibleBefore, rankableResults.map(result => result.race), sets).flatMap(race => {
    const afterRank = motivationalRankForRace(race, sets)?.rank;
    if (!afterRank) return [];
    const comparison = comparisons.get(race.id)!;
    const beforeRank = comparison.before ? motivationalRankForRace(comparison.before, sets)?.rank ?? null : null;
    const ranksGained = rankLevel(afterRank) - rankLevel(beforeRank);
    return ranksGained > 0 ? [{
      athleteId: race.athleteId,
      name: names.get(race.athleteId) || race.athleteName || "Unknown athlete",
      comparison,
      beforeRank,
      afterRank,
      ranksGained,
    }] : [];
  }).sort((a, b) => rankLevel(b.afterRank) - rankLevel(a.afterRank) || b.ranksGained - a.ranksGained ||
    a.name.localeCompare(b.name) || compareResults(a.comparison, b.comparison));

  return {
    ...ranks, athletes, events, results, ...summary,
    athleteCount,
    firstCompletionCount,
    averageSwimsPerAthlete: athleteCount ? summary.swimCount / athleteCount : 0,
    averageBestsPerAthlete: athleteCount ? summary.droppedCount / athleteCount : 0,
    mostImprovedAthletes,
    biggestTimeDrops,
    rankUps,
  };
}
