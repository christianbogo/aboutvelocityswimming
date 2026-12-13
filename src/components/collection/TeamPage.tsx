"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { motivationalRanks } from "./motivational-ranks";
import {
  buildTeamOverview,
  profileAges,
  rankTeamRoster,
  type RankCounts,
} from "./team-data";
import { pointsForRank } from "./rank-points";
import { useTeamData } from "./use-team-data";
import { useStandards } from "./use-standards";
import { athleteHref, Counts, SwimList } from "./TeamReportParts";
import SeasonTrends from "./SeasonTrends";
import s from "./TeamPage.module.css";

export default function TeamPage() {
  const standards = useStandards(true, false);
  const team = useTeamData();
  const [view, setView] = useState("Season Progress");
  const countsKey =
    view === "Season Progress"
      ? "seasonCounts"
      : view === "Competitive Profile"
        ? "profileCounts"
        : "counts";
  const data = team.data;
  const overview = useMemo(
    () => (data ? buildTeamOverview(data, standards.sets) : null),
    [data, standards.sets],
  );
  const loading =
    (!data && team.loading) || (!standards.sets.length && standards.loading);
  const error = team.error || standards.error;
  const retry = () => {
    team.retry();
    standards.retry();
  };
  return (
    <main className={s.page} aria-label="Team" aria-busy={loading}>
      {error && (
        <div className={s.notice} role="alert">
          {error} <button onClick={retry}>Retry</button>
        </div>
      )}
      {loading ? (
        <div className={s.loading} role="status">
          Loading Team…
        </div>
      ) : (
        overview &&
        data &&
        !(standards.error && !standards.sets.length) && (
          <>
            <section className={s.ranks} aria-labelledby="team-ranks">
              <div className={s.sectionHeading}>
                <h1 id="team-ranks">Rank Counts</h1>
                <div
                  className={s.viewSwitcher}
                  role="group"
                  aria-label="Rank Counts view"
                >
                  {[
                    "Season Progress",
                    "Competitive Profile",
                    "Career View",
                  ].map((name) => (
                    <button
                      key={name}
                      aria-pressed={view === name}
                      onClick={() => setView(name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <p className={s.description}>
                {view === "Career View"
                  ? "Highest rank for each career-best event and course, scored at the swimmer’s age on the swim date."
                  : view === "Season Progress"
                    ? `Best rank earned per event and course since September 1, ${data.seasonStart.slice(0, 4)}. Ranks use age on the swim date.`
                    : "Career-best times scored against each training group’s age standard. Each ranked event and course counts once; unranked times are excluded."}
              </p>
              <p className={s.scoringNote}>
                Athletes ranked by points:{" "}
                {motivationalRanks
                  .map((rank) => `${rank.name} ${pointsForRank(rank.tier)}`)
                  .join(" · ")}
                .
              </p>
              <div className={s.rankLabels} aria-hidden="true">
                <span />
                <span className={s.counts}>
                  {motivationalRanks.map((rank) => (
                    <span key={rank.tier}>{rank.name}</span>
                  ))}
                </span>
              </div>
              <div className={s.groups}>
                <RankGroup
                  group={overview.wholeTeam}
                  countsKey={countsKey}
                  wholeTeam
                />
                {view !== "Competitive Profile" &&
                  overview.groups.map((group) => (
                    <RankGroup
                      key={group.name}
                      group={group}
                      countsKey={countsKey}
                    />
                  ))}
              </div>
              {view === "Competitive Profile" && (
                <>
                  <div className={s.profiles}>
                    {overview.groups.map((group) => (
                      <RankDistribution
                        key={group.name}
                        name={group.name}
                        {...group.profile}
                      />
                    ))}
                  </div>
                  <p className={s.profileNote}>
                    Seniors use 15&O standards where published; otherwise the
                    stricter 15–16 or 17–18 cut for each rank. All groups use
                    standards current on {data.asOf}.
                  </p>
                </>
              )}
            </section>
            <SeasonTrends data={data} sets={standards.sets} />
            <section aria-labelledby="team-highlights">
              <h2 id="team-highlights">Athlete Highlights</h2>
              <div className={s.leaders}>
                {overview.leaders.map((athlete, index) => (
                  <article key={athlete.id} className={s.athlete}>
                    <div className={s.athleteHeading}>
                      <span className={s.place}>{index + 1}</span>
                      <div>
                        <Link href={athleteHref(athlete.athleteId!)}>
                          {athlete.name}
                        </Link>
                        <small>{athlete.group}</small>
                      </div>
                    </div>
                    <Counts counts={athlete.counts} />
                    <SwimList
                      races={athlete.highlights
                        .slice(0, 3)
                        .map((highlight) => highlight.event.race)}
                      sets={standards.sets}
                    />
                    <details className={s.expand}>
                      <summary>
                        All event bests <ChevronDown size={15} />
                      </summary>
                      <SwimList races={athlete.bests} sets={standards.sets} />
                    </details>
                  </article>
                ))}
              </div>
              {!overview.leaders.length && (
                <p className={s.empty}>
                  No swims for linked competitive athletes yet.
                </p>
              )}
            </section>
          </>
        )
      )}
    </main>
  );
}

function RankGroup({
  group,
  countsKey,
  wholeTeam = false,
}: {
  group: ReturnType<typeof buildTeamOverview>["wholeTeam"];
  countsKey: "counts" | "seasonCounts" | "profileCounts";
  wholeTeam?: boolean;
}) {
  return (
    <details className={s.group}>
      <summary className={wholeTeam ? s.wholeTeam : undefined}>
        <span className={s.groupName}>
          <ChevronDown size={16} />
          <strong>{group.name}</strong>
          <small>
            {group.roster.length}
            {wholeTeam &&
              (group.roster.length === 1 ? " athlete" : " athletes")}
          </small>
        </span>
        <Counts
          counts={
            countsKey === "profileCounts"
              ? group.profile.counts
              : group[countsKey]
          }
        />
      </summary>
      <div className={s.roster}>
        {group.roster.length ? (
          rankTeamRoster(group.roster, countsKey).map((member) => (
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
                  {wholeTeam && <small>{member.group}</small>}
                  {!member.athleteId && <small>Not linked to Times</small>}
                </span>
                <span className={s.memberPoints}>
                  {member.points.toLocaleString("en-US")} <small>pts</small>
                </span>
              </div>
              <Counts showIcons={false} counts={member[countsKey]} />
            </div>
          ))
        ) : (
          <p className={s.empty}>
            {wholeTeam
              ? "No athletes on the team."
              : "No athletes in this group."}
          </p>
        )}
      </div>
    </details>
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
        <h3>
          {name} <small>{profileAges[name]}</small>
        </h3>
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
