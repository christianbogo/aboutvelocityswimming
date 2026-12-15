import CollegePage from "@/components/collection/CollegePage";
import { colleges, collegeSwimmers } from "@/data/college-swimmers";
import { getCollegeRaces } from "@/lib/college/results";
import { toolDirectory } from "@/lib/tool-directory";

export const metadata = {
  title: "College | Velocity Swimming",
  description: toolDirectory.college.description,
};

export default function Page() {
  // Load the underlying results only when someone opens a swimmer's card.
  const counts = new Map<string, number>();
  for (const { athleteId } of getCollegeRaces())
    counts.set(athleteId, (counts.get(athleteId) ?? 0) + 1);
  const swimmers = collegeSwimmers.map(({ name, alias, teams, athleteId }) => ({
    name,
    alias,
    results:
      athleteId && counts.has(athleteId)
        ? { athleteId, count: counts.get(athleteId)! }
        : undefined,
    teams: teams.map((team) => ({ ...team, ...colleges[team.college] })),
  }));
  return <CollegePage swimmers={swimmers} />;
}
