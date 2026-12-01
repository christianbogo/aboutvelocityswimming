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
import { formatAthleteReport, formatEventReport, formatGroupReport, type ReportTextOptions } from "@/lib/coach/report-text";

type View = "qualified" | "close" | "dequalified" | "bonuses" | "review" | "all";
function reportViews(maximum: boolean, bonus: boolean): [View, string][] {
  const views: [View, string][] = [["qualified", maximum ? "Eligible" : "Qualified"]];
  if (maximum) views.push(["dequalified", "Dequalified"]);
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
function isClose(event: EventAssessment, percent: number) { return event.gapPercent != null && event.gapPercent > 0 && event.gapPercent <= percent; }
function eventState(event: EventAssessment, percent: number, maximum: boolean) {
  if (event.status === "qualified") return "Qualified";
  if (event.status === "dequalified") return "Dequalified";
  if (isClose(event, percent)) return "Close";
  if (canEnter(event, maximum)) return "Eligible";
  if (event.status === "age-ineligible") return "Outside age group";
  if (event.status === "unknown") return "Verify";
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

function AthleteDetail({ row, meet, percent, copyOptions }: { row: AthleteAssessment; meet: MeetDefinition; percent: number; copyOptions: ReportTextOptions }) {
  const maximum = meet.rules.qualificationMode === "maximum";
  return <div className={styles.detail}>
    <div className={styles.detailHeading}><h3>{row.athlete.name}</h3><CopyReportButton label="Copy athlete" getText={() => formatAthleteReport(meet, row, copyOptions)} title="Copy this athlete’s complete qualifying, close, and bonus breakdown" /></div>
    {row.issues.length > 0 && <p className={styles.notice}>{row.issues.join(" ")}</p>}
    <div className={styles.scroll}><table className={styles.detailTable}>
      <thead><tr><th scope="col">Event</th><th scope="col">Status</th><th scope="col">{maximum ? "Compared time" : "Best"}</th><th scope="col">Cut</th><th scope="col">Gap</th><th scope="col">Evidence</th></tr></thead>
      <tbody>{meet.events.map(event => {
        const assessment = row.events.find(e => e.eventId === event.id);
        if (!assessment || assessment.status === "age-ineligible") return null;
        const swim = assessment.swim;
        const state = eventState(assessment, percent, maximum);
        const evidence = swim ?? assessment.entrySwim;
        const url = sourceLink(evidence?.sourceUrl ?? null);
        const bonus = assessment.bonusEligible && assessment.status !== "qualified";
        return <tr key={event.id}>
          <th scope="row">{event.label}<small>{date(event.day)}</small>{maximum && canEnter(assessment, true) && <small>{assessment.entrySwim ? `Entry best ${time(assessment.entrySwim.timeMs)} ${assessment.entrySwim.eventCode.split("_").at(-1)}` : "Estimate needed"}</small>}</th>
          <td><span className={styles.badge} data-status={state}>{state}</span>{bonus && <small>Bonus eligible</small>}</td>
          <td className={styles.numeric}>{time(swim?.timeMs)}<small>{swim?.eventCode.replaceAll("_", " ")}</small></td>
          <td className={styles.numeric}>{time(assessment.cut?.timeMs)}</td>
          <td className={styles.numeric}>{assessment.gapMs == null ? "—" : `${assessment.gapMs > 0 ? "+" : assessment.gapMs < 0 ? "−" : ""}${time(Math.abs(assessment.gapMs))}`}<small>{assessment.gapPercent == null ? "" : `${assessment.gapPercent > 0 ? "+" : ""}${assessment.gapPercent.toFixed(2)}%`}</small></td>
          <td>{evidence ? <details><summary>{date(evidence.date)}</summary><p>{evidence.meetName}</p><p>{evidence.officialAssumed ? "Official status assumed on import — verify source." : "Recorded as official; confirm entry proof."}</p>{url && <a href={url} target="_blank" rel="noreferrer">Result source</a>}<small>Result {evidence.id}</small></details> : "—"}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}

export default function CoachPage() {
  const { user, loading } = useAuth();
  const allowed = isCoach(user?.email, user?.emailVerified === true);
  const [payload, setPayload] = useState<{ owner: string; data: CoachResponse } | null>(null);
  const [meetId, setMeetId] = useState("");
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
  const owner = user?.uid;
  const refresh = useCallback(async () => {
    if (!allowed || !owner) return;
    const version = ++sequence.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    try {
      const response = await fetch(`/api/coach${meetId ? `?meet=${encodeURIComponent(meetId)}` : ""}`, { cache: "no-store", signal: controller.signal });
      if (response.status === 403 || response.status === 401) {
        if (sequence.current === version) setPayload(null);
        throw new Error("Coach access is required. Sign in again.");
      }
      if (!response.ok) throw new Error("Could not refresh the report. Try again.");
      const data = await response.json() as CoachResponse;
      if (sequence.current === version) { setPayload({ owner, data }); setError(""); }
    } catch (cause) {
      if (sequence.current === version && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the report.");
    } finally { if (sequence.current === version) setPending(false); }
  }, [allowed, owner, meetId]);
  const cancelPending = useCallback(() => { sequence.current++; abort.current?.abort(); }, []);
  useEffect(() => {
    const startup = window.setTimeout(() => void refresh(), 0);
    const foreground = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(foreground, 60_000);
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    return () => { cancelPending(); clearTimeout(startup); clearInterval(timer); window.removeEventListener("focus", foreground); document.removeEventListener("visibilitychange", foreground); };
  }, [refresh, cancelPending]);
  const data = allowed && payload && payload.owner === owner && (!meetId || (payload.data.selectedMeetId ?? payload.data.report?.meetId) === meetId) ? payload?.data : null;
  if (loading) return <main className={`${adminStyles.workspace} ${styles.page}`}><p role="status">Loading Coach…</p></main>;
  if (!allowed) return <main className={`${adminStyles.workspace} ${styles.page}`}><h1>Coach</h1><p>This account does not have Coach access.</p></main>;
  const selectedMeet = data?.meets.find(m => m.id === (data.selectedMeetId ?? data.report?.meetId));
  const meet = selectedMeet?.state === "scheduled" ? undefined : selectedMeet;
  const maximum = meet?.rules.qualificationMode === "maximum";
  const views = reportViews(maximum, Boolean(meet?.rules.bonusLimit));
  const availableMeets = allowed && payload?.owner === owner ? payload?.data.meets ?? [] : [];
  const rows = data?.report?.athletes ?? [];
  const copyOptions: ReportTextOptions = { closePercent: percent, refreshedAt: data?.refreshedAt ?? "", latestSwimDate: data?.report?.latestSwimDate ?? null };
  const relevant = (row: AthleteAssessment) => eventId ? row.events.filter(e => e.eventId === eventId) : row.events;
  const matchesEvent = (event: EventAssessment, tab: View) => {
    if (tab === "close") return isClose(event, percent);
    if (tab === "dequalified") return event.status === "dequalified";
    if (tab === "bonuses") return event.bonusEligible;
    return canEnter(event, maximum);
  };
  const matches = (row: AthleteAssessment, tab: View) => {
    if (tab === "all") return true;
    if (tab === "review") return row.issues.length > 0;
    return relevant(row).some(event => matchesEvent(event, tab));
  };
  function selectMeet(next: CoachMeet) {
    if (next.id === selectedMeet?.id) return;
    setMeetId(next.id);
    setView("qualified");
    setExpanded(null);
    setEventId("");
    setError("");
    if (next.state !== "scheduled") setPercent(next.rules.closePercent);
  }
  const columnLabel: Record<View, string> = {
    qualified: maximum ? "Eligible events" : "Qualified events",
    dequalified: "Dequalified events",
    close: maximum ? "Close to dequalifying" : "Close to qualifying",
    bonuses: "Bonus options",
    review: "Verification",
    all: "Events",
  };
  const base = rows.filter(row => row.athlete.name.toLowerCase().includes(search.toLowerCase()) && (!group || row.athlete.group === group));
  const filtered = base.filter(row => matches(row, view));
  return <main className={`${adminStyles.workspace} ${styles.page}`}>
    <h1 className="sr-only">Coach</h1>
    <header className={styles.header}>
      <nav className={`${adminStyles.tabs} ${styles.meets}`} aria-label="Meets">{availableMeets.map(m => <button className={adminStyles.tabButton} key={m.id} type="button" aria-current={m.id === (meetId || selectedMeet?.id) ? "page" : undefined} onClick={() => selectMeet(m)}>{m.shortName}</button>)}</nav>
      <Button type="button" variant="outline" onClick={() => void refresh()} disabled={pending}>{pending ? "Refreshing…" : "Refresh"}</Button>
    </header>
    {error && <p role="alert" className={styles.warning}>{error}{data ? " Showing the last successful report." : ""}</p>}
    {selectedMeet?.state === "scheduled" ? <section className={styles.meetHeading}>
      <div><h2>{selectedMeet.name}</h2><p>{date(selectedMeet.startDate)} – {date(selectedMeet.endDate)} · {selectedMeet.location}</p>
        {selectedMeet.notes.map(note => <p key={note}>{note}</p>)}
        {selectedMeet.source.url && <p><a href={selectedMeet.source.url} target="_blank" rel="noreferrer">IES meet calendar</a></p>}
      </div>
    </section> : !data?.report || !meet ? <p role="status">{error ? "Report unavailable." : "Loading meet report…"}</p> : <>

      <div className={styles.meetHeading}><div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p></div><details className={styles.rules}><summary>Meet rules</summary><div><p>Entries close {date(meet.entryDeadline)}, {new Date(meet.entryDeadline).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })} Pacific.</p>{meet.rules.bonusLimit > 0 && <p>{meet.rules.bonusLimit} bonuses with {meet.rules.bonusRequiresQualified} qualifying event.</p>}
        <p>{meet.rules.dailyIndividualLimits ? [...new Set(meet.events.map(event => event.day))].sort().map(day => `${date(day)} · ${meet.rules.dailyIndividualLimits?.[day] ?? meet.rules.dailyIndividualLimit} swims`).join(" / ") : `${meet.rules.dailyIndividualLimit} individual swims per day`}{meet.rules.meetIndividualLimit && <> · {meet.rules.meetIndividualLimit} total</>}</p><p>{meet.qualificationStart ? `Times from ${date(meet.qualificationStart)}` : "No qualifying start date stated"}{meet.qualificationEnd ? ` through ${date(meet.qualificationEnd)}.` : "."}</p>{meet.notes.map(note => <p key={note}>{note}</p>)}<p>{meet.source.url ? <a href={meet.source.url} target="_blank" rel="noreferrer">Announcement</a> : meet.source.filename} · pages {meet.source.pages}</p></div></details></div>
      {maximum && <p className={styles.footnote}>Close swimmers are still eligible for Juniors. The gap shows how much faster they need to swim to reach the dequalifying cut.</p>}
      <div className={styles.filters}><Input type="search" aria-label="Search athletes" placeholder="Find athlete" value={search} onChange={e => setSearch(e.target.value)} /><select className={`${styles.select} ${adminStyles.select}`} aria-label="Training group" value={group} onChange={e => setGroup(e.target.value)}><option value="">All groups</option>{[...new Set(rows.map(r => r.athlete.group))].sort().map(g => <option key={g}>{g}</option>)}</select><select className={`${styles.select} ${adminStyles.select}`} aria-label="Event" value={eventId} onChange={e => setEventId(e.target.value)}><option value="">All events</option>{meet.events.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select><label>Close within <select className={`${styles.select} ${adminStyles.select}`} aria-label="Close threshold" value={percent} onChange={e => setPercent(Number(e.target.value))}>{[1, 3, 5].map(n => <option key={n} value={n}>{n}%</option>)}</select></label></div>
      <div className={styles.copyActions} aria-label="Copy meet reports">
        <span className={styles.copyLabel}>Copy full-team report</span>
        <CopyReportButton key={`${meet.id}-qualified`} label={maximum ? "Copy all eligible" : "Copy all qualified"} getText={() => formatGroupReport(meet, rows, "qualified", copyOptions)} title="Includes the full team, regardless of the search and group filters" />
        <CopyReportButton key={`${meet.id}-close`} label="Copy all close" getText={() => formatGroupReport(meet, rows, "close", copyOptions)} title={`Includes the full team within ${percent}% of the cut`} />
        {meet.rules.bonusLimit > 0 && <CopyReportButton key={`${meet.id}-bonuses`} label="Copy all bonuses" getText={() => formatGroupReport(meet, rows, "bonuses", copyOptions)} title="Includes every available bonus option for the full team" />}
        <CopyReportButton key={`${meet.id}-${eventId}`} label="Copy event" disabled={!eventId} getText={() => formatEventReport(meet, rows, eventId, copyOptions)} title={eventId ? "Copy the selected event for the full team" : "Choose an event above to copy its report"} />
      </div>
      <nav className={`${adminStyles.tabs} ${styles.views}`} aria-label="Qualification views">{views.map(([id, label]) => <button className={adminStyles.tabButton} key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}<span>{base.filter(row => matches(row, id)).length}</span></button>)}</nav>
      <div className={styles.list}><div className={styles.listHeading} aria-hidden="true"><span>Athlete</span><span>{columnLabel[view]}</span></div>{filtered.map(row => {
        const events = relevant(row).filter(e => matchesEvent(e, view));
        return <section className={styles.athlete} key={row.athlete.id}><button type="button" className={styles.athleteButton} aria-expanded={expanded === row.athlete.id} onClick={() => setExpanded(expanded === row.athlete.id ? null : row.athlete.id)}><span className={styles.identity}><strong>{row.athlete.name}</strong><small>{row.athlete.group}{maximum && <> · Meet age {meetAge(row.athlete)}</>}</small></span><span className={styles.eventChips}>{events.map(e => {
          const definition = meet.events.find(event => event.id === e.eventId);
          return <span className={styles.badge} data-status={view === "bonuses" ? "Bonus" : eventState(e, percent, maximum)} key={e.eventId}>{definition?.label}{view === "close" && closeGap(e, definition)}</span>;
        })}{view === "review" && <span className={styles.reviewCount}>{row.issues.length} to verify</span>}{events.length === 0 && view !== "review" && <span className={styles.muted}>{!row.athlete.athleteId ? "No linked results" : maximum ? "No eligible events shown" : "No qualifying times"}</span>}</span><span className={styles.openLabel}>{expanded === row.athlete.id ? "Close" : "Details"}</span></button>{expanded === row.athlete.id && <AthleteDetail row={row} meet={meet} percent={percent} copyOptions={copyOptions} />}</section>;
      })}{filtered.length === 0 && <p className={styles.empty}>No athletes match these filters.</p>}</div>
      <footer className={styles.footer}><span>{rows.length} roster athletes · Latest swim {data.report.latestSwimDate ? date(data.report.latestSwimDate) : "not available"}</span><span>Updated {new Date(data.refreshedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · Refreshes every minute</span></footer>
    </>}
  </main>;
}
