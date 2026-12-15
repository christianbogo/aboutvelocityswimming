import type { MouseEvent, ReactNode } from "react";
import { siteMedia } from "@/data/site-content";
import { pointsForCounts } from "@/features/swimming/domain/rank-points";
import {
  teamGoal as goal,
  type TeamProgress,
} from "@/features/swimming/domain/team";
import { getSitePhoto } from "@/lib/site-photos";
import s from "./Hero.module.css";

const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const photo = getSitePhoto(siteMedia.hero);

function scrollToRanks(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;

  const { hash } = event.currentTarget;
  const target = document.getElementById(hash.slice(1));
  if (!target) return;

  event.preventDefault();
  if (window.location.hash !== hash) window.history.pushState(null, "", hash);
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

export default function Hero({
  progress,
  home = false,
  children,
}: {
  progress?: TeamProgress;
  home?: boolean;
  children?: ReactNode;
}) {
  const start = progress?.seasonStart ?? goal.seasonStart;
  const year = Number(start.slice(0, 4));
  const hasGoal = start === goal.seasonStart;
  const points = progress && pointsForCounts(progress.counts);
  const remaining = goal.points - (points ?? 0);
  const percent = (100 * (points ?? 0)) / goal.points;
  const target = number.format(goal.points);
  const scored = points === undefined ? "—" : number.format(points);
  const toGo = hasGoal && points !== undefined && (
    <span className={s.remaining}>
      {remaining > 0
        ? `${number.format(remaining)} ${remaining === 1 ? "point" : "points"} to go`
        : remaining === 0
          ? "Goal reached!"
          : `${number.format(-remaining)} ${remaining === -1 ? "point" : "points"} past our goal!`}
    </span>
  );

  const label = hasGoal
    ? `Race to ${target} points`
    : `${year}–${year + 1} Team Progress`;
  const labels = (
    <div className={s.goalRow}>
      {hasGoal && points !== undefined && (
        <span>{number.format(Math.round(percent * 10) / 10)}%</span>
      )}
      <h1 id="team-goal" className={s.title}>
        {label}
      </h1>
      {toGo}
    </div>
  );
  const bar = hasGoal && (
    <div
      className={s.track}
      role="progressbar"
      aria-label={`${year}–${year + 1} team points`}
      aria-valuemin={0}
      aria-valuemax={goal.points}
      aria-valuenow={
        points === undefined ? undefined : Math.min(goal.points, points)
      }
      aria-valuetext={
        points === undefined ? undefined : `${scored} of ${target} points`
      }
    >
      <div className={s.fill} style={{ width: `${Math.min(percent, 100)}%` }} />
    </div>
  );

  return (
    <header className={home ? s.home : s.banner}>
      <img
        src={photo?.src ?? siteMedia.hero}
        srcSet={photo?.srcSet}
        sizes={home ? "100vw" : "(min-width: 1440px) 1200px, 100vw"}
        width={photo?.width}
        height={photo?.height}
        loading="eager"
        fetchPriority="high"
        decoding="async"
        alt="Velocity Swimming Practice"
        className={s.photo}
      />
      <div className={s.content}>
        {home ? (
          <a
            href="#team-progress"
            onClick={scrollToRanks}
            className={s.jump}
            title="View team points by rank"
          >
            {bar}
            {labels}
            <span className="sr-only">View team points by rank</span>
          </a>
        ) : (
          <>
            {labels}
            {bar}
            <div className={s.caption}>
              <span>
                <strong>{scored}</strong> {points === 1 ? "point" : "points"}{" "}
                earned
              </span>
              {progress && (
                <time dateTime={progress.asOf}>
                  As of {date.format(Date.parse(progress.asOf))}
                </time>
              )}
            </div>
          </>
        )}
      </div>
      {children}
    </header>
  );
}
