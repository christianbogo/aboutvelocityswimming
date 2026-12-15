import type { Race } from "@/features/swimming/domain/times";

export function collegeTeamLabel(race: Race | null) {
  if (race?.resultOrigin !== "college") return "";
  return race.teamName ? `College · ${race.teamName}` : "College";
}
