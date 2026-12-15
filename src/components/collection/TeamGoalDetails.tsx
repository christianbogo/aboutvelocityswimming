"use client";

import { lazy, Suspense, useId, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronDown } from "lucide-react";
import { motivationalRanks } from "@/features/swimming/domain/motivational-ranks";
import {
  pointsForCounts,
  rankPoints,
} from "@/features/swimming/domain/rank-points";
import {
  teamGoal,
  type PublicTeamProgress,
  type TeamProgress,
} from "@/features/swimming/domain/team";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import TeamCount, { useTeamCountAnimation } from "./TeamCount";
import s from "./TeamGoalDetails.module.css";

const PublicTrends = lazy(() =>
  import("./SeasonTrends").then(({ SeasonView }) => ({ default: SeasonView })),
);

const number = new Intl.NumberFormat("en-US");

function SeasonRanks({ progress }: { progress: TeamProgress }) {
  const { countsRef, fillRef } = useTeamCountAnimation();
  const total = pointsForCounts(progress.counts);
  const ranks = motivationalRanks.map((rank) => {
    const count = progress.counts[rank.tier] ?? 0;
    return { ...rank, count, points: count * rankPoints[rank.tier] };
  });
  // After we pass the goal, keep every rank's share visible in the full bar.
  const scale = Math.max(teamGoal.points, total);
  return (
    <>
      {progress.seasonStart === teamGoal.seasonStart && (
        <div
          className={s.track}
          role="progressbar"
          aria-label="Team points by rank"
          aria-valuemin={0}
          aria-valuemax={teamGoal.points}
          aria-valuenow={Math.min(total, teamGoal.points)}
          aria-valuetext={`${number.format(total)} of ${number.format(teamGoal.points)} points`}
        >
          <div className={s.fill} ref={fillRef}>
            {ranks
              .filter(({ points }) => points > 0)
              .map(({ tier, name, color, points }) => (
                <span
                  key={tier}
                  style={{
                    backgroundColor: color,
                    width: `${(100 * points) / scale}%`,
                  }}
                  title={`${name} · ${number.format(points)} ${points === 1 ? "point" : "points"}`}
                />
              ))}
          </div>
        </div>
      )}
      <div role="group" aria-label="Whole Team season ranks">
        <dl className={s.ranks} ref={countsRef}>
          <div>
            <dt>
              <Image
                src="/assets/logo-variations/white/Initials%20White.svg"
                alt="VS"
                width={374}
                height={200}
                unoptimized
              />
              Total
            </dt>
            <dd>
              <strong>
                <TeamCount value={total} />
              </strong>
              <span>Points</span>
            </dd>
          </div>
          {ranks.map(({ tier, name, count, points }) => (
            <div key={tier}>
              <dt>
                <MotivationalRankIcon tier={tier} size={48} decorative />
                {name}
              </dt>
              <dd>
                <strong>
                  <TeamCount value={count} />
                </strong>
                <span>
                  {number.format(points)} {points === 1 ? "pt" : "pts"}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

export default function TeamGoalDetails({
  progress,
  children,
  guest = false,
}: {
  progress: TeamProgress | PublicTeamProgress;
  children?: ReactNode;
  guest?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const year = Number(progress.seasonStart.slice(0, 4));
  return (
    <section
      id="team-progress"
      className={s.progress}
      aria-label="Team progress"
      tabIndex={-1}
    >
      <div className={s.details}>
        <SeasonRanks progress={progress} />
        <div className={s.actions}>
          <button
            type="button"
            className={s.toggle}
            aria-controls={id}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Show Less" : "Learn More"}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {guest && (
            <Link className={s.signIn} href="/login?team=1">
              Sign in for athlete highlights
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>
        <div id={id} hidden={!open}>
          {open && (
            <div className={s.panel}>
              <div className={s.explanation}>
                <div>
                  <h2>Why we count points</h2>
                  <p>
                    A swimmer earning their first Bronze and a teammate chasing
                    Elite can both help Velocity reach the same goal. Points
                    give us a way to celebrate progress across every age and
                    training group.
                  </p>
                  {progress.seasonStart === teamGoal.seasonStart && (
                    <p className={s.target}>
                      Our goal is {teamGoal.points.toLocaleString("en-US")}{" "}
                      points by August 31, {year + 1}.
                    </p>
                  )}
                </div>
                <div>
                  <h2>How scoring works</h2>
                  <p>
                    We compare each swim with USA Swimming’s motivational time
                    standards for the swimmer’s age on race day. Only their
                    highest rank this season counts for each event. Short course
                    yards, short course meters and long course meters count
                    separately.
                  </p>
                  <p>
                    For example, Silver in the 100 freestyle earns{" "}
                    {rankPoints.BB} points. Improving to Gold brings that event
                    to {rankPoints.A} points, so the team earns{" "}
                    <strong>{rankPoints.A - rankPoints.BB} more points</strong>.
                    Swimming Gold again leaves the score unchanged.
                  </p>
                </div>
              </div>
              <Suspense fallback={<p role="status">Loading Season Trends…</p>}>
                {children ??
                  ("timeline" in progress && (
                    <PublicTrends
                      seasonStart={progress.seasonStart}
                      timeline={progress.timeline}
                    />
                  ))}
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
