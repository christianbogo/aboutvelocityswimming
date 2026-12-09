"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth/context";
import { isCoach } from "@/lib/tools-access";
import type { AthleteAssessment, CoachAthlete, CoachMeet, CoachResponse, EventAssessment, MeetDefinition, MeetEvent } from "@/lib/coach/types";
import styles from "./CoachPage.module.css";
import adminStyles from "@/features/workshare/components/admin/Accounts.module.css";
import { Input } from "@/components/shared/Input";
import { Button } from "@/components/shared/Button";
import CopyReportButton from "./CopyReportButton";
import { bonusPolicy, entryLimits, formatAthleteReport, formatEventReport, formatGroupReport, formatTeamReport, type ReportTextOptions } from "@/lib/coach/report-text";
import { getVerificationItems, type VerificationItem } from "@/lib/coach/verification";

type View = "qualified" | "close" | "dequalified" | "excluded" | "bonuses" | "review" | "all";
function reportViews(maximum: boolean, bonus: boolean, standardsOnly: boolean, hasExclusion: boolean): [View, string][] {
  const views: [View, string][] = [["qualified", standardsOnly ? "Meets standard" : maximum ? "Eligible" : "Qualified"]];
  if (maximum) views.push(["dequalified", "Dequalified"]);
  if (hasExclusion) views.push(["excluded", "Ineligible"]);
  views.push(["close", "Close"]);
  if (bonus) views.push(["bonuses", "Bonuses"]);
  return [...views, ["review", "Verify"], ["all", "All athletes"]];
}
function canEnter(event: EventAssessment, maximum: boolean) {
  return event.status === "qualified" || event.status === "eligible" || (maximum && event.status === "close");
}
export function time(ms: number | null | undefined) {
  if (ms == null) return "—";
  const hundredths = Math.round(ms / 10);
  const seconds = Math.floor(hundredths / 100);
  return `${seconds >= 60 ? `${Math.floor(seconds / 60)}:` : ""}${String(seconds % 60).padStart(seconds >= 60 ? 2 : 1, "0")}.${String(hundredths % 100).padStart(2, "0")}`;
}
function date(value: string) { return new Date(value.length === 10 ? `${value}T12:00:00Z` : value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }); }
function isClose(event: EventAssessment, percent: number) { return !["unknown", "age-ineligible", "meet-ineligible", "dequalified"].includes(event.status) && event.gapPercent != null && event.gapPercent > 0 && event.gapPercent <= percent; }
function eventState(event: EventAssessment, percent: number, maximum: boolean, standardsOnly = false, hasBonuses = true) {
  if (event.status === "meet-ineligible") return "Ineligible";
  if (event.status === "qualified") return standardsOnly ? "Meets standard" : "Qualified";
  if (event.status === "dequalified") return "Dequalified";
  if (isClose(event, percent)) return "Close";
  if (canEnter(event, maximum)) return "Eligible";
  if (event.status === "age-ineligible") return "Outside age group";
  if (event.status === "unknown") return "Verify";
  if (standardsOnly) return event.status === "no-time" ? "No time" : "Outside standard";
  if (!maximum && !hasBonuses) return event.status === "no-time" ? "No time" : "Outside cut";
  if (!maximum) return event.bonusEligible ? "Bonus eligible" : "Not bonus eligible";
  if (event.status === "no-time") return "No time";
  return "Outside cut";
}
function closeGap(assessment: EventAssessment, event?: MeetEvent) {
  if (assessment.gapMs == null) return "";
  const code = assessment.swim?.eventCode;
  const alternate = code && event?.entryEventCodes && !event.entryEventCodes.includes(code);
  const gap = ` +${time(assessment.gapMs)}`;
  if (!alternate) return gap;
  const [distance, stroke] = code.split("_");
  const strokes: Record<string, string> = { BK: "back", BR: "breast", FL: "fly", FR: "free", IM: "IM" };
  return `${gap} in ${distance} ${strokes[stroke] ?? stroke}`;
}
function meetAge(athlete: CoachAthlete) {
  if (athlete.age != null) return String(athlete.age);
  if (athlete.ageMin != null && athlete.ageMax != null) return `${athlete.ageMin}–${athlete.ageMax}`;
  return "unverified";
}
function sourceLink(url: string | null) { if (!url) return null; try { return ["https:", "http:"].includes(new URL(url).protocol) ? url : null; } catch { return null; } }

function VerificationDetails({ items }: { items: VerificationItem[] }) {
  return <ul className={styles.verificationList}>{items.map(item => <li key={item.id}>
    <h4>{item.label}</h4>
    {item.swims.map(swim => <p key={swim.id}>{time(swim.timeMs)} {swim.eventCode.split("_").at(-1)} · {date(swim.date)} · {swim.meetName}</p>)}
    <p>{item.reason}</p><p>{item.action}</p>
    {item.swims.map(swim => {
      const url = sourceLink(swim.sourceUrl);
      return url ? <a key={swim.id} href={url} target="_blank" rel="noreferrer">Result source</a> : null;
    })}
  </li>)}</ul>;
}

function AthleteDetail({ row, rows, meet, percent, copyOptions, review }: { row: AthleteAssessment; rows: AthleteAssessment[]; meet: MeetDefinition; percent: number; copyOptions: ReportTextOptions; review: boolean }) {
  const maximum = meet.rules.qualificationMode === "maximum";
  const verification = getVerificationItems(meet, row);
  const priority = (event: EventAssessment) => {
    if (event.status === "qualified") return 0;
    if (isClose(event, percent)) return 1;
    if (canEnter(event, maximum)) return 0;
    return event.bonusEligible ? 2 : 3;
  };
  const events = meet.events.flatMap(event => {
    const assessment = row.events.find(e => e.eventId === event.id);
    return assessment && assessment.status !== "age-ineligible" ? [{ event, assessment }] : [];
  }).sort((a, b) => priority(a.assessment) - priority(b.assessment));
  return <div className={styles.detail}>
    {row.meetExclusion && <section className={styles.notice} aria-label="Meet eligibility">
      <h3>{row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Verify meet eligibility"}</h3>
      <p>{row.meetExclusion.reason}</p>
      <ul className={styles.verificationList}>{row.meetExclusion.matches.map(({ swim, cut }) => {
        const url = sourceLink(swim.sourceUrl);
        return <li key={`${swim.id}:${cut.eventCode}`}><p>{swim.eventCode.replaceAll("_", " ")} · {time(swim.timeMs)} · exclusion cut {time(cut.timeMs)} {cut.eventCode.split("_").at(-1)}</p><p>{date(swim.date)} · {swim.meetName}</p>{swim.officialAssumed && <p>Verify official status: assumed during import.</p>}{url && <a href={url} target="_blank" rel="noreferrer">Result source</a>}</li>;
      })}</ul>
      {meet.exclusion?.source.url && <a href={meet.exclusion.source.url} target="_blank" rel="noreferrer">Exclusion standards</a>}
    </section>}
    {verification.length > 0 && (review ? <section aria-label="Verification details"><h3>Verify</h3><VerificationDetails items={verification} /></section> : <details className={styles.verification}>
      <summary>{verification.length} {verification.length === 1 ? "check" : "checks"} to verify</summary><VerificationDetails items={verification} />
    </details>)}
    <div className={styles.scroll}><table className={styles.detailTable}>
      <thead><tr><th scope="col">Event</th><th scope="col">Status</th><th scope="col">{maximum ? "Compared time" : "Best"}</th><th scope="col">Cut</th><th scope="col">Gap</th><th scope="col">Evidence</th></tr></thead>
      <tbody>{events.map(({ event, assessment }) => {
        const swim = assessment.swim;
        const state = eventState(assessment, percent, maximum, meet.state === "standards-published", meet.rules.bonusLimit > 0);
        const evidence = swim ?? assessment.entrySwim;
        const url = sourceLink(evidence?.sourceUrl ?? null);
        const bonus = assessment.bonusEligible && isClose(assessment, percent);
        return <tr key={event.id}>
          <th scope="row"><div className={styles.eventName}><CopyReportButton iconOnly label={`Copy event ${event.label}`} getText={() => formatEventReport(meet, rows, event.id, copyOptions)} title={`Copy the full-team ${event.label} breakdown`} /><span>{event.label}</span></div><small>{event.day ? date(event.day) : "Event day pending"}</small>{maximum && canEnter(assessment, true) && <small>{assessment.entrySwim ? `Entry best ${time(assessment.entrySwim.timeMs)} ${assessment.entrySwim.eventCode.split("_").at(-1)}` : "Estimate needed"}</small>}</th>
          <td><span className={styles.badge} data-status={state}>{state}</span>{bonus && <small>Bonus eligible</small>}{!maximum && assessment.bonusEligible && assessment.entrySwim && assessment.entrySwim.id !== swim?.id ? <small>Bonus entry {time(assessment.entrySwim.timeMs)} {assessment.entrySwim.eventCode.replaceAll("_", " ")}</small> : null}</td>
          <td className={styles.numeric}>{time(swim?.timeMs)}<small>{swim?.eventCode.replaceAll("_", " ")}</small></td>
          <td className={styles.numeric}>{time(assessment.cut?.timeMs)}</td>
          <td className={styles.numeric}>{assessment.gapMs == null ? "—" : `${assessment.gapMs > 0 ? "+" : assessment.gapMs < 0 ? "−" : ""}${time(Math.abs(assessment.gapMs))}`}<small>{assessment.gapPercent == null ? "" : `${assessment.gapPercent > 0 ? "+" : ""}${assessment.gapPercent.toFixed(2)}%`}</small></td>
          <td>{evidence ? <details><summary>{evidence.officialAssumed ? "Verify source" : date(evidence.date)}</summary><p>{date(evidence.date)} · {evidence.meetName}</p><p>{evidence.officialAssumed ? "Official status was assumed during import. Compare the swimmer, event, course and time with the published official results." : "Recorded as official; confirm entry proof."}</p>{url ? <a href={url} target="_blank" rel="noreferrer">Result source</a> : evidence.officialAssumed && <p>No source link saved. Locate the official results for this meet.</p>}<small>Result {evidence.id}</small></details> : "—"}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}

export default function CoachPage({ meets }: { meets: CoachMeet[] }) {
  const { user, loading } = useAuth();
  const allowed = isCoach(user?.email, user?.emailVerified === true);
  if (loading) return <main className={`${adminStyles.workspace} ${styles.page}`}><p role="status">Loading Coach…</p></main>;
  if (!allowed || !user) return <main className={`${adminStyles.workspace} ${styles.page}`}><h1>Coach</h1><p>This account does not have Coach access.</p></main>;
  return <CoachWorkspace key={user.uid} owner={user.uid} meets={meets} />;
}

function CoachWorkspace({ owner, meets }: { owner: string; meets: CoachMeet[] }) {
  const [payload, setPayload] = useState<{ owner: string; reports: Record<string, CoachResponse> } | null>(null);
  const [meetId, setMeetId] = useState(meets[0]?.id ?? "");
  const [view, setView] = useState<View>("qualified");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [eventId, setEventId] = useState("");
  const [percent, setPercent] = useState(3);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const refresh = useCallback(async (targetMeetId = meetId) => {
    if (!targetMeetId) return;
    const version = ++sequence.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    try {
      const response = await fetch(`/api/coach?meet=${encodeURIComponent(targetMeetId)}`, { cache: "no-store", signal: controller.signal });
      if (response.status === 403 || response.status === 401) {
        if (sequence.current === version) setPayload(null);
        throw new Error("Coach access is required. Sign in again.");
      }
      if (!response.ok) throw new Error("Could not load the report. Try again.");
      const data = await response.json() as CoachResponse;
      if (sequence.current === version) {
        setPayload(previous => ({ owner, reports: { ...(previous?.owner === owner ? previous.reports : {}), [targetMeetId]: data } }));
        setError("");
      }
    } catch (cause) {
      if (sequence.current === version && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the report.");
    } finally { if (sequence.current === version) setPending(false); }
  }, [owner, meetId]);
  const cancelPending = useCallback(() => { sequence.current++; abort.current?.abort(); }, []);
  const data = payload?.owner === owner ? payload?.reports[meetId] : null;
  const generated = Boolean(data?.report);
  useEffect(() => cancelPending, [cancelPending]);
  useEffect(() => {
    if (!generated) return;
    const foreground = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(foreground, 60_000);
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    return () => { clearInterval(timer); window.removeEventListener("focus", foreground); document.removeEventListener("visibilitychange", foreground); };
  }, [refresh, generated]);
  const selectedMeet = meets.find(m => m.id === meetId);
  const meet = selectedMeet?.state === "scheduled" ? undefined : selectedMeet;
  const maximum = meet?.rules.qualificationMode === "maximum";
  const standardsOnly = meet?.state === "standards-published";
  const views = reportViews(maximum, Boolean(meet?.rules.bonusLimit), standardsOnly, Boolean(meet?.exclusion));
  const rows = data?.report?.athletes ?? [];
  const copyOptions: ReportTextOptions = { closePercent: percent, refreshedAt: data?.refreshedAt ?? "", latestSwimDate: data?.report?.latestSwimDate ?? null };
  const verification = new Map(rows.map(row => [row.athlete.id, meet ? getVerificationItems(meet, row) : []]));
  const relevantChecks = (row: AthleteAssessment) => (verification.get(row.athlete.id) ?? []).filter(item => !eventId || item.eventIds.includes(eventId));
  const relevant = (row: AthleteAssessment) => eventId ? row.events.filter(e => e.eventId === eventId) : row.events;
  const matchesEvent = (event: EventAssessment, tab: View) => {
    if (tab === "excluded") return event.status === "meet-ineligible";
    if (tab === "close") return isClose(event, percent);
    if (tab === "dequalified") return event.status === "dequalified";
    if (tab === "bonuses") return event.bonusEligible;
    return canEnter(event, maximum);
  };
  const matches = (row: AthleteAssessment, tab: View) => {
    if (tab === "all") return true;
    if (tab === "review") return relevantChecks(row).length > 0;
    if (tab === "excluded") return row.meetExclusion?.status === "excluded";
    if (row.meetExclusion) return false;
    return relevant(row).some(event => matchesEvent(event, tab));
  };
  function selectMeet(next: CoachMeet) {
    if (next.id === selectedMeet?.id) return;
    cancelPending();
    setPending(false);
    setMeetId(next.id);
    setView("qualified");
    setExpanded(null);
    setEventId("");
    setError("");
    if (next.state !== "scheduled") setPercent(next.rules.closePercent);
    if (next.state !== "scheduled" && payload?.owner === owner && payload?.reports[next.id]?.report) void refresh(next.id);
  }
  const columnLabel: Record<View, string> = {
    qualified: standardsOnly ? "Meets standard" : maximum ? "Eligible events" : "Qualified events",
    dequalified: "Dequalified events",
    excluded: "Meet eligibility",
    close: standardsOnly ? "Close to standard" : maximum ? "Close to dequalifying" : "Close to qualifying",
    bonuses: "Bonus options",
    review: "Verification",
    all: "Events",
  };
  const base = rows.filter(row => row.athlete.name.toLowerCase().includes(search.toLowerCase()) && (!group || row.athlete.group === group));
  const chipCount = (row: AthleteAssessment) => view === "excluded" ? row.meetExclusion?.matches.length ?? 0 : view === "review" ? relevantChecks(row).length : relevant(row).filter(event => matchesEvent(event, view)).length;
  const filtered = base.filter(row => matches(row, view)).sort((a, b) => chipCount(b) - chipCount(a) || a.athlete.name.localeCompare(b.athlete.name));
  const copyLabel = (id: View) => id === "excluded" ? "Copy all ineligible" : id === "qualified" && standardsOnly ? "Copy all meets standard" : id === "review" ? "Copy all verify" : id === "all" ? "Copy all athletes" : id === "qualified" && maximum ? "Copy all eligible" : `Copy all ${id}`;
  return <main className={`${adminStyles.workspace} ${styles.page}`}>
    <h1 className="sr-only">Coach</h1>
    <header className={styles.header}>
      <nav className={`${adminStyles.tabs} ${styles.meets}`} aria-label="Meets">{meets.map(m => <button className={adminStyles.tabButton} key={m.id} type="button" aria-current={m.id === meetId ? "page" : undefined} onClick={() => selectMeet(m)}>{m.shortName}</button>)}</nav>
      {generated && <Button type="button" variant="outline" onClick={() => void refresh()} disabled={pending}>{pending ? "Refreshing…" : "Refresh"}</Button>}
    </header>
    {error && <p role="alert" className={styles.warning}>{error}{data ? " Showing the last successful report." : ""}</p>}
    {selectedMeet?.state === "scheduled" ? <section className={styles.meetHeading}>
      <div><h2>{selectedMeet.name}</h2><p>{date(selectedMeet.startDate)} – {date(selectedMeet.endDate)} · {selectedMeet.location}</p>
        {selectedMeet.notes.map(note => <p key={note}>{note}</p>)}
        {selectedMeet.source.url && <p><a href={selectedMeet.source.url} target="_blank" rel="noreferrer">IES meet calendar</a></p>}
      </div>
    </section> : !meet ? <p role="status">No meets available.</p> : !data?.report ? <section className={styles.meetHeading}>
      <div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p>{meet.reportNotice ? <p className={styles.footnote}>{meet.reportNotice}</p> : null}</div>
      <Button type="button" onClick={() => void refresh()} disabled={pending}>{pending ? "Generating…" : "Generate Report"}</Button>
    </section> : <>

      <div className={styles.meetHeading}><div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p></div><details className={styles.rules}><summary>{standardsOnly ? "Standards and pending rules" : "Meet rules"}</summary><div>{meet.entryDeadline ? <p>Entries close {date(meet.entryDeadline)}, {new Date(meet.entryDeadline).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })} Pacific.</p> : <p>Meet entry deadline pending.</p>}{meet.rules.bonusLimit > 0 && <p>{bonusPolicy(meet)}</p>}
        <p>{entryLimits(meet)}</p><p>{meet.qualificationStart ? `Times from ${date(meet.qualificationStart)}` : "No qualifying start date stated"}{meet.qualificationEnd ? ` through ${date(meet.qualificationEnd)}.` : "."}</p>{meet.notes.map(note => <p key={note}>{note}</p>)}<p>{meet.source.url ? <a href={meet.source.url} target="_blank" rel="noreferrer">{standardsOnly ? "Published standards" : "Announcement"}</a> : meet.source.filename} · pages {meet.source.pages}</p></div></details></div>
      {meet.reportNotice ? <p className={styles.footnote}>{meet.reportNotice}</p> : null}
      {maximum && <p className={styles.footnote}>Close swimmers are still eligible for Juniors. The gap shows how much faster they need to swim to reach the dequalifying cut.</p>}
      <div className={styles.filters}><Input type="search" aria-label="Search athletes" placeholder="Find athlete" value={search} onChange={e => setSearch(e.target.value)} /><select className={`${styles.select} ${adminStyles.select}`} aria-label="Training group" value={group} onChange={e => setGroup(e.target.value)}><option value="">All groups</option>{[...new Set(rows.map(r => r.athlete.group))].sort().map(g => <option key={g}>{g}</option>)}</select><select className={`${styles.select} ${adminStyles.select}`} aria-label="Event" value={eventId} onChange={e => setEventId(e.target.value)}><option value="">All events</option>{meet.events.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select><label>Close within <select className={`${styles.select} ${adminStyles.select}`} aria-label="Close threshold" value={percent} onChange={e => setPercent(Number(e.target.value))}>{[1, 3, 5].map(n => <option key={n} value={n}>{n}%</option>)}</select></label></div>
      <div className={styles.copyActions} aria-label="Copy meet reports">
        <CopyReportButton key={meet.id} label="Copy full-team report" getText={() => formatTeamReport(meet, rows, copyOptions)} title="Copy every athlete’s complete breakdown, regardless of filters" />
      </div>
      <nav className={`${adminStyles.tabs} ${styles.views}`} aria-label="Qualification views">{views.map(([id, label]) => <div className={styles.viewTab} data-active={view === id} key={id}>
        <CopyReportButton iconOnly label={copyLabel(id)} getText={() => formatGroupReport(meet, rows, id, copyOptions)} title={`Copy ${label.toLowerCase()} for the full team, regardless of filters`} />
        <button className={adminStyles.tabButton} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}<span className={styles.count}>{base.filter(row => matches(row, id)).length}</span></button>
      </div>)}</nav>
      {view === "review" && <p className={styles.footnote}>Open an athlete to see each flagged race or missing detail and how to check it. Coach reads these records; a flag clears when the underlying record is corrected or its source verification is recorded.</p>}
      <div className={styles.list}><div className={styles.listHeading} aria-hidden="true"><span>Athlete</span><span>{columnLabel[view]}</span></div>{filtered.map(row => {
        const events = relevant(row).filter(e => matchesEvent(e, view));
        return <section className={styles.athlete} key={row.athlete.id}><div className={styles.athleteRow} data-expanded={expanded === row.athlete.id}>
          <CopyReportButton iconOnly label={`Copy athlete ${row.athlete.name}`} getText={() => formatAthleteReport(meet, row, copyOptions)} title={`Copy ${row.athlete.name}’s complete breakdown`} />
          <button type="button" className={styles.athleteButton} aria-expanded={expanded === row.athlete.id} onClick={() => setExpanded(expanded === row.athlete.id ? null : row.athlete.id)}><span className={styles.identity}><strong>{row.athlete.name}</strong><small>{row.athlete.group}{(maximum || standardsOnly) && <> · {standardsOnly ? "Provisional age" : "Meet age"} {meetAge(row.athlete)}</>}</small></span><span className={styles.eventChips}>{row.meetExclusion && view !== "review" ? <span className={styles.badge} data-status={row.meetExclusion.status === "excluded" ? "Ineligible" : "Verify"}>{row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Verify meet eligibility"}</span> : view === "review" ? relevantChecks(row).map(item => <span className={styles.badge} data-status="Verify" key={item.id}>{item.label}</span>) : events.map(e => {
          const definition = meet.events.find(event => event.id === e.eventId);
          return <span className={styles.badge} data-status={view === "bonuses" ? "Bonus" : eventState(e, percent, maximum, standardsOnly, meet.rules.bonusLimit > 0)} key={e.eventId}>{definition?.label}{view === "close" && closeGap(e, definition)}</span>;
        })}{events.length === 0 && view !== "review" && !row.meetExclusion && <span className={styles.muted}>{!row.athlete.athleteId ? "No linked results" : standardsOnly ? "No recorded standards met" : maximum ? "No eligible events shown" : "No qualifying times"}</span>}</span><span className={styles.openLabel}>{expanded === row.athlete.id ? "Close" : "Details"}</span></button></div>{expanded === row.athlete.id && <AthleteDetail row={row} rows={rows} meet={meet} percent={percent} copyOptions={copyOptions} review={view === "review"} />}</section>;
      })}{filtered.length === 0 && <p className={styles.empty}>No athletes match these filters.</p>}</div>
      <footer className={styles.footer}><span>{rows.length} roster athletes · Latest swim {data.report.latestSwimDate ? date(data.report.latestSwimDate) : "not available"}</span><span>Updated {new Date(data.refreshedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · Refreshes every minute</span></footer>
    </>}
  </main>;
}
