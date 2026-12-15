"use client";

import Link from "next/link";
import { ArrowUpRight, Swords } from "lucide-react";
import type {
  ComparisonCourse,
  NemesisMatch,
} from "@/features/swimming/domain/athlete-comparisons";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { eventLabel } from "@/features/swimming/domain/times";
import { athleteTimesHref } from "./times-url-state";
import { courseNames } from "./times-courses";
import { useAthleteComparisons } from "./use-athlete-comparisons";
import s from "./Nemeses.module.css";

function RankedAthlete({
  match,
  rank,
  course,
}: {
  match: NemesisMatch;
  rank: number;
  course: ComparisonCourse;
}) {
  const { closestEvent: closest } = match;
  return (
    <li className={s.row}>
      <span className={s.rank}>#{rank}</span>
      <Link
        className={s.athlete}
        href={athleteTimesHref(match.athleteId, course)}
        prefetch={false}
        aria-label={`View ${match.name}’s times`}
      >
        <span>{match.name}</span>
        <ArrowUpRight size={14} aria-hidden="true" />
      </Link>
      <span className={s.score} aria-label={`Nemesis score ${match.qualityScore} out of 100`}>
        {match.qualityScore}<small>/100</small>
      </span>
      <p className={s.detail}>
        {match.averageGapPercent.toFixed(1)}% apart across {match.sharedEvents} shared{" "}
        {match.sharedEvents === 1 ? "event" : "events"}
      </p>
      <p className={s.detail}>
        Closest best · {eventLabel(closest.event)} {closest.course} · You{" "}
        <strong>{formatSwimTime(closest.yourTime)}</strong> · Them{" "}
        <strong>{formatSwimTime(closest.theirTime)}</strong>
      </p>
    </li>
  );
}

type ComparisonProps = {
  athleteId: string;
  course: ComparisonCourse;
};

export default function Nemeses(props: ComparisonProps) {
  return <NemesesSection key={`${props.athleteId}:${props.course}`} {...props} />;
}

function NemesesSection({ athleteId, course }: ComparisonProps) {
  const { section, data, error, loading, retry } = useAthleteComparisons(athleteId, course);
  return (
    <section ref={section} className={s.section} aria-label="Nemeses" aria-busy={loading}>
      <div className={s.heading}>
        <h3><Swords size={18} aria-hidden="true" />Nemeses</h3>
        <p>Velocity only · All years · {course === "ALL" ? "All courses" : courseNames[course]}</p>
      </div>
      {error ? (
        <div className={s.status} role="status">
          <p>We couldn’t load the nemesis rankings.</p>
          <button type="button" className={s.retry} onClick={retry}>Try again</button>
        </div>
      ) : !data || data.status === "pending" ? (
        <p className={s.context} role="status">
          {data?.status === "pending" ? "Preparing nemesis rankings…" : "Loading nemeses…"}
        </p>
      ) : (
        <>
          {data.topEvents.length > 0 && (
            <p className={s.context}>
              Your {data.topEvents.length === 1 ? "top event" : "top events"} ·{" "}
              {data.topEvents.map(({ event, course: eventCourse }) =>
                `${eventLabel(event)}${course === "ALL" ? ` ${eventCourse}` : ""}`
              ).join(" · ")}
            </p>
          )}
          {data.nemeses.length ? (
            <ol className={s.list} role="list" aria-label="Nemesis rankings">
              {data.nemeses.slice(0, 5).map((match, index) => (
                <RankedAthlete key={match.athleteId} match={match} rank={index + 1} course={course} />
              ))}
            </ol>
          ) : (
            <p className={s.context}>
              {data.topEvents.length
                ? "No nemeses found for these events."
                : "No eligible best times are available for this course selection."}
            </p>
          )}
          {data.topEvents.length > 0 && (
            <details className={s.method}>
              <summary>How scores work</summary>
              <p>
                Your strongest events are ranked by motivational standards and
                historical standing. Each counts equally. We compare best times
                from any year in the same event, course, gender, and age group
                at the time of the swim.
                An exact match earns 100 points for that event, a 5% gap earns 50,
                and a missing event earns zero. The nemesis score averages those points.
              </p>
            </details>
          )}
          {data.updatedAt && (
            <p className={s.updated}>
              Updated{" "}
              <time dateTime={data.updatedAt}>
                {new Date(data.updatedAt).toLocaleDateString("en-US", {
                  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
                })}
              </time>
            </p>
          )}
        </>
      )}
    </section>
  );
}
