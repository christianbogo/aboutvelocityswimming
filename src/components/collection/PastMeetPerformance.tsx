"use client";

import { useMemo } from "react";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import {
  eventLabel,
  rounds,
  type Race,
} from "@/features/swimming/domain/times";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import { meetPerformance } from "./meet-performance";
import { motivationalRankForRace } from "./motivational-ranks";
import { eligibleTeamRace, type TeamMeet } from "./team-data";
import s from "./PastMeetPerformance.module.css";

const day = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function signed(value: number) {
  return `${value < 0 ? "−" : value > 0 ? "+" : ""}${Math.abs(value).toFixed(2)}`;
}

function EventName({ race }: { race: Race }) {
  const label = eventLabel(race.event);
  const [distance, ...stroke] = label.split(" ");
  const details = [
    race.course,
    rounds[race.round] || race.round,
    race.datePrecision !== "meet" &&
      day.format(new Date(race.date.slice(0, 10))),
    race.resultOrigin === "relay_leadoff" && "Relay leadoff",
    race.official === false && "Unofficial",
    race.moderationStatus === "flagged"
      ? "Flagged"
      : race.calculationEligible === false && "Excluded from calculations",
  ];
  return (
    <th scope="row">
      <span className={s.event}>
        <span>{distance}</span> <span>{stroke.join(" ")}</span>
      </span>
      <small>{details.filter(Boolean).join(" · ")}</small>
    </th>
  );
}

export default function PastMeetPerformance({
  meet,
  races,
  sets,
}: {
  meet: TeamMeet;
  races: Race[];
  sets: StandardSet[];
}) {
  const report = useMemo(
    () => meetPerformance(meet, races, sets),
    [meet, races, sets],
  );
  if (!report.results.length) {
    return <p role="status">No individual results recorded for this meet.</p>;
  }

  return (
    <div className={s.performance}>
      <dl className={s.summary} aria-label="Meet summary">
        <div>
          <dt>Swims</dt>
          <dd>{report.swimCount}</dd>
        </div>
        <div>
          <dt>Time drops</dt>
          <dd>{report.droppedCount}</dd>
        </div>
        <div>
          <dt>Total dropped</dt>
          <dd>{(report.totalDroppedMs / 1000).toFixed(2)}s</dd>
        </div>
      </dl>
      <table className={s.results} aria-label="Individual results">
        <thead>
          <tr>
            <th scope="col">Event</th>
            <th scope="col" className={s.best}>
              Pre-meet best
            </th>
            <th scope="col">Result</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {report.results.map(({ race, before, deltaMs, deltaPercent }) => {
            const rank = eligibleTeamRace(race)
              ? motivationalRankForRace(race, sets)?.rank
              : null;
            const result =
              race.status && race.status !== "OK"
                ? race.status
                : formatSwimTime(race.time > 0 ? race.time : null);
            const best = before ? formatSwimTime(before.time) : "No prior time";
            return (
              <tr key={race.id}>
                <EventName race={race} />
                <td className={s.best}>
                  {before ? best : <small>{best}</small>}
                </td>
                <td>
                  <strong>{result}</strong>
                  {rank && (
                    <small className={s.rank}>
                      <MotivationalRankIcon tier={rank.tier} size={16} />
                      {rank.tier}
                    </small>
                  )}
                  <small className={s.mobileBest}>
                    {before ? `Pre-meet best ${best}` : best}
                  </small>
                </td>
                <td
                  className={s.change}
                  data-change={
                    deltaMs == null || deltaMs === 0
                      ? undefined
                      : deltaMs < 0
                        ? "drop"
                        : "add"
                  }
                >
                  {deltaMs == null ? "—" : `${signed(deltaMs / 1000)}s`}
                  {deltaPercent != null && (
                    <small>{signed(deltaPercent)}%</small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
