import {
  initialFilters,
  matches,
  matchesAgeGroup,
  type Race,
} from "@/features/swimming/domain/times";
import type { TimesInput } from "@/features/swimming/domain/times-query";

/** Search by athlete happens after ranking, so a search preserves the full field's ranks. */
export function matchesCollegeRace(race: Race, input: TimesInput) {
  const year = race.date.slice(0, 4);
  const groups = Array.isArray(input.ageGroups) ? input.ageGroups : [];
  return (
    (!input.athleteId || race.athleteId === input.athleteId) &&
    (!input.status || race.status === input.status) &&
    (!input.meetSearch ||
      race.meet
        .toLowerCase()
        .includes(String(input.meetSearch).toLowerCase())) &&
    (input.ageAtSwim == null || race.ageAtSwim === input.ageAtSwim) &&
    (!input.ageGroup ||
      input.ageGroup === "Open" ||
      matchesAgeGroup(race, String(input.ageGroup))) &&
    (!input.startYear || year >= String(input.startYear)) &&
    (!input.endYear || year <= String(input.endYear)) &&
    matches(race, {
      ...initialFilters,
      course: input.course === "ALL" ? "" : String(input.course || ""),
      event: String(input.event || ""),
      genders: Array.isArray(input.genders) ? input.genders : [],
      ageGroups: groups.includes("Open") ? [] : groups,
      round: String(input.round || ""),
      year: String(input.year || ""),
      startDate: String(input.startDate || ""),
      endDate: String(input.endDate || ""),
      official: String(input.official || ""),
      relay: input.relay === true,
    })
  );
}
