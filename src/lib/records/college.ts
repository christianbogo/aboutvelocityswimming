import {
  raceAgeGroup,
  recordEvents,
  recordKey,
  validTime,
  type Race,
} from "@/features/swimming/domain/times";
import type { PublicRecordBoard } from "./types";

const events = new Map(["SCY", "LCM"].map((course) => [
  course, new Set(recordEvents(course, [])),
]));

/**
 * Compare reviewed individual swims against the published winners of each
 * slot. The club feed is a projection of winners, not a full results archive,
 * so never use its races to reconstruct slots the database did not award.
 */
export function collegeRecordChanges(
  club: Pick<PublicRecordBoard, "races" | "records">,
  college: Race[],
) {
  const byId = new Map(club.races.map((race) => [race.id, race]));
  const changes = new Map<string, Race[]>();
  for (const race of college) {
    if (race.resultOrigin !== "college" || !race.team.startsWith("college-") ||
        !race.athleteId || !race.athleteName || !race.teamName || !race.id || byId.has(race.id) ||
        !validTime(race) || race.relayLeg != null || race.event.endsWith("-R") ||
        !events.get(race.course)?.has(race.event) ||
        (race.gender !== "F" && race.gender !== "M")) continue;

    // An unverified age can never be inferred from a college season or class.
    const age = Number.isInteger(race.ageAtSwim) ? raceAgeGroup(race) : "";
    for (const group of age ? [age, "Open"] : ["Open"]) {
      const slot = recordKey(race.course, group, race.event, race.gender);
      const holders = changes.get(slot) ??
        (club.records[slot] ?? []).flatMap((id) => byId.get(id) ?? []);
      if (!holders.length || race.time < holders[0].time) {
        changes.set(slot, [race]);
      } else if (race.time === holders[0].time) {
        // Match the database tie rule: one appearance per athlete, earliest
        // performance first. An identical same-day club time keeps its credit.
        const previous = holders.find((holder) => holder.athleteId === race.athleteId);
        if (previous && previous.date <= race.date) continue;
        changes.set(slot, [...holders.filter((holder) => holder !== previous), race]);
      }
    }
  }
  if (!changes.size) return;

  const winners = new Map<string, Race>();
  const records: PublicRecordBoard["records"] = {};
  for (const [slot, holders] of changes) {
    holders.sort((a, b) => a.date.localeCompare(b.date) || a.athleteId.localeCompare(b.athleteId));
    records[slot] = holders.map((race) => {
      if (!byId.has(race.id)) winners.set(race.id, race);
      return race.id;
    });
  }
  return { records, races: [...winners.values()] };
}
