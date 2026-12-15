import { buildCoachMeetBreakdown } from "@/components/coach/meet-breakdown";
import { isCalendarDate } from "@/features/swim-resources/lib/domain/date";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import type { Race } from "@/features/swimming/domain/times";
import { compareEvents } from "./event-layout";
import { teamBests, type TeamMeet } from "./team-data";

function individualResult(race: Race) {
  return !race.relay && (!race.split || race.resultOrigin === "relay_leadoff");
}

function startDay(race: Race) {
  const start = race.meetStartDate?.slice(0, 10);
  const day = race.date.slice(0, 10);
  return isCalendarDate(start) && start <= day ? start : day;
}

function meetKey(race: Race) {
  // Avoid merging recurring meets by name when the feed has no identifier.
  return (
    race.meetId?.trim() ||
    `history:${startDay(race)}:${race.meet.trim() || race.id}`
  );
}

export function pastMeetCatalog(races: Race[]): TeamMeet[] {
  const meets = new Map<string, TeamMeet>();
  for (const race of races) {
    const day = race.date.slice(0, 10);
    if (!individualResult(race) || !isCalendarDate(day)) continue;
    const id = meetKey(race);
    const start = startDay(race);
    const end = race.meetEndDate?.slice(0, 10);
    const date = isCalendarDate(end) && end >= day ? end : day;
    const meet = meets.get(id);
    if (!meet) {
      meets.set(id, {
        id,
        name: race.meet.trim() || "Unnamed meet",
        start,
        date,
      });
    } else {
      if (start < meet.start) meet.start = start;
      if (date > meet.date) meet.date = date;
    }
  }
  return [...meets.values()].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
}

const roundOrder = ["P", "S", "F", "TT"];

/** The caller supplies the selected athlete's complete individual history. */
export function meetPerformance(
  meet: TeamMeet,
  races: Race[],
  sets: StandardSet[],
) {
  const swims: Race[] = [];
  const before: Race[] = [];
  for (const race of races) {
    if (!individualResult(race) || !isCalendarDate(race.date.slice(0, 10)))
      continue;
    if (meetKey(race) === meet.id) swims.push(race);
    else if (race.date.slice(0, 10) < meet.start) before.push(race);
  }

  const overview = buildCoachMeetBreakdown(
    { meet, swims, before: teamBests(before) },
    [],
    sets,
  );
  // Present a swimmer's rounds in race order, keeping the same baseline throughout.
  const results = overview.results.toSorted(
    ({ race: a }, { race: b }) =>
      a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) ||
      compareEvents(a.event, b.event) ||
      roundOrder.indexOf(a.round) - roundOrder.indexOf(b.round) ||
      a.id.localeCompare(b.id),
  );
  return {
    results,
    swimCount: overview.swimCount,
    droppedCount: overview.droppedCount,
    totalDroppedMs: overview.totalDroppedMs,
  };
}
