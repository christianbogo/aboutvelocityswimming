import "server-only";
import { createHash } from "node:crypto";
import { colleges, collegeSwimmers } from "@/data/college-swimmers";
import documents from "@/data/college-results.json";
import type { Race } from "@/features/swimming/domain/times";

function digest(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 24);
}

export const collegeResultsVersion = digest([
  documents,
  collegeSwimmers,
  colleges,
]);

const swimmers = new Map(
  collegeSwimmers.map((swimmer) => [swimmer.name, swimmer]),
);
const races = documents.flatMap(({ meet, date, end, source, swims }) => {
  const meetId = "college-meet-" + digest([meet, date, end]);
  return swims.map(
    ({ athlete, college, gender, event, time, round, age, page }): Race => {
      const swimmer = swimmers.get(athlete);
      const team = swimmer?.teams.find((t) => t.college === college);
      if (!swimmer?.athleteId || !team)
        throw new Error(
          "Unmatched college result for " + athlete + " at " + college,
        );

      const athleteId = swimmer.athleteId;
      return {
        id: "college-" + digest([athleteId, college, date, event, round, time]),
        resultType: "swim",
        resultOrigin: "college",
        collegeSource: page ? source + "#page=" + page : source,
        athleteId,
        athleteName: swimmer.name,
        team: "college-" + college,
        teamName: colleges[team.college].name + (team.club ? " Club" : ""),
        meetId,
        meet,
        date,
        ...(end
          ? {
              datePrecision: "meet" as const,
              meetStartDate: date,
              meetEndDate: end,
            }
          : {}),
        gender,
        ageAtSwim: age,
        course: "SCY",
        event,
        time,
        round,
        status: "OK",
        official: team.club ? null : true,
        relay: false,
      };
    },
  );
});

export function getCollegeRaces() {
  return races;
}
