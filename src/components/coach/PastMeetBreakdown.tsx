"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, X } from "lucide-react";
import { Input } from "@/components/shared/Input";
import { MotivationalRankIcon } from "@/components/collection/MotivationalRankIcon";
import { motivationalRankForRace, motivationalRanks } from "@/components/collection/motivational-ranks";
import { athleteHref } from "@/components/collection/TeamReportParts";
import { eligibleTeamRace, type RankCounts, type TeamData } from "@/components/collection/team-data";
import { eventLabel, rounds, type Race } from "@/components/collection/times-data";
import { useTeamMeet } from "@/components/collection/use-team-data";
import { useStandards } from "@/components/collection/use-standards";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import { buildCoachMeetBreakdown, type MeetRaceComparison } from "@/components/coach/meet-breakdown";
import { shortAthleteName, shorthandEventLabel } from "./meet-format";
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

type MeetOverview = ReturnType<typeof buildCoachMeetBreakdown>;

function FeaturedList<T>({ id, title, items, renderItem, itemKey, empty }: {
  id: string; title: string; items: T[]; renderItem: (item: T) => ReactNode;
  itemKey: (item: T) => string; empty: string;
}) {
  return <section className={styles.feature} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{title}</h3>
    {items.length ? <ol className={styles.featureList}>
      {items.slice(0, 5).map((item, index) => <li key={itemKey(item)}><span className={styles.place}>{index + 1}</span>{renderItem(item)}</li>)}
    </ol> : <p className={styles.empty}>{empty}</p>}
  </section>;
}

function FeaturedLists({ overview, sets, names, loadingRanks }: {
  overview: MeetOverview; sets: StandardSet[]; names: Map<string, string>; loadingRanks: boolean;
}) {
  return (
          <div className={styles.features}>
            <FeaturedList key="athletes" id="most-improved" title="Most improved athletes" items={overview.mostImprovedAthletes} itemKey={athlete => athlete.athleteId} empty="No comparable time drops at this meet." renderItem={athlete => <>
              <span className={styles.featureIdentity}><Link href={athleteHref(athlete.athleteId)} title={athlete.name}>{athlete.name}</Link><small>{athlete.droppedCount} best {athlete.droppedCount === 1 ? "time" : "times"} · {athlete.swimCount} {athlete.swimCount === 1 ? "swim" : "swims"}</small></span>
              <strong className={styles.featureValue}>{(athlete.totalDroppedMs / 1000).toFixed(2)}s<small>dropped</small></strong>
            </>} />
            <FeaturedList key="drops" id="biggest-drops" title="Biggest time drops" items={overview.biggestTimeDrops} itemKey={({ race }) => race.id} empty="No comparable time drops at this meet." renderItem={({ race, before, deltaMs, deltaPercent }) => <>
              <span className={styles.featureIdentity}><span className={styles.featureLine}><Link href={athleteHref(race.athleteId)} title={names.get(race.athleteId) || race.athleteName}>{shortAthleteName(names.get(race.athleteId) || race.athleteName || "Unknown athlete")}</Link><span title={`${eventLabel(race.event)} ${race.course}`}>{shorthandEventLabel(race.event)} {race.course}</span></span><small>{before && formatSwimTime(before.time)} → {formatSwimTime(race.time)}</small></span>
              <strong className={styles.featureValue}>{Math.abs(deltaPercent!).toFixed(2)}%<small>{(Math.abs(deltaMs!) / 1000).toFixed(2)}s dropped</small></strong>
            </>} />
            <FeaturedList key="ranks" id="athlete-highlights" title="Athlete highlights" items={overview.rankUps} itemKey={({ comparison }) => comparison.race.id} empty={sets.length > 0 ? "No new ranks at this meet." : loadingRanks ? "Loading motivational ranks…" : "Motivational ranks unavailable."} renderItem={({ athleteId, name, comparison: { race, before } }) => <>
              <span className={styles.featureIdentity}><span className={styles.featureLine}><Link href={athleteHref(athleteId)} title={name}>{shortAthleteName(name)}</Link><span title={`${eventLabel(race.event)} ${race.course}`}>{shorthandEventLabel(race.event)} {race.course}</span></span><small>{before ? formatSwimTime(before.time) : "No prior time"} → {formatSwimTime(race.time)}</small></span>
              <span className={styles.rankTransition}><SwimRankIcon race={before} eventRace={race} sets={sets} size={24} /><span aria-hidden="true">→</span><SwimRankIcon race={race} eventRace={race} sets={sets} size={24} /></span>
            </>} />
          </div>
  );
}

export default function PastMeetBreakdown({
  initial, meetId, expanded, onExpandedChange, search, onSearchChange,
  expandedEvent, onExpandedEventChange,
}: {
  initial: TeamData;
  meetId: string;
  expanded: string | null;
  onExpandedChange: (id: string | null, name?: string) => void;
  search: string;
  onSearchChange: (search: string) => void;
  expandedEvent: string | null;
  onExpandedEventChange: (id: string | null) => void;
}) {
  const standards = useStandards(true, false);
  const result = useTeamMeet(initial, meetId);
  const overview = useMemo(
    () => (result.data ? buildCoachMeetBreakdown(result.data, initial.roster, standards.sets) : null),
    [result.data, initial.roster, standards.sets],
  );
  const names = new Map(overview?.athletes.map(athlete => [athlete.athleteId, athlete.name]));
  const hasRanks = standards.sets.length > 0;
  const error = result.error || standards.error;
  const retry = () => {
    if (result.error) result.retry();
    if (standards.error) standards.retry();
  };
  const meet = initial.meets.find(item => item.id === meetId);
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
        <div className={styles.content}>
          <section className={styles.overview} aria-label="Meet overview">
            <dl className={styles.stats}>
              {[
                ["Athletes", overview.athleteCount], ["Swims", overview.swimCount], ["Swims per athlete", overview.averageSwimsPerAthlete.toFixed(1)],
                ["Best times", overview.droppedCount], ["Bests per athlete", overview.averageBestsPerAthlete.toFixed(1)],
              ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </section>

          <FeaturedLists key={meetId} overview={overview} sets={standards.sets} names={names} loadingRanks={standards.loading} />

          <MeetReports key={`${meetId}-report`} overview={overview} sets={standards.sets} names={names} search={search} onSearchChange={onSearchChange} selectedId={expanded} onSelect={onExpandedChange} selectedEventId={expandedEvent} onEventSelect={onExpandedEventChange} />

          <section className={styles.rankBreakdown} aria-label="Rank breakdown">
            <h3>Rank breakdown</h3>
            {hasRanks ? <>
              <AdditionChart firstCompletions={overview.firstCompletionCount} counts={overview.changes} athletes={overview.athletes.filter(athlete => athlete.additions.length > 0).length} />
              <RankResults key={meetId} results={overview.results} sets={standards.sets} names={names} />
            </> : <p className={styles.note} role="status">{standards.loading ? "Loading motivational ranks…" : "Motivational ranks unavailable. Time comparisons are still shown."}</p>}
          </section>
        </div>
      ) : !result.error ? <p className={s.empty}>No meet results yet.</p> : null}
    </section>
  );
}

function MeetReports({ overview, sets, names, search, onSearchChange, selectedId, onSelect, selectedEventId, onEventSelect }: {
  overview: MeetOverview; sets: StandardSet[]; names: Map<string, string>;
  search: string; onSearchChange: (search: string) => void;
  selectedId: string | null; onSelect: (id: string | null, name?: string) => void;
  selectedEventId: string | null; onEventSelect: (id: string | null) => void;
}) {
  const [searching, setSearching] = useState(() => Boolean(search && !selectedId && !selectedEventId));
  const searchRef = useRef<HTMLInputElement>(null);
  const eventSelectRef = useRef<HTMLSelectElement>(null);
  const reportHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const selected = overview.athletes.find(athlete => athlete.athleteId === selectedId);
  const events = overview.events;
  const selectedEvent = !selected ? events.find(event => event.id === selectedEventId) : undefined;
  const courses = [...new Set(events.map(event => event.course))];
  const courseNames: Record<string, string> = { SCY: "Short course yards", LCM: "Long course meters", SCM: "Short course meters" };
  const selectedAthleteId = selected?.athleteId;
  useEffect(() => {
    if (!searching && selectedAthleteId && pendingFocus.current === selectedAthleteId) {
      reportHeadingRef.current?.focus();
      pendingFocus.current = null;
    }
  }, [selectedAthleteId, searching]);
  const query = search.trim().toLocaleLowerCase();
  const matches = overview.athletes.filter(athlete => athlete.name.toLocaleLowerCase().includes(query));
  const showMatches = query.length > 0 && searching;
  const choose = (id: string, focusReport = true) => {
    const athlete = overview.athletes.find(item => item.athleteId === id);
    if (!athlete) return;
    pendingFocus.current = focusReport ? id : null;
    setSearching(false);
    onSelect(id, athlete.name);
  };
  return <section className={styles.panel} aria-label="Meet reports">
    <div className={styles.reportSelection}>
      <div className={styles.athleteSelection}>
        <h3 id="meet-athletes-heading">Athlete report</h3>
        <div className={styles.athleteControls}>
          <div className={styles.athleteSearch} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearching(false); }}>
            <Input ref={searchRef} type="search" className={styles.search} aria-label="Search meet athletes" placeholder="Find an athlete" value={search} onChange={event => { setSearching(true); onSearchChange(event.target.value); }} onFocus={() => setSearching(true)} onKeyDown={event => {
              if (event.key === "Enter" && showMatches && matches.length === 1) { event.preventDefault(); choose(matches[0].athleteId); }
              if (event.key === "Escape") setSearching(false);
            }} />
            {showMatches && <div className={styles.searchResults}>
              {matches.length ? <ul aria-label="Matching athletes">{matches.map(athlete => <li key={athlete.athleteId}><button type="button" data-athlete-id={athlete.athleteId} aria-label={`View report for ${athlete.name}`} aria-controls="selected-athlete-report" onMouseDown={event => event.preventDefault()} onClick={() => choose(athlete.athleteId)}><span>{athlete.name}</span><ArrowUpRight size={15} /></button></li>)}</ul> : <p className={styles.empty} role="status">No athletes match this search.</p>}
            </div>}
          </div>
          <select className={styles.reportSelect} aria-label="Select athlete" value={selected?.athleteId ?? ""} onChange={event => {
            if (event.target.value) choose(event.target.value, false);
            else { setSearching(false); onSelect(null); }
          }}>
            <option value="">Select an athlete</option>
            {overview.athletes.map(athlete => <option key={athlete.athleteId} value={athlete.athleteId}>{athlete.name}</option>)}
          </select>
        </div>
      </div>
      <div className={styles.eventSelection}>
        <div className={styles.listHeading}><h3 id="meet-events-heading">Event report</h3><span>{events.length}</span><span>{courses.map(course => courseNames[course] || course).join(" · ")}</span></div>
        <select ref={eventSelectRef} className={styles.reportSelect} aria-label="Select event" value={selectedEvent?.id ?? ""} disabled={!events.length} onChange={event => { setSearching(false); onEventSelect(event.target.value || null); }}>
          <option value="">Select an event</option>
          {events.map(event => <option key={event.id} value={event.id}>{shorthandEventLabel(event.event)}{courses.length > 1 ? ` ${event.course}` : ""}</option>)}
        </select>
      </div>
    </div>
    {selected ? <div id="selected-athlete-report" className={styles.selectedReport} data-selected-athlete-id={selected.athleteId}>
      <div className={styles.reportHeading}><h4 ref={reportHeadingRef} tabIndex={-1}>{selected.name}</h4><button className={styles.closeButton} type="button" aria-label="Close athlete report" onClick={() => { onSelect(null); setSearching(true); searchRef.current?.focus(); }}><X size={16} />Close</button></div>
      <div className={styles.reportMetrics}>
        <Metric label="Swims" value={selected.swimCount} />
        <Metric label="Best times" value={selected.droppedCount} />
        <Metric label="Time dropped" value={`${(selected.totalDroppedMs / 1000).toFixed(2)}s`} tone={selected.totalDroppedMs > 0 ? "drop" : undefined} />
      </div>
      <div className={styles.detailHeading}><Link href={athleteHref(selected.athleteId)}>View Times</Link><span>{selected.comparableCount} of {selected.swimCount} swims compared</span></div>
      <RaceComparisonTable results={selected.results} sets={sets} names={names} label={`${selected.name} races`} />
    </div> : selectedEvent ? <div className={`${styles.selectedReport} ${styles.eventPanel}`} role="region" id="meet-event-results" aria-labelledby="selected-event-heading">
      <div className={styles.reportHeading}><h4 id="selected-event-heading">{eventLabel(selectedEvent.event)} <small>{selectedEvent.course}</small></h4><button className={styles.closeButton} type="button" aria-label="Close event report" onClick={() => { onEventSelect(null); eventSelectRef.current?.focus(); }}><X size={16} />Close</button></div>
      <div className={styles.reportMetrics}>
        <Metric label="Swims" value={selectedEvent.swimCount} />
        <Metric label="Dropped" value={selectedEvent.droppedCount} />
        <Metric label="Average change" value={selectedEvent.averageDeltaPercent === null ? "—" : signed(selectedEvent.averageDeltaPercent, "%")} tone={changeKind(selectedEvent.averageDeltaPercent)} />
      </div>
      <RaceComparisonTable results={selectedEvent.results} sets={sets} names={names} showNames compactAthletes label={`${eventLabel(selectedEvent.event)} ${selectedEvent.course} results`} />
    </div> : <p className={styles.reportEmpty}>Choose an athlete or event to view their meet report.</p>}
  </section>;
}

function RankResults({ results, sets, names }: { results: MeetRaceComparison[]; sets: StandardSet[]; names: Map<string, string> }) {
  const rankedResults = useMemo(() => results.map(result => ({
    result, tier: eligibleTeamRace(result.race) ? motivationalRankForRace(result.race, sets)?.rank.tier ?? "unranked" : "unranked",
  })), [results, sets]);
  const chips = [{ tier: "unranked", name: "Unranked" }, ...motivationalRanks];
  const counts = new Map<string, number>();
  for (const { tier } of rankedResults) counts.set(tier, (counts.get(tier) ?? 0) + 1);
  const [choice, setChoice] = useState<string | null>(null);
  // The standards hook can refresh cached ranks after the first render.
  const selected = choice ?? chips.findLast(chip => counts.has(chip.tier))?.tier ?? "unranked";
  const [showAll, setShowAll] = useState(false);
  const filtered = rankedResults.filter(({ tier }) => tier === selected).map(({ result }) => result);
  const visible = showAll ? filtered : filtered.slice(0, 10);
  return <>
    <div className={styles.rankChips} role="group" aria-label="Filter swims by rank">
      {chips.map(chip => <button key={chip.tier} type="button" aria-pressed={selected === chip.tier} disabled={!counts.get(chip.tier)} onClick={() => { setChoice(chip.tier); setShowAll(false); }}>
        {chip.tier !== "unranked" && <MotivationalRankIcon tier={chip.tier} size={20} decorative />}
        {chip.name}<span>{counts.get(chip.tier) ?? 0}</span>
      </button>)}
    </div>
    <p className={styles.resultCount} role="status">{visible.length < filtered.length ? `${visible.length} of ${filtered.length} results` : `${filtered.length} ${filtered.length === 1 ? "result" : "results"}`}</p>
    <div id="rank-result-list">
      {visible.length ? <RaceComparisonTable results={visible} sets={sets} names={names} showNames showEvents label="Rank results" /> : <p className={styles.empty}>No {chips.find(chip => chip.tier === selected)?.name.toLowerCase()} results at this meet.</p>}
    </div>
    {filtered.length > 10 && <button className={styles.expandButton} type="button" aria-expanded={showAll} aria-controls="rank-result-list" onClick={() => setShowAll(value => !value)}>{showAll ? "Show first 10" : "Show all"}</button>}
  </>;
}

function SwimRankIcon({ race, eventRace, sets, size = 16 }: { race: Race | null; eventRace: Race; sets: StandardSet[]; size?: number }) {
  const ranked = race && eligibleTeamRace(race) ? motivationalRankForRace(race, sets) : null;
  const event = `${eventLabel(eventRace.event)} ${eventRace.course}`;
  const label = ranked
    ? `${ranked.rank.name} rank: USA Swimming ${ranked.rank.tier} motivational standard · ${event} · ${ranked.cut.age}`
    : `${race ? "Unranked" : "No prior time"} · ${event}`;
  return <span className={styles.swimRank} role="img" aria-label={label} title={label}>
    {ranked ? <MotivationalRankIcon tier={ranked.rank.tier} size={size} decorative /> : <span className={styles.unrankedIcon} style={{ width: size, height: size }} aria-hidden="true">—</span>}
  </span>;
}

function RaceComparisonTable({ results, sets, names, label, showNames = false, showEvents = false, compactAthletes = false }: {
  results: MeetRaceComparison[];
  sets: StandardSet[];
  names: Map<string, string>;
  label: string;
  showNames?: boolean;
  showEvents?: boolean;
  compactAthletes?: boolean;
}) {
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={`${label} table`}><table className={`${styles.raceTable}${compactAthletes ? ` ${styles.eventRaceTable}` : ""}`} aria-label={label}>
    <thead><tr><th scope="col">{showNames ? "Athlete" : "Event"}</th><th scope="col" className={styles.roundColumn}>Round</th><th scope="col">Pre-meet best</th>{compactAthletes && <th scope="col">Difference</th>}<th scope="col">Result</th>{!compactAthletes && <th scope="col">Difference</th>}{sets.length > 0 && !compactAthletes && <th scope="col" className={styles.rankColumn}>Rank</th>}</tr></thead>
    <tbody>{results.map(({ race, before, deltaMs, deltaPercent }) => {
      const hasTime = race.status === "OK" && Number.isFinite(race.time) && race.time > 0;
      const rank = hasTime && eligibleTeamRace(race) ? motivationalRankForRace(race, sets) : null;
      const fullName = names.get(race.athleteId) || race.athleteName || "Unknown athlete";
      const difference = <td className={styles.numeric} data-change={changeKind(deltaMs)}>{deltaMs === null ? <span className={styles.unavailable}>—</span> : <>{signed(deltaMs, "s", 1000)}{deltaPercent !== null && <small>{signed(deltaPercent, "%")}</small>}</>}</td>;
      return <tr key={race.id} data-race-id={race.id} data-delta-ms={deltaMs ?? undefined} title={compactAthletes ? `${fullName} · ${rounds[race.round] || race.round || "Round unavailable"}` : undefined}>
        <th scope="row">{showNames ? compactAthletes ? <span className={styles.compactIdentity}><Link href={athleteHref(race.athleteId)} title={fullName}>{shortAthleteName(fullName)}</Link><small>{race.ageAtSwim ?? "—"}{race.gender === "F" || race.gender === "M" ? race.gender : ""}</small><span className="sr-only">{rounds[race.round] || race.round}</span></span> : <><Link href={athleteHref(race.athleteId)}>{fullName}</Link>{showEvents && <small>{eventLabel(race.event)} · {race.course}</small>}<small>{[race.ageAtSwim != null ? `Age ${race.ageAtSwim}` : null, race.gender === "F" ? "Female" : race.gender === "M" ? "Male" : null].filter(Boolean).join(" · ")}</small></> : <>{eventLabel(race.event)} <small>{race.course}</small></>}{!compactAthletes && <span className={styles.mobileExtras}><span>{rounds[race.round] || race.round || ""}</span>{rank && <MotivationalRankIcon tier={rank.rank.tier} size={16} />}</span>}</th>
        <td className={styles.roundColumn}>{rounds[race.round] || race.round || "—"}</td>
        <td className={styles.numeric}><span className={styles.timeWithRank}>{before ? formatSwimTime(before.time) : <span className={styles.unavailable}>No prior time</span>}{compactAthletes && before && sets.length > 0 && <SwimRankIcon race={before} eventRace={race} sets={sets} size={14} />}</span></td>
        {compactAthletes && difference}
        <td className={styles.numeric}><span className={styles.timeWithRank}>{race.status === "OK" ? hasTime ? formatSwimTime(race.time) : <span className={styles.unavailable} aria-label="No recorded time">—</span> : race.status}{compactAthletes && sets.length > 0 && <SwimRankIcon race={race} eventRace={race} sets={sets} size={14} />}</span></td>
        {!compactAthletes && difference}
        {sets.length > 0 && !compactAthletes && <td className={`${styles.rank} ${styles.rankColumn}`}>{rank ? <MotivationalRankIcon tier={rank.rank.tier} size={22} /> : <span className={styles.unavailable} aria-label="Unranked">—</span>}</td>}
      </tr>;
    })}</tbody>
  </table></div>;
}

function AdditionChart({
  counts,
  athletes,
  firstCompletions,
}: {
  counts: RankCounts;
  athletes: number;
  firstCompletions: number;
}) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const max = Math.max(1, firstCompletions, ...Object.values(counts));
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
      <div className={`${s.additionBars} ${styles.completionBars}`}>
          <div className={s.additionBar} data-first-completions={firstCompletions} title="First recorded successful swim in an event and course, once per athlete.">
            <span><Check size={24} aria-hidden="true" />First completion</span>
            <div className={s.barTrack}><span style={{ width: `${(firstCompletions / max) * 100}%`, background: "var(--accent)" }} /></div>
            <strong>{firstCompletions}</strong>
          </div>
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
    </div>
  );
}
