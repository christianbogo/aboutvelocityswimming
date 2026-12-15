"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { motivationalRanks } from "./motivational-ranks";
import {
  buildTeamOverview,
  profileAges,
  rankTeamRoster,
  type RankCounts,
} from "./team-data";
import { pointsForCounts } from "./rank-points";
import { useTeamData } from "./use-team-data";
import { useStandards } from "./use-standards";
import { athleteHref, Counts } from "./TeamReportParts";
import SeasonTrends from "./SeasonTrends";
import type { PublicTeamProgress } from "@/features/swimming/domain/team";
import Hero from "../Hero";
import TeamGoalDetails from "./TeamGoalDetails";
import TeamHighlights from "./TeamHighlights";
import s from "./TeamPage.module.css";

type Overview = ReturnType<typeof buildTeamOverview>;
const views = {
  seasonCounts: "Season Progress",
  profileCounts: "Competitive Profile",
  counts: "Career View",
};
type View = keyof typeof views;

export default function TeamPage({
  homeProgress,
  children,
}: {
  homeProgress?: PublicTeamProgress;
  children?: ReactNode;
}) {
  const home = !!homeProgress;
  const standards = useStandards(true, false);
  const team = useTeamData();
  const data = team.data;
  const loading =
    (!data && team.loading) || (!standards.sets.length && standards.loading);
  const error = team.error || standards.error;
  const overview = useMemo(
    () =>
      data && standards.sets.length
        ? buildTeamOverview(data, standards.sets)
        : null,
    [data, standards.sets],
  );
  const liveProgress =
    overview && data
      ? {
          counts: overview.wholeTeam.seasonCounts,
          seasonStart: data.seasonStart,
          asOf: data.asOf,
        }
      : null;
  const Wrapper = home ? "div" : "main";
  const trends =
    overview && data ? (
      <SeasonTrends data={data} sets={standards.sets} allowGroups={!home} />
    ) : null;
  return (
    <>
      {homeProgress && (
        <>
          <Hero home progress={liveProgress ?? homeProgress}>
            {children}
          </Hero>
          <TeamGoalDetails progress={liveProgress ?? homeProgress}>
            {trends}
          </TeamGoalDetails>
        </>
      )}
      <Wrapper
        className={`${s.page} ${s.dashboard}`}
        aria-label={home ? undefined : "Team"}
        aria-busy={loading}
      >
        {!home && <Hero progress={liveProgress ?? undefined} />}
        {error && (
          <div className={s.notice} role="alert">
            {error}{" "}
            <button
              onClick={() => {
                team.retry();
                standards.retry();
              }}
            >
              Retry
            </button>
          </div>
        )}
        {loading ? (
          <div className={s.loading} role="status">
            Loading Team…
          </div>
        ) : overview && data ? (
          <>
            {!home && (
              <RankReport
                overview={overview}
                asOf={data.asOf}
                seasonStart={data.seasonStart}
              />
            )}
            {!home && trends}
            <TeamHighlights leaders={overview.leaders} sets={standards.sets} />
          </>
        ) : (
          !error && <p className={s.empty}>Team ranks are unavailable.</p>
        )}
      </Wrapper>
    </>
  );
}

function RankReport({
  overview,
  asOf,
  seasonStart,
}: {
  overview: Overview;
  asOf: string;
  seasonStart: string;
}) {
  const [view, setView] = useState<View>("seasonCounts");
  const { wholeTeam, groups } = overview;
  return (
    <section className={s.ranks} aria-labelledby="team-ranks">
      <div className={s.sectionHeading}>
        <h2 id="team-ranks">Rank Counts</h2>
        <div
          className={s.viewSwitcher}
          role="group"
          aria-label="Rank Counts view"
        >
          {(Object.keys(views) as View[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={view === key}
              onClick={() => setView(key)}
            >
              {views[key]}
            </button>
          ))}
        </div>
      </div>
      <p className={s.description}>
        {view === "counts"
          ? "Each swimmer’s fastest career time in each event and course, ranked at their age on the swim date."
          : view === "seasonCounts"
            ? `Each swimmer’s highest rank per event and course since September 1, ${seasonStart.slice(0, 4)}, based on age at the swim.`
            : "Each swimmer’s career bests ranked against their current training group’s age standards. Only ranked events count."}
      </p>
      <details className={`${s.groups} ${s.group}`} key={view}>
        <RankSummary group={wholeTeam} view={view} wholeTeam />
        {groups.map((group) => (
          <details key={group.name} className={s.group}>
            <RankSummary group={group} view={view} />
            {view === "profileCounts" && (
              <RankDistribution
                name={group.name}
                counts={group.profile.counts}
              />
            )}
            <GroupRoster group={group} view={view} />
          </details>
        ))}
        {view === "profileCounts" && (
          <p className={s.profileNote}>
            Seniors use 15&amp;O standards where published. Otherwise, the
            faster of the 15–16 or 17–18 cuts applies. Standards as of {asOf}.
          </p>
        )}
      </details>
    </section>
  );
}

function RankSummary({
  group,
  view,
  wholeTeam = false,
}: {
  group: Overview["wholeTeam"];
  view: View;
  wholeTeam?: boolean;
}) {
  const counts = view === "profileCounts" ? group.profile.counts : group[view];
  const size = group.roster.length;
  return (
    <summary className={wholeTeam ? s.wholeTeam : undefined}>
      <span className={s.groupName}>
        <ChevronDown size={17} aria-hidden="true" />
        <span>
          <strong>{group.name}</strong>
          {view === "profileCounts" && !wholeTeam && (
            <small> {profileAges[group.name]}</small>
          )}
          <small className={s.size}>
            {size} {size === 1 ? "athlete" : "athletes"}
          </small>
        </span>
        <span className={s.memberPoints}>
          {pointsForCounts(counts).toLocaleString("en-US")} <small>pts</small>
        </span>
      </span>
      <Counts counts={counts} showLabels={wholeTeam} />
    </summary>
  );
}

function GroupRoster({
  group,
  view,
}: {
  group: Overview["groups"][number];
  view: View;
}) {
  return (
    <div className={s.roster}>
      {group.roster.length ? (
        rankTeamRoster(group.roster, view).map((member) => (
          <div key={member.id} className={s.rosterRow}>
            <div className={s.memberInfo}>
              <span
                className={s.memberPlace}
                aria-label={`Place ${member.place}`}
              >
                #{member.place}
              </span>
              <span>
                {member.athleteId ? (
                  <Link href={athleteHref(member.athleteId)}>
                    {member.name}
                  </Link>
                ) : (
                  member.name
                )}
                {!member.athleteId && <small>Not linked to Times</small>}
              </span>
              <span className={s.memberPoints}>
                {member.points.toLocaleString("en-US")} <small>pts</small>
              </span>
            </div>
            <Counts showIcons={false} counts={member[view]} />
          </div>
        ))
      ) : (
        <p className={s.empty}>No athletes in this group.</p>
      )}
    </div>
  );
}

function RankDistribution({
  name,
  counts,
}: {
  name: string;
  counts: RankCounts;
}) {
  const segments = motivationalRanks.map((rank) => ({
    ...rank,
    count: counts[rank.tier] ?? 0,
  }));
  const total = segments.reduce((sum, rank) => sum + rank.count, 0);
  return (
    <article className={s.profile}>
      <div className={s.profileHeading}>
        <h3>{name} rank distribution</h3>
        <span>
          {total} ranked event best{total === 1 ? "" : "s"}
        </span>
      </div>
      {total ? (
        <>
          <div
            className={s.distribution}
            role="img"
            aria-label={`${name} rank distribution: ${segments.map((rank) => `${rank.name} ${Math.round((rank.count / total) * 100)}% (${rank.count})`).join(", ")}`}
          >
            {segments
              .filter((rank) => rank.count > 0)
              .map((rank) => (
                <span
                  key={rank.tier}
                  style={{
                    width: `${(rank.count / total) * 100}%`,
                    background: rank.color,
                  }}
                  title={`${rank.name}: ${rank.count}`}
                >
                  {rank.count / total >= 0.08
                    ? `${Math.round((rank.count / total) * 100)}%`
                    : ""}
                </span>
              ))}
          </div>
          <div className={s.distributionLegend}>
            {segments.map((rank) => (
              <span key={rank.tier}>
                <i style={{ background: rank.color }} />
                <span>{rank.name}</span>
                <strong>{Math.round((rank.count / total) * 100)}%</strong>
                <small>({rank.count})</small>
              </span>
            ))}
          </div>
        </>
      ) : (
        <p className={s.empty}>
          No ranked event bests for linked athletes yet.
        </p>
      )}
    </article>
  );
}
