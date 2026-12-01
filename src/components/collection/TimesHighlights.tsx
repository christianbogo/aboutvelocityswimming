import { useId, type CSSProperties } from "react";
import { ChevronRight, Gem, Medal } from "lucide-react";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import type { MyTimesEvent } from "@/features/swimming/domain/times-query";
import { eventLabel } from "@/features/swimming/domain/times";
import { motivationalRanks } from "./motivational-ranks";
import { pointsForRank } from "./rank-points";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import { rankHighlights, type TimesHighlight } from "./times-highlights";
import { SkeletonText } from "./LoadingSkeleton";
import { GemFamilyChart } from "./GemFamilyChart";
import { eventColumn } from "./event-layout";
import SimilarAthletes from "./SimilarAthletes";
import type { ComparisonCourse } from "@/features/swimming/domain/athlete-comparisons";
import s from "./TimesHighlights.module.css";

function raceDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString(
    "en-US",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    },
  );
}

function HighlightCard({
  highlight: { event, rank, margin },
  position,
  mixedCourses,
  onRankings,
}: {
  highlight: TimesHighlight;
  position: number;
  mixedCourses: boolean;
  onRankings: (event: MyTimesEvent) => void;
}) {
  const { race } = event;
  const descriptionId = `${useId()}-${race.course}-${event.event}`;
  const featured = position <= 3;
  const hasTeamRank = event.allTimeRank != null && event.allTimeRank > 0;
  return (
    <li className={s.item}>
      <button
        type="button"
        className={`${s.card} ${featured ? s.featured : s.compact}`}
        data-highlight-size={featured ? "featured" : "compact"}
        data-rank={rank?.rank.tier}
        style={
          {
            "--rank-color": rank?.rank.color ?? "var(--accent)",
          } as CSSProperties
        }
        aria-label={`View ${eventLabel(event.event)}${mixedCourses ? ` ${race.course}` : ""} rankings`}
        aria-describedby={descriptionId}
        onClick={() => onRankings(event)}
      >
        <span id={descriptionId} className="sr-only">
          Best time {formatSwimTime(race.time)} in {race.course}.
          {rank
            ? ` ${rank.rank.name}, ${rank.rank.tier} standard.`
            : " No matched standard."}
          {hasTeamRank
            ? ` All-time team rank ${event.allTimeRank}${event.allTimeCount > 0 ? ` of ${event.allTimeCount} swimmers` : ""}.`
            : " Team rank unavailable."}
          {featured &&
            ` ${race.meet || "Meet unavailable"}, ${raceDate(race.date)}${race.ageAtSwim != null ? `, age ${race.ageAtSwim}` : ""}.`}
        </span>
        <span className={s.cardTop}>
          <span className={s.position} aria-label={`Highlight ${position}`}>
            {String(position).padStart(2, "0")}
          </span>
          <span className={s.event}>
            <span className={s.eyebrow}>{race.course} · Best time</span>
            <strong>{eventLabel(event.event)}</strong>
          </span>
          {featured && (
            <ChevronRight size={18} className={s.chevron} aria-hidden="true" />
          )}
        </span>
        <span className={s.performance}>
          <strong className={s.time}>{formatSwimTime(race.time)}</strong>
          <span className={s.standard}>
            {rank ? (
              <>
                <MotivationalRankIcon
                  tier={rank.rank.tier}
                  size={featured ? 56 : 32}
                  decorative
                />
                <span>
                  <strong>{rank.rank.name}</strong>
                  <span>{rank.rank.tier} standard</span>
                </span>
              </>
            ) : (
              <span className={s.noStandard}>No matched standard</span>
            )}
          </span>
        </span>
        {featured && (
          <span className={s.benchmark}>
            <span className={s.tierTrack} aria-hidden="true">
              {motivationalRanks.map((tier, index) => (
                <span
                  key={tier.tier}
                  data-achieved={
                    rank
                      ? index <=
                        motivationalRanks.findIndex(
                          (item) => item.tier === rank.rank.tier,
                        )
                      : false
                  }
                />
              ))}
            </span>
            <span>
              {rank && margin !== null
                ? `${(margin * 100).toFixed(1)}% faster than ${rank.rank.tier} · ${formatSwimTime(rank.cut.time)} cut`
                : "Standards use age at swim and swim date"}
            </span>
          </span>
        )}
        <span className={s.ranking}>
          <Medal size={featured ? 22 : 17} aria-hidden="true" />
          <span>
            <strong>
              {hasTeamRank ? `#${event.allTimeRank}` : "Unranked"}
            </strong>
            <span>{featured ? "All-time team rank" : "Team rank"}</span>
          </span>
          {featured && (
            <span className={s.rankContext}>
              {event.rankAgeGroup
                ? `${event.rankAgeGroup.replace("-", "–")} ${event.rankGender === "F" ? "girls" : event.rankGender === "M" ? "boys" : ""}`
                : "Age group unavailable"}
              {hasTeamRank && event.allTimeCount > 0 && (
                <span>of {event.allTimeCount} swimmers</span>
              )}
            </span>
          )}
        </span>
        {featured && (
          <span className={s.raceDetails}>
            <strong>{race.meet || "Meet unavailable"}</strong>
            <span>
              <time dateTime={race.date.slice(0, 10)}>
                {raceDate(race.date)}
              </time>
              {race.ageAtSwim != null && <> · Age {race.ageAtSwim}</>}
              {race.round && (
                <>
                  {" "}
                  ·{" "}
                  {(
                    {
                      F: "Final",
                      P: "Prelim",
                      S: "Semifinal",
                      T: "Time trial",
                    } as Record<string, string>
                  )[race.round] ?? race.round}
                </>
              )}
            </span>
          </span>
        )}
      </button>
    </li>
  );
}

export default function TimesHighlights({
  athleteId,
  course,
  events,
  sets,
  onRankings,
  onBestsGrid,
}: {
  athleteId: string;
  course: ComparisonCourse;
  events: MyTimesEvent[];
  sets: StandardSet[];
  onRankings: (event: MyTimesEvent) => void;
  onBestsGrid: () => void;
}) {
  const highlights = rankHighlights(events, sets);
  const mixedCourses = new Set(highlights.map(({ event }) => event.race.course))
    .size > 1;
  const achieved = highlights.filter((item) => item.rank);
  const familyPoints: Record<string, number> = {};
  for (const { event, rank } of achieved) {
    const family = eventColumn(event.event);
    if (family)
      familyPoints[family] =
        (familyPoints[family] ?? 0) + pointsForRank(rank?.rank.tier);
  }
  if (!highlights.length) return null;
  return (
    <section className={s.highlights} aria-label="Highlights">
      <div className={s.aggregates}>
        <section className={s.aggregate} aria-label="Standards achieved">
          <div className={s.aggregateTitle}>
            <Medal size={20} aria-hidden="true" />
            <h3>Standards achieved</h3>
          </div>
          <div className={s.standardCounts}>
            {motivationalRanks.map((rank) => {
              const count = achieved.filter(
                (item) => item.rank?.rank.tier === rank.tier,
              ).length;
              const points = pointsForRank(rank.tier);
              return (
                <div
                  key={rank.tier}
                  className={s.standardCount}
                  data-empty={!count}
                  aria-label={`${rank.name}, ${rank.tier}: ${count} bests, ${points} ${points === 1 ? "point" : "points"} each`}
                >
                  <span className={s.standardBadge}>
                    <MotivationalRankIcon tier={rank.tier} size={24} decorative />
                    <span>
                      <strong>{rank.name}</strong>
                      <span>{rank.tier} standard</span>
                    </span>
                  </span>
                  <strong>{count}</strong>
                  <span className={s.standardPoints}>
                    {points} {points === 1 ? "pt" : "pts"} each
                  </span>
                </div>
              );
            })}
          </div>
        </section>
        <section className={s.aggregate} aria-label="Your points profile">
          <div className={s.aggregateTitle}>
            <Gem size={20} aria-hidden="true" />
            <h3>Your points profile</h3>
          </div>
          <GemFamilyChart
            points={familyPoints}
            label="Your rank points by event family"
          />
        </section>
      </div>
      <ol className={s.featuredList} role="list" aria-label="Top highlights">
        {highlights.slice(0, 3).map((highlight, index) => (
          <HighlightCard
            key={`${highlight.event.race.course}-${highlight.event.event}`}
            highlight={highlight}
            position={index + 1}
            mixedCourses={mixedCourses}
            onRankings={onRankings}
          />
        ))}
      </ol>
      {highlights.length > 3 && (
        <ol
          className={s.compactList}
          start={4}
          role="list"
          aria-label="More highlights"
        >
          {highlights.slice(3, 8).map((highlight, index) => (
            <HighlightCard
              key={`${highlight.event.race.course}-${highlight.event.event}`}
              highlight={highlight}
              position={index + 4}
              mixedCourses={mixedCourses}
              onRankings={onRankings}
            />
          ))}
        </ol>
      )}
      <div className={s.footer}>
        <p className={s.explainer}>
          Standards reflect age and date at the swim.
        </p>
        <button type="button" onClick={onBestsGrid}>
          View Bests Grid <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <SimilarAthletes key={`${athleteId}-${course}`} athleteId={athleteId} course={course} />
    </section>
  );
}

export function TimesHighlightsSkeleton() {
  return (
    <div className={s.highlights}>
      <div className={s.aggregates} aria-hidden="true">
        {[0, 1].map((index) => (
          <div className={s.aggregate} key={index}>
            <SkeletonText width="16ch" height="1.25rem" />
            <SkeletonText width="100%" height="18rem" />
          </div>
        ))}
      </div>
      <div className={s.featuredList}>
        {[0, 1, 2].map((index) => (
          <div
            className={`${s.card} ${s.featured}`}
            key={index}
            data-loading-card=""
          >
            <SkeletonText width="60%" />
            <SkeletonText width="75%" height="3rem" />
            <SkeletonText width="100%" />
            <SkeletonText width="65%" />
            <SkeletonText width="90%" />
          </div>
        ))}
      </div>
      <div className={s.compactList}>
        {[0, 1, 2, 3, 4].map((index) => (
          <div
            className={`${s.card} ${s.compact}`}
            key={index}
            data-loading-card=""
          >
            <SkeletonText width="85%" height="2rem" />
          </div>
        ))}
      </div>
    </div>
  );
}
