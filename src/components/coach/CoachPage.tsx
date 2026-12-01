"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth/context";
import { isCoach } from "@/lib/tools-access";
import type { AthleteAssessment, CoachResponse, EventAssessment, MeetDefinition } from "@/lib/coach/types";
import styles from "./CoachPage.module.css";
import adminStyles from "@/features/workshare/components/admin/Accounts.module.css";
import { Input } from "@/components/shared/Input";
import { Button } from "@/components/shared/Button";

type View = "qualified" | "close" | "bonuses" | "review" | "all";
const views: [View, string][] = [["qualified", "Qualified"], ["close", "Close"], ["bonuses", "Bonuses"], ["review", "Verify"], ["all", "All athletes"]];
export function time(ms: number | null | undefined) {
  if (ms == null) return "—";
  const hundredths = Math.round(ms / 10);
  const seconds = Math.floor(hundredths / 100);
  return `${seconds >= 60 ? `${Math.floor(seconds / 60)}:` : ""}${String(seconds % 60).padStart(seconds >= 60 ? 2 : 1, "0")}.${String(hundredths % 100).padStart(2, "0")}`;
}
function date(value: string) { return new Date(value.length === 10 ? `${value}T12:00:00Z` : value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }); }
function isClose(event: EventAssessment, percent: number) { return event.gapPercent != null && event.gapPercent > 0 && event.gapPercent <= percent; }
function eventState(event: EventAssessment, percent: number) {
  if (event.status === "qualified") return "Qualified";
  if (isClose(event, percent)) return "Close";
  if (event.status === "unknown") return "Verify";
  if (event.status === "no-time") return "No time";
  return "Outside cut";
}
function sourceLink(url: string | null) { if (!url) return null; try { return ["https:", "http:"].includes(new URL(url).protocol) ? url : null; } catch { return null; } }

function AthleteDetail({ row, meet, percent }: { row: AthleteAssessment; meet: MeetDefinition; percent: number }) {
  const [selected, setSelected] = useState<string[]>([]);
  const chosen = row.events.filter(e => selected.includes(e.eventId));
  const bonusUsed = chosen.filter(e => e.status !== "qualified").length;
  const qualifiedUsed = chosen.filter(e => e.status === "qualified").length;
  const counts = new Map<string, number>();
  for (const event of meet.events.filter(e => selected.includes(e.id))) counts.set(event.day, (counts.get(event.day) ?? 0) + 1);
  const warnings = [
    ...(bonusUsed > row.bonusLimit ? [`${bonusUsed} bonuses selected; limit ${row.bonusLimit}.`] : []),
    ...(bonusUsed > 0 && qualifiedUsed < meet.rules.bonusRequiresQualified ? [`Select ${meet.rules.bonusRequiresQualified} qualifying event${meet.rules.bonusRequiresQualified === 1 ? "" : "s"} to use bonuses.`] : []),
    ...[...counts].filter(([, n]) => n > meet.rules.dailyIndividualLimit).map(([day, n]) => `${date(day)}: ${n} selected; limit ${meet.rules.dailyIndividualLimit}.`),
    ...(chosen.some(e => e.status !== "qualified" && !e.bonusEligible) ? ["A selected event is no longer eligible. Review the updated times."] : []),
  ];
  return <div className={styles.detail}>
    <div className={styles.detailHeading}><h3>{row.athlete.name}</h3><span>Entry sketch · {selected.length} swims · {bonusUsed}/{row.bonusLimit} bonuses</span><Button type="button" variant="outline" size="sm" onClick={() => setSelected([])} disabled={!selected.length}>Clear</Button></div>
    {row.issues.length > 0 && <p className={styles.notice}>{row.issues.join(" ")}</p>}
    {warnings.length > 0 && <p role="alert" className={styles.warning}>{warnings.join(" ")}</p>}
    <div className={styles.scroll}><table className={styles.detailTable}>
      <thead><tr><th scope="col">Plan</th><th scope="col">Event</th><th scope="col">Status</th><th scope="col">Best</th><th scope="col">Cut</th><th scope="col">Gap</th><th scope="col">Evidence</th></tr></thead>
      <tbody>{meet.events.map(event => {
        const assessment = row.events.find(e => e.eventId === event.id);
        if (!assessment) return null;
        const swim = assessment.swim;
        const state = eventState(assessment, percent);
        const url = sourceLink(swim?.sourceUrl ?? null);
        const bonus = assessment.bonusEligible && assessment.status !== "qualified";
        return <tr key={event.id}>
          <td><input type="checkbox" aria-label={`Plan ${event.label} for ${row.athlete.name}`} checked={selected.includes(event.id)} disabled={!selected.includes(event.id) && assessment.status !== "qualified" && !bonus} onChange={e => setSelected(current => e.target.checked ? [...current, event.id] : current.filter(id => id !== event.id))} /></td>
          <th scope="row">{event.label}<small>{date(event.day)}</small></th>
          <td><span className={styles.badge} data-status={state}>{state}</span>{bonus && <small>Bonus eligible</small>}</td>
          <td className={styles.numeric}>{time(swim?.timeMs)}<small>{swim?.eventCode.replaceAll("_", " ")}</small></td>
          <td className={styles.numeric}>{time(assessment.cut?.timeMs)}</td>
          <td className={styles.numeric}>{assessment.gapMs == null ? "—" : `${assessment.gapMs > 0 ? "+" : assessment.gapMs < 0 ? "−" : ""}${time(Math.abs(assessment.gapMs))}`}<small>{assessment.gapPercent == null ? "" : `${assessment.gapPercent > 0 ? "+" : ""}${assessment.gapPercent.toFixed(2)}%`}</small></td>
          <td>{swim ? <details><summary>{date(swim.date)}</summary><p>{swim.meetName}</p><p>{swim.officialAssumed ? "Official status assumed on import — verify source." : "Recorded as official; confirm entry proof."}</p>{url && <a href={url} target="_blank" rel="noreferrer">Result source</a>}<small>Result {swim.id}</small></details> : "No eligible result"}</td>
        </tr>;
      })}</tbody>
    </table></div>
    <p className={styles.footnote}>Planning only; nothing is submitted or saved. Qualified times and bonus options refresh with results.</p>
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
  const data = allowed && payload && payload.owner === owner && (!meetId || payload.data.report.meetId === meetId) ? payload?.data : null;
  if (loading) return <main className={`${adminStyles.workspace} ${styles.page}`}><p role="status">Loading Coach…</p></main>;
  if (!allowed) return <main className={`${adminStyles.workspace} ${styles.page}`}><h1>Coach</h1><p>This account does not have Coach access.</p></main>;
  const meet = data?.meets.find(m => m.id === data.report.meetId);
  const availableMeets = allowed && payload?.owner === owner ? payload?.data.meets ?? [] : [];
  const rows = data?.report.athletes ?? [];
  const relevant = (row: AthleteAssessment) => eventId ? row.events.filter(e => e.eventId === eventId) : row.events;
  const matches = (row: AthleteAssessment, tab: View) => {
    const events = relevant(row);
    return tab === "all" || (tab === "qualified" && events.some(e => e.status === "qualified")) || (tab === "close" && events.some(e => isClose(e, percent))) || (tab === "bonuses" && events.some(e => e.bonusEligible && e.status !== "qualified")) || (tab === "review" && row.issues.length > 0);
  };
  const base = rows.filter(row => row.athlete.name.toLowerCase().includes(search.toLowerCase()) && (!group || row.athlete.group === group));
  const filtered = base.filter(row => matches(row, view));
  return <main className={`${adminStyles.workspace} ${styles.page}`}>
    <h1 className="sr-only">Coach</h1>
    <header className={styles.header}>
      <nav className={`${adminStyles.tabs} ${styles.meets}`} aria-label="Meets">{availableMeets.map(m => <button className={adminStyles.tabButton} key={m.id} type="button" aria-current={m.id === (meetId || data?.report.meetId) ? "page" : undefined} onClick={() => { setMeetId(m.id); setExpanded(null); setEventId(""); }}>{m.shortName}</button>)}</nav>
      <Button type="button" variant="outline" onClick={() => void refresh()} disabled={pending}>{pending ? "Refreshing…" : "Refresh"}</Button>
    </header>
    {error && <p role="alert" className={styles.warning}>{error}{data ? " Showing the last successful report." : ""}</p>}
    {!data || !meet ? <p role="status">{error ? "Report unavailable." : "Loading meet report…"}</p> : <>

      <div className={styles.meetHeading}><div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p></div><details className={styles.rules}><summary>Meet rules</summary><div><p>Entries close {date(meet.entryDeadline)}, {new Date(meet.entryDeadline).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })} Pacific.</p><p>{meet.rules.bonusLimit} bonuses with {meet.rules.bonusRequiresQualified} qualifying event · {meet.rules.dailyIndividualLimit} individual swims per day.</p><p>{meet.qualificationStart ? `Times from ${date(meet.qualificationStart)}` : "No qualifying start date stated"}{meet.qualificationEnd ? ` through ${date(meet.qualificationEnd)}.` : "."}</p>{meet.notes.map(note => <p key={note}>{note}</p>)}<p>{meet.source.url ? <a href={meet.source.url} target="_blank" rel="noreferrer">Announcement</a> : meet.source.filename} · pages {meet.source.pages}</p></div></details></div>
      <div className={styles.filters}><Input type="search" aria-label="Search athletes" placeholder="Find athlete" value={search} onChange={e => setSearch(e.target.value)} /><select className={`${styles.select} ${adminStyles.select}`} aria-label="Training group" value={group} onChange={e => setGroup(e.target.value)}><option value="">All groups</option>{[...new Set(rows.map(r => r.athlete.group))].sort().map(g => <option key={g}>{g}</option>)}</select><select className={`${styles.select} ${adminStyles.select}`} aria-label="Event" value={eventId} onChange={e => setEventId(e.target.value)}><option value="">All events</option>{meet.events.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select><label>Close within <select className={`${styles.select} ${adminStyles.select}`} aria-label="Close threshold" value={percent} onChange={e => setPercent(Number(e.target.value))}>{[1, 3, 5].map(n => <option key={n} value={n}>{n}%</option>)}</select></label></div>
      <nav className={`${adminStyles.tabs} ${styles.views}`} aria-label="Qualification views">{views.map(([id, label]) => <button className={adminStyles.tabButton} key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}<span>{base.filter(row => matches(row, id)).length}</span></button>)}</nav>
      <div className={styles.list}><div className={styles.listHeading} aria-hidden="true"><span>Athlete</span><span>{view === "qualified" ? "Qualified events" : view === "close" ? "Close to qualifying" : view === "bonuses" ? "Bonus options" : view === "review" ? "Verification" : "Events"}</span></div>{filtered.map(row => {
        const events = relevant(row).filter(e => view === "qualified" ? e.status === "qualified" : view === "close" ? isClose(e, percent) : view === "bonuses" ? e.bonusEligible && e.status !== "qualified" : e.status === "qualified");
        return <section className={styles.athlete} key={row.athlete.id}><button type="button" className={styles.athleteButton} aria-expanded={expanded === row.athlete.id} onClick={() => setExpanded(expanded === row.athlete.id ? null : row.athlete.id)}><span className={styles.identity}><strong>{row.athlete.name}</strong><small>{row.athlete.group}</small></span><span className={styles.eventChips}>{events.map(e => <span className={styles.badge} data-status={view === "bonuses" ? "Bonus" : eventState(e, percent)} key={e.eventId}>{meet.events.find(m => m.id === e.eventId)?.label}{view === "close" && e.gapMs != null ? ` +${time(e.gapMs)}` : ""}</span>)}{view === "review" && <span className={styles.reviewCount}>{row.issues.length} to verify</span>}{events.length === 0 && view !== "review" && <span className={styles.muted}>{row.athlete.athleteId ? "No qualifying times" : "No linked results"}</span>}</span><span className={styles.openLabel}>{expanded === row.athlete.id ? "Close" : "Details"}</span></button>{expanded === row.athlete.id && <AthleteDetail row={row} meet={meet} percent={percent} />}</section>;
      })}{filtered.length === 0 && <p className={styles.empty}>No athletes match these filters.</p>}</div>
      <footer className={styles.footer}><span>{rows.length} roster athletes · Latest swim {data.report.latestSwimDate ? date(data.report.latestSwimDate) : "not available"}</span><span>Updated {new Date(data.refreshedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · Refreshes every minute</span></footer>
    </>}
  </main>;
}
