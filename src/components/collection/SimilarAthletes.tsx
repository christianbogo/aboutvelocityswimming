"use client";

import Link from "next/link";
import { ArrowUpRight, Swords, Users } from "lucide-react";
import type {
  AthleteMatch,
  ComparisonCourse,
} from "@/features/swimming/domain/athlete-comparisons";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { eventLabel } from "@/features/swimming/domain/times";
import { athleteTimesHref } from "./times-url-state";
import { courseNames } from "./times-courses";
import { useAthleteComparisons } from "./use-athlete-comparisons";
import s from "./SimilarAthletes.module.css";

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : word === "loss" ? "es" : "s"}`;
}

function MatchCard({
  match,
  nemesis,
  course,
}: {
  match: AthleteMatch;
  nemesis: boolean;
  course: ComparisonCourse;
}) {
  return (
    <li>
      <Link
        className={s.card}
        href={athleteTimesHref(match.athleteId, course)}
        prefetch={false}
        aria-label={`View ${match.name}’s times`}
      >
        <span className={s.cardTitle}>
          <span className={s.identity}>
            <strong>{match.name}</strong>
            <span>{match.ageGroup.replace("-", "–")} at latest swim</span>
          </span>
          <ArrowUpRight size={18} aria-hidden="true" />
        </span>
        {nemesis ? (
          <span className={s.reason}>
            <strong>{plural(match.sharedRaces, "matchup")}</strong> across{" "}
            {plural(match.sharedMeets, "meet")}
            <br />
            You: {plural(match.wins, "win")} · {plural(match.losses, "loss")}
            {match.ties > 0 ? ` · ${plural(match.ties, "tie")}` : ""}
          </span>
        ) : (
          <span className={s.reason}>
            <strong>{match.averageGapPercent.toFixed(1)}% apart</strong> on
            average across {plural(match.sharedEvents, "shared event")}
          </span>
        )}
        {match.closestEvent ? (
          <span className={s.race}>
            <span>
              {nemesis ? "Closest matchup" : "Closest best"} ·{" "}
              {eventLabel(match.closestEvent.event)} ·{" "}
              {match.closestEvent.course}
            </span>
            <span className={s.times}>
              <span>
                You{" "}
                <strong>{formatSwimTime(match.closestEvent.yourTime)}</strong>
              </span>
              <span>
                Them{" "}
                <strong>{formatSwimTime(match.closestEvent.theirTime)}</strong>
              </span>
            </span>
          </span>
        ) : null}
      </Link>
    </li>
  );
}

type ComparisonProps = {
  athleteId: string;
  course: ComparisonCourse;
};

export default function SimilarAthletes(props: ComparisonProps) {
  return (
    <ComparisonSection key={`${props.athleteId}:${props.course}`} {...props} />
  );
}

function ComparisonSection({ athleteId, course }: ComparisonProps) {
  const { section, data, error, loading, retry } = useAthleteComparisons(
    athleteId,
    course,
  );
  return (
    <section
      ref={section}
      className={s.section}
      aria-label="Athlete comparisons"
      aria-busy={loading}
    >
      <div className={s.heading}>
        <h3>Similar athletes &amp; Nemeses</h3>
        <p>
          Last 24 months ·{" "}
          {course === "ALL" ? "All courses" : courseNames[course]}
        </p>
      </div>
      {error ? (
        <div className={s.status} role="status">
          <p>
            We couldn’t load athlete comparisons. Your Highlights are still
            available.
          </p>
          <button className={s.retry} type="button" onClick={retry}>
            Try again
          </button>
        </div>
      ) : !data || data.status === "pending" ? (
        <div className={s.status} role="status">
          <p>
            {data?.status === "pending"
              ? "Preparing comparisons. Check back soon as more matches become available."
              : "Loading athlete comparisons…"}
          </p>
        </div>
      ) : (
        <>
          <div className={s.groups}>
            <section className={s.group} aria-label="Similar athletes">
              <div className={s.groupHeader}>
                <h4>
                  <Users size={19} aria-hidden="true" />
                  Similar athletes
                </h4>
                <p className={s.context}>
                  Close times across shared events in the same racing age group.
                </p>
              </div>
              {data.similar.length ? (
                <ul className={s.list}>
                  {data.similar.slice(0, 3).map((match) => (
                    <MatchCard
                      key={match.athleteId}
                      match={match}
                      course={course}
                      nemesis={false}
                    />
                  ))}
                </ul>
              ) : (
                <p className={s.context}>
                  No close matches yet. More recent swims across shared events
                  will help.
                </p>
              )}
            </section>
            <section className={s.group} aria-label="Nemeses">
              <div className={s.groupHeader}>
                <h4>
                  <Swords size={19} aria-hidden="true" />
                  Nemeses
                </h4>
                <p className={s.context}>
                  Familiar competition from repeated meet matchups.
                </p>
              </div>
              {data.nemeses.length ? (
                <ul className={s.list}>
                  {data.nemeses.slice(0, 3).map((match) => (
                    <MatchCard
                      key={match.athleteId}
                      match={match}
                      course={course}
                      nemesis
                    />
                  ))}
                </ul>
              ) : (
                <p className={s.context}>
                  No recurring rivals yet. This grows as you share more meets
                  and events.
                </p>
              )}
            </section>
          </div>
          <p className={s.context}>
            Comparisons use recent swims, regardless of the best-times date
            filter. Matchups compare each swimmer’s fastest eligible time in the
            same meet, date, event, course, and round, even if they swam in
            different heats.
          </p>
          {data.updatedAt ? (
            <p className={s.updated}>
              Updated{" "}
              <time dateTime={data.updatedAt}>
                {new Date(data.updatedAt).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </time>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
