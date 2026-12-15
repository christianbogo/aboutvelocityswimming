import Link from "next/link";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import {
  motivationalRankForRace,
  motivationalRanks,
} from "./motivational-ranks";
import { eventLabel, type Race } from "./times-data";
import type { RankCounts } from "./team-data";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import s from "./TeamPage.module.css";

export function athleteHref(id: string) {
  return `/tools/my-times?${new URLSearchParams({ myAthlete: id })}`;
}
export function Counts({
  counts,
  changes = false,
  showIcons = true,
  showLabels = false,
}: {
  counts: RankCounts;
  changes?: boolean;
  showIcons?: boolean;
  showLabels?: boolean;
}) {
  return (
    <span className={changes ? s.additionCounts : s.counts}>
      {motivationalRanks.map(({ tier, name }) => {
        const count = counts[tier] ?? 0;
        const value = changes && count > 0 ? `+${count}` : String(count);
        if (changes && count <= 0) return null;
        return (
          <span
            key={tier}
            className={s.count}
            title={`${name}: ${value}`}
            aria-label={`${name}: ${value}`}
          >
            {showIcons && (
              <MotivationalRankIcon tier={tier} size={23} decorative />
            )}
            {showLabels && <small>{name}</small>}
            <span className={count > 0 && changes ? s.positive : undefined}>
              {value}
            </span>
          </span>
        );
      })}
    </span>
  );
}
export function SwimList({
  races,
  sets,
  names = false,
}: {
  races: Race[];
  sets: StandardSet[];
  names?: boolean;
}) {
  return (
    <ul className={s.swims}>
      {races.map((race) => {
        const rank = motivationalRankForRace(race, sets);
        return (
          <li key={race.id}>
            <span className={s.swimName}>
              {names && (
                <Link href={athleteHref(race.athleteId)}>
                  {race.athleteName || "Athlete"}
                </Link>
              )}
              <span>
                {eventLabel(race.event)} <small>{race.course}</small>
              </span>
            </span>
            <strong>
              {race.status === "OK" ? formatSwimTime(race.time) : race.status}
            </strong>
            <span className={s.swimRank}>
              {rank ? (
                <MotivationalRankIcon tier={rank.rank.tier} size={24} />
              ) : (
                <span aria-label="Unranked">—</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
