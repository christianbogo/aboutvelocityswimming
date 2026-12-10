"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/shared/Input";
import { MotivationalRankIcon } from "@/components/collection/MotivationalRankIcon";
import { motivationalRankForRace, motivationalRanks } from "@/components/collection/motivational-ranks";
import { athleteHref, Counts, SwimList } from "@/components/collection/TeamReportParts";
import type { RankCounts, TeamData } from "@/components/collection/team-data";
import { eventLabel, rounds } from "@/components/collection/times-data";
import { useTeamMeet } from "@/components/collection/use-team-data";
import { useStandards } from "@/components/collection/use-standards";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import { buildCoachMeetBreakdown, type MeetRaceComparison } from "@/components/coach/meet-breakdown";
import type { BreakdownView, BreakdownAthleteSort } from "@/lib/coach/url-state";
import s from "@/components/collection/TeamPage.module.css";
import styles from "./PastMeetBreakdown.module.css";

function signed(value: number, suffix: string, scale = 1) {
  return `${value < 0 ? "−" : value > 0 ? "+" : ""}${(Math.abs(value) / scale).toFixed(2)}${suffix}`;
}
function changeKind(value: number | null) {
  return value === null ? "unknown" : value < 0 ? "drop" : value > 0 ? "add" : "equal";
}
function Metric({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return <span className={styles.metric} data-change={tone}><strong>{value}</strong><small>{label}</small></span>;
}

export default function PastMeetBreakdown({
  initial,
  meetId,
  expanded,
  onExpandedChange,
  view,
  onViewChange,
  search,
  onSearchChange,
  athleteSort,
  onAthleteSortChange,
  expandedEvent,
  onExpandedEventChange,
}: {
  initial: TeamData;
  meetId: string;
  expanded: string | null;
  onExpandedChange: (id: string | null) => void;
  view: BreakdownView;
  onViewChange: (view: BreakdownView) => void;
  search: string;
  onSearchChange: (search: string) => void;
  athleteSort: BreakdownAthleteSort;
  onAthleteSortChange: (sort: BreakdownAthleteSort) => void;
  expandedEvent: string | null;
  onExpandedEventChange: (id: string | null) => void;
}) {
  const standards = useStandards(true, false);
  const result = useTeamMeet(initial, meetId);
  const overview = useMemo(
    () => (result.data ? buildCoachMeetBreakdown(result.data, initial.roster, standards.sets) : null),
    [result.data, initial.roster, standards.sets],
  );
  const names = new Map(overview?.athletes.map((athlete) => [athlete.athleteId, athlete.name]));
  const query = search.trim().toLocaleLowerCase();
  const matches = (text: string) => text.toLocaleLowerCase().includes(query);
  const athletes = overview?.athletes.filter((athlete) => matches(athlete.name) || athlete.results.some(({ race }) => matches(`${eventLabel(race.event)} ${race.course}`))).sort((a, b) => {
    const difference = athleteSort === "drops" ? b.droppedCount - a.droppedCount
      : athleteSort === "time" ? b.totalDroppedMs - a.totalDroppedMs
        : athleteSort === "swims" ? b.swimCount - a.swimCount : 0;
    return difference || a.name.localeCompare(b.name);
  }) ?? [];
  const events = overview?.events.filter((event) => matches(`${eventLabel(event.event)} ${event.course}`) || event.results.some(({ race }) => matches(names.get(race.athleteId) || race.athleteName || ""))) ?? [];
  const hasRanks = standards.sets.length > 0;
  const error = result.error || standards.error;
  const retry = () => {
    if (result.error) result.retry();
    if (standards.error) standards.retry();
  };
  const meet = initial.meets.find((item) => item.id === meetId);
  return (
    <section className={`${s.page} ${styles.breakdown}`} aria-labelledby="coach-past-meet" aria-busy={result.loading}>
      <div className={s.sectionHeading}>
        <div>
          <h2 id="coach-past-meet">{meet?.name || "Meet Breakdown"}</h2>
          <p className={styles.subtitle}>Meet breakdown{meet ? ` · ${meet.start === meet.date ? meet.date : `${meet.start} – ${meet.date}`}` : ""}</p>
        </div>
      </div>
      {error && <div className={s.notice} role="alert">{error} <button type="button" onClick={retry}>Retry meet</button></div>}
      {result.loading ? <p className={s.loading} role="status">Loading meet breakdown…</p> : result.data?.meet && overview ? (
        <div className={s.meet}>
          {hasRanks ? <>
            <AdditionChart counts={overview.changes} athletes={overview.athletes.filter((athlete) => athlete.additions.length > 0).length} />
            <SwimList races={overview.meetHighlights.map((highlight) => highlight.event.race)} sets={standards.sets} names />
          </> : <p className={styles.note} role="status">{standards.loading ? "Loading motivational ranks…" : "Motivational ranks unavailable. Time comparisons are still shown."}</p>}
          <div className={styles.toolbar}>
            <div className={s.viewSwitcher} role="group" aria-label="Meet breakdown view">
              <button type="button" aria-pressed={view === "athletes"} onClick={() => onViewChange("athletes")}>Athletes</button>
              <button type="button" aria-pressed={view === "events"} onClick={() => onViewChange("events")}>Events</button>
            </div>
            <Input type="search" className={styles.search} aria-label="Search meet athletes or events" placeholder="Find an athlete or event" value={search} onChange={(event) => onSearchChange(event.target.value)} />
            {view === "athletes" && <label className={styles.sort}>Sort <select aria-label="Sort athletes" value={athleteSort} onChange={(event) => onAthleteSortChange(event.target.value as BreakdownAthleteSort)}>
              <option value="name">Name</option><option value="drops">Most drops</option><option value="time">Most time dropped</option><option value="swims">Most swims</option>
            </select></label>}
          </div>
          {view === "athletes" ? <>
            <div className={styles.listHeading}><h3>Athletes</h3><span>{athletes.length}{query ? ` of ${overview.athletes.length}` : ""}</span></div>
            <p className={styles.note}>Each swim is compared with the recorded best in that event and course before this meet. Total time dropped adds improvements only.</p>
            <div className={styles.items}>
              {athletes.map((athlete) => <details key={athlete.athleteId} className={styles.item} data-athlete-id={athlete.athleteId} open={expanded === athlete.athleteId}>
                <summary className={styles.athleteSummary} onClick={(event) => {
                  event.preventDefault();
                  onExpandedChange(expanded === athlete.athleteId ? null : athlete.athleteId);
                }}>
                  <span className={styles.identity}><ChevronDown size={15} /><strong>{athlete.name}</strong></span>
                  <span className={styles.ranks}>{hasRanks && (athlete.additions.length ? <Counts counts={athlete.changes} changes /> : <small>No new ranks</small>)}</span>
                  <span className={styles.metrics}>
                    <Metric label="Swims" value={athlete.swimCount} />
                    <Metric label="Dropped" value={athlete.comparableCount > 0 ? athlete.droppedCount : "—"} />
                    <Metric label="Time dropped" value={athlete.comparableCount > 0 ? `${(athlete.totalDroppedMs / 1000).toFixed(2)}s` : "—"} tone={athlete.totalDroppedMs > 0 ? "drop" : undefined} />
                  </span>
                </summary>
                {expanded === athlete.athleteId && <div className={styles.detail}>
                  <div className={styles.detailHeading}><Link href={athleteHref(athlete.athleteId)}>View Times</Link><span>{athlete.comparableCount} of {athlete.swimCount} swims compared</span></div>
                  <RaceComparisonTable results={athlete.results} sets={standards.sets} names={names} label={`${athlete.name} races`} />
                </div>}
              </details>)}
              {!athletes.length && <p className={s.empty}>{query ? "No athletes match this search." : "No athlete results at this meet."}</p>}
            </div>
          </> : <>
            <div className={styles.listHeading}><h3>Events</h3><span>{events.length}{query ? ` of ${overview.events.length}` : ""}</span></div>
            <p className={styles.note}>Ordered by average percentage change from each swimmer’s pre-meet best, using their best swim at this meet. Adds count; missing comparisons do not. All ages, genders and rounds appear in each event.</p>
            <div className={styles.items}>
              {events.map((event) => <details key={event.id} className={styles.item} data-event-id={event.id} open={expandedEvent === event.id}>
                <summary className={styles.eventSummary} onClick={(click) => {
                  click.preventDefault();
                  onExpandedEventChange(expandedEvent === event.id ? null : event.id);
                }}>
                  <span className={styles.identity}><ChevronDown size={15} /><span><strong>{eventLabel(event.event)} <small>{event.course}</small></strong><small className={styles.coverage}>{event.comparedSwimmerCount} of {event.swimmerCount} swimmers compared</small></span></span>
                  <span className={styles.metrics}>
                    <Metric label="Swims" value={event.swimCount} />
                    <Metric label="Dropped" value={event.comparableCount > 0 ? event.droppedCount : "—"} />
                    <Metric label="Average change" value={event.averageDeltaPercent === null ? "—" : signed(event.averageDeltaPercent, "%")} tone={changeKind(event.averageDeltaPercent)} />
                  </span>
                </summary>
                {expandedEvent === event.id && <div className={styles.detail}>
                  <RaceComparisonTable results={event.results} sets={standards.sets} names={names} showNames label={`${eventLabel(event.event)} ${event.course} results`} />
                </div>}
              </details>)}
              {!events.length && <p className={s.empty}>{query ? "No events match this search." : "No event results at this meet."}</p>}
            </div>
          </>}
        </div>
      ) : !result.error ? <p className={s.empty}>No meet results yet.</p> : null}
    </section>
  );
}

function RaceComparisonTable({ results, sets, names, label, showNames = false }: {
  results: MeetRaceComparison[];
  sets: StandardSet[];
  names: Map<string, string>;
  label: string;
  showNames?: boolean;
}) {
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={`${label} table`}><table className={styles.raceTable} aria-label={label}>
    <thead><tr><th scope="col">{showNames ? "Athlete" : "Event"}</th><th scope="col" className={styles.roundColumn}>Round</th><th scope="col">Pre-meet best</th><th scope="col">Result</th><th scope="col">Difference</th>{sets.length > 0 && <th scope="col" className={styles.rankColumn}>Rank</th>}</tr></thead>
    <tbody>{results.map(({ race, before, deltaMs, deltaPercent }) => {
      const hasTime = race.status === "OK" && Number.isFinite(race.time) && race.time > 0;
      const rank = hasTime ? motivationalRankForRace(race, sets) : null;
      return <tr key={race.id} data-race-id={race.id} data-delta-ms={deltaMs ?? undefined}>
        <th scope="row">{showNames ? <><Link href={athleteHref(race.athleteId)}>{names.get(race.athleteId) || race.athleteName || "Unknown athlete"}</Link><small>{[race.ageAtSwim != null ? `Age ${race.ageAtSwim}` : null, race.gender === "F" ? "Female" : race.gender === "M" ? "Male" : null].filter(Boolean).join(" · ")}</small></> : <>{eventLabel(race.event)} <small>{race.course}</small></>}<span className={styles.mobileExtras}><span>{rounds[race.round] || race.round || ""}</span>{rank && <MotivationalRankIcon tier={rank.rank.tier} size={16} />}</span></th>
        <td className={styles.roundColumn}>{rounds[race.round] || race.round || "—"}</td>
        <td className={styles.numeric}>{before ? formatSwimTime(before.time) : <span className={styles.unavailable}>No prior time</span>}</td>
        <td className={styles.numeric}>{race.status === "OK" ? hasTime ? formatSwimTime(race.time) : <span className={styles.unavailable} aria-label="No recorded time">—</span> : race.status}</td>
        <td className={styles.numeric} data-change={changeKind(deltaMs)}>{deltaMs === null ? <span className={styles.unavailable}>—</span> : <>{signed(deltaMs, "s", 1000)}{deltaPercent !== null && <small>{signed(deltaPercent, "%")}</small>}</>}</td>
        {sets.length > 0 && <td className={`${styles.rank} ${styles.rankColumn}`}>{rank ? <MotivationalRankIcon tier={rank.rank.tier} size={22} /> : <span className={styles.unavailable} aria-label="Unranked">—</span>}</td>}
      </tr>;
    })}</tbody>
  </table></div>;
}

function AdditionChart({
  counts,
  athletes,
}: {
  counts: RankCounts;
  athletes: number;
}) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...Object.values(counts));
  return (
    <div className={s.additions}>
      <div className={s.additionsHeading}>
        <strong>+{total}</strong>
        <div>
          <h3>Ranks added</h3>
          <p>
            {athletes} swimmer{athletes === 1 ? "" : "s"} earned a first rank or
            moved up in an event.
          </p>
        </div>
      </div>
      {total ? (
        <div className={s.additionBars}>
          {motivationalRanks
            .filter((rank) => counts[rank.tier] > 0)
            .map((rank) => (
              <div key={rank.tier} className={s.additionBar}>
                <span>
                  <MotivationalRankIcon tier={rank.tier} size={24} decorative />
                  {rank.name}
                </span>
                <div className={s.barTrack}>
                  <span
                    style={{
                      width: `${(counts[rank.tier] / max) * 100}%`,
                      background: rank.color,
                    }}
                  />
                </div>
                <strong>+{counts[rank.tier]}</strong>
              </div>
            ))}
        </div>
      ) : (
        <p className={s.empty}>No new ranks at this meet.</p>
      )}
    </div>
  );
}
