import { ArrowUpRight } from "lucide-react";
import type { Race } from "@/features/swimming/domain/times";
import { collegeTeamLabel } from "./college-team-label";

export default function CollegeSource({
  race,
  className,
}: {
  race: Race;
  className?: string;
}) {
  const label = collegeTeamLabel(race);
  if (!race.collegeSource?.startsWith("https://"))
    return <span className={className}>{label}</span>;
  return (
    <a
      className={className}
      href={race.collegeSource}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label} <ArrowUpRight size={13} aria-hidden="true" />
      <span className="sr-only">View result source in a new tab</span>
    </a>
  );
}
