"use client";

import { Suspense, useEffect } from "react";
import { useAuth } from "@/features/auth/context";
import { isCoach } from "@/lib/tools-access";
import type { AthleteAssessment, CoachMeet, EventAssessment } from "@/lib/coach/types";
import styles from "./CoachPage.module.css";
import adminStyles from "@/features/workshare/components/admin/Accounts.module.css";
import { Input } from "@/components/shared/Input";
import { Button } from "@/components/shared/Button";
import CopyReportButton from "./CopyReportButton";
import { bonusPolicy, entryLimits, formatAthleteReport, formatGroupReport, formatTeamReport, type ReportTextOptions } from "@/lib/coach/report-text";
import { useSearchParams } from "next/navigation";
import { isAlreadyIn } from "@/lib/coach/calculate";
import { defaultCoachMeetKey } from "@/lib/coach/timeline";
import { readCoachSelection, writeCoachSelection, type CoachSelection, type CoachView as View } from "@/lib/coach/url-state";
import { useTeamData } from "@/components/collection/use-team-data";
import MeetTimeline from "./MeetTimeline";
import PastMeetBreakdown from "./PastMeetBreakdown";
import AthleteDetail from "./AthleteDetail";
import { useCoachReport } from "./use-coach-report";
import { canEnter, date, eventState, closeGap, meetAge } from "./presentation";

function reportViews(maximum: boolean, bonus: boolean, standardsOnly: boolean, hasExclusion: boolean): [View, string][] {
  const views: [View, string][] = [["qualified", standardsOnly ? "Meets standard" : maximum ? "Eligible" : "Qualified"]];
  if (maximum) views.push(["dequalified", "Dequalified"]);
  if (hasExclusion) views.push(["excluded", "Ineligible"]);
  views.push(["close", "Close"]);
  if (bonus) views.push(["bonuses", "Bonuses"]);
  return [...views, ["all", "All athletes"]];
}
export default function CoachPage({ meets }: { meets: CoachMeet[] }) {
  const { user, loading } = useAuth();
  const allowed = isCoach(user?.email, user?.emailVerified === true);
  if (loading) return <main className={`${adminStyles.workspace} ${styles.page}`}><p role="status">Loading Coach…</p></main>;
  if (!allowed || !user) return <main className={`${adminStyles.workspace} ${styles.page}`}><h1>Coach</h1><p>This account does not have Coach access.</p></main>;
  return <Suspense fallback={<p role="status">Loading Coach…</p>}><CoachWorkspace key={user.uid} meets={meets} /></Suspense>;
}

function CoachWorkspace({ meets }: { meets: CoachMeet[] }) {
  const team = useTeamData();
  const params = useSearchParams();
  const defaultKey = defaultCoachMeetKey(meets, team.data?.meets ?? []);
  const selection = readCoachSelection(new URLSearchParams(params.toString()), defaultKey);
  const meetId = selection.meet.startsWith("report:") ? selection.meet.slice(7) : "";
  const pastId = selection.meet.startsWith("past:") ? selection.meet.slice(5) : "";
  const selectedMeet = meets.find(m => m.id === meetId);
  const meet = selectedMeet?.state === "scheduled" ? undefined : selectedMeet;
  useEffect(() => {
    if (team.loading || (!params.has("close") && (params.has("meet") || !defaultKey))) return;
    const query = writeCoachSelection(new URLSearchParams(params.toString()), selection);
    window.history.replaceState(null, "", `${window.location.pathname}?${query}${window.location.hash}`);
  }, [params, defaultKey, team.loading, selection]);
  const { search, group, alreadyIn, athlete: expanded } = selection;
  const eventId = meet?.events.some(event => event.id === selection.event) ? selection.event : "";
  function updateSelection(change: Partial<CoachSelection>) {
    const currentParams = new URLSearchParams(window.location.search);
    const current = readCoachSelection(currentParams, defaultKey);
    const next = writeCoachSelection(currentParams, { ...current, ...change });
    const url = `${window.location.pathname}?${next}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.pushState(null, "", url);
  }
  const { data, reports, error, pending, retry } = useCoachReport(meetId, Boolean(meet && selection.generated));
  const maximum = meet?.rules.qualificationMode === "maximum";
  const standardsOnly = meet?.state === "standards-published";
  const views = reportViews(maximum, Boolean(meet?.rules.bonusLimit), standardsOnly, Boolean(meet?.exclusion));
  const view = views.some(([id]) => id === selection.view) ? selection.view : "qualified";
  const rows = data?.report?.athletes ?? [];
  const copyOptions: ReportTextOptions = { includeAlreadyIn: alreadyIn, refreshedAt: data?.refreshedAt ?? "", latestSwimDate: data?.report?.latestSwimDate ?? null };
  const relevant = (row: AthleteAssessment) => eventId ? row.events.filter(e => e.eventId === eventId) : row.events;
  const matchesEvent = (event: EventAssessment, tab: View) => {
    if (tab === "excluded") return event.status === "meet-ineligible";
    if (tab === "close") return event.status === "close";
    if (tab === "dequalified") return event.status === "dequalified";
    if (tab === "bonuses") return event.bonusEligible;
    return canEnter(event, maximum);
  };
  const matches = (row: AthleteAssessment, tab: View) => {
    if (tab === "all") return true;
    if (tab === "close" && !maximum && !alreadyIn && isAlreadyIn(row)) return false;
    if (tab === "excluded") return row.meetExclusion?.status === "excluded";
    if (row.meetExclusion) return false;
    return relevant(row).some(event => matchesEvent(event, tab));
  };
  function selectMeet(key: string) {
    if (key === selection.meet) return;
    const next = key.startsWith("report:") ? meets.find(item => item.id === key.slice(7)) : undefined;
    updateSelection({ meet: key, view: "qualified", athlete: null, event: "", search: "", group: "", alreadyIn: false,
      breakdownView: "athletes", athleteSort: "name", expandedEvent: null,
      generated: Boolean(next && reports[next.id]?.report) });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function generateReport() {
    if (selection.generated) retry();
    else updateSelection({ generated: true });
  }
  const columnLabel: Record<View, string> = {
    qualified: standardsOnly ? "Meets standard" : maximum ? "Eligible events" : "Qualified events",
    dequalified: "Dequalified events",
    excluded: "Meet eligibility",
    close: standardsOnly ? "Close to standard" : maximum ? "Close to dequalifying" : "Close to qualifying",
    bonuses: "Bonus options",
    all: "Events",
  };
  const base = rows.filter(row => row.athlete.name.toLowerCase().includes(search.toLowerCase()) && (!group || row.athlete.group === group));
  const chipCount = (row: AthleteAssessment) => view === "excluded" ? row.meetExclusion?.matches.length ?? 0 : relevant(row).filter(event => matchesEvent(event, view)).length;
  const filtered = base.filter(row => matches(row, view)).sort((a, b) => chipCount(b) - chipCount(a) || a.athlete.name.localeCompare(b.athlete.name));
  const copyLabel = (id: View) => id === "excluded" ? "Copy all ineligible" : id === "qualified" && standardsOnly ? "Copy all meets standard" : id === "all" ? "Copy all athletes" : id === "qualified" && maximum ? "Copy all eligible" : `Copy all ${id}`;
  return <main className={`${adminStyles.workspace} ${styles.page}`}>
    <h1 className="sr-only">Coach</h1>
    <header className={styles.header}>
      <MeetTimeline meets={meets} pastMeets={team.data?.meets ?? []} selectedKey={selection.meet} onSelect={selectMeet} loading={team.loading} error={team.error} onRetry={team.retry} />
    </header>
    {error && <p role="alert" className={styles.warning}>{error}{data ? " Showing the last successful report." : ""}</p>}
    {pastId ? <>
      {team.data ? team.data.meets.some(item => item.id === pastId) ? <PastMeetBreakdown
        initial={team.data} meetId={pastId} expanded={expanded} onExpandedChange={(athlete, name) => updateSelection({ athlete, ...(athlete ? { expandedEvent: null } : {}), ...(name === undefined ? {} : { search: name }) })}
        search={search} onSearchChange={search => updateSelection({ search })}
        expandedEvent={selection.expandedEvent} onExpandedEventChange={expandedEvent => updateSelection({ expandedEvent, ...(expandedEvent ? { athlete: null } : {}) })}
      /> : <p role="status">This meet breakdown is unavailable. Choose another meet.</p> : !team.error && <p role="status">Loading meet history…</p>}
    </> : selectedMeet?.state === "scheduled" ? <section className={styles.meetHeading}>
      <div><h2>{selectedMeet.name}</h2><p>{date(selectedMeet.startDate)} – {date(selectedMeet.endDate)} · {selectedMeet.location}</p>
        {selectedMeet.notes.map(note => <p key={note}>{note}</p>)}
        {selectedMeet.source.url && <p><a href={selectedMeet.source.url} target="_blank" rel="noreferrer">IES meet calendar</a></p>}
      </div>
    </section> : !meet ? <p role="status">Choose a meet to view its report.</p> : !data?.report ? <section className={styles.meetHeading}>
      <div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p>{meet.reportNotice ? <p className={styles.footnote}>{meet.reportNotice}</p> : null}</div>
      <Button type="button" onClick={generateReport} disabled={pending}>{pending ? "Generating…" : "Generate Report"}</Button>
    </section> : <>

      <div className={styles.meetHeading}><div><h2>{meet.name}</h2><p>{date(meet.startDate)} – {date(meet.endDate)} · {meet.location}</p></div>
        <div className={styles.meetActions}>
          <CopyReportButton key={meet.id} className={styles.reportAction} label="Copy full-team report" getText={() => formatTeamReport(meet, rows, copyOptions)} title="Copy every athlete’s complete breakdown, regardless of filters" />
          <details className={styles.rules}><summary className={styles.reportAction}>{standardsOnly ? "Standards and pending rules" : "Meet rules"}</summary><div>{meet.entryDeadline ? <p>Entries close {date(meet.entryDeadline)}, {new Date(meet.entryDeadline).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })} Pacific.</p> : <p>Meet entry deadline pending.</p>}{meet.rules.bonusLimit > 0 && <p>{bonusPolicy(meet)}</p>}
            <p>{entryLimits(meet)}</p><p>{meet.qualificationStart ? `Times from ${date(meet.qualificationStart)}` : "No qualifying start date stated"}{meet.qualificationEnd ? ` through ${date(meet.qualificationEnd)}.` : "."}</p>{meet.notes.map(note => <p key={note}>{note}</p>)}<p>{meet.source.url ? <a href={meet.source.url} target="_blank" rel="noreferrer">{standardsOnly ? "Published standards" : "Announcement"}</a> : meet.source.filename} · pages {meet.source.pages}</p></div></details>
        </div>
      </div>
      {meet.reportNotice ? <p className={styles.footnote}>{meet.reportNotice}</p> : null}
      {maximum && <p className={styles.footnote}>Close swimmers are still eligible for Juniors. The gap shows how much faster they need to swim to reach the dequalifying cut.</p>}
      <div className={styles.filters}>
        <Input type="search" aria-label="Search athletes" placeholder="Find athlete" value={search} onChange={e => updateSelection({ search: e.target.value })} />
        <select className={`${styles.select} ${adminStyles.select}`} aria-label="Training group" value={group} onChange={e => updateSelection({ group: e.target.value })}>
          <option value="">All groups</option>
          {[...new Set(rows.map(r => r.athlete.group))].sort().map(g => <option key={g}>{g}</option>)}
        </select>
        <select className={`${styles.select} ${adminStyles.select}`} aria-label="Event" value={eventId} onChange={e => updateSelection({ event: e.target.value })}>
          <option value="">All events</option>
          {meet.events.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
        </select>
      </div>
      <nav className={`${adminStyles.tabs} ${styles.views}`} aria-label="Qualification views">{views.map(([id, label]) => <div className={styles.viewTab} data-active={view === id} key={id}>
        <CopyReportButton iconOnly label={copyLabel(id)} getText={() => formatGroupReport(meet, rows, id, copyOptions)} title={`Copy ${label.toLowerCase()} for the full team, regardless of filters`} />
        <button className={adminStyles.tabButton} type="button" aria-pressed={view === id} onClick={() => updateSelection({ view: id, athlete: null })}>{label}<span className={styles.count}>{base.filter(row => matches(row, id)).length}</span></button>
      </div>)}</nav>
      {view === "close" && !maximum && <label className={styles.alreadyIn}><input type="checkbox" checked={alreadyIn} onChange={e => updateSelection({ alreadyIn: e.target.checked })} /><span>Already in <small>Include athletes who already have a qualifying event</small></span></label>}
      <div className={styles.list}>
        <div className={styles.listHeading} aria-hidden="true">
          <span>Athlete</span>
          <span>{columnLabel[view]}{view === "qualified" && !maximum && " · Close"}</span>
        </div>
        {filtered.map(row => {
          const events = relevant(row).filter(e => matchesEvent(e, view));
          // Additional chips give context without changing who qualifies or the sort order.
          // Maximum-time meets already include close swims in the eligible events.
          if (view === "qualified" && !maximum) events.push(...relevant(row).filter(e => e.status === "close"));
          const familyEmails = row.athlete.familyEmails ?? [];
          const isExpanded = expanded === row.athlete.id;
          return <section className={styles.athlete} key={row.athlete.id}><div className={styles.athleteRow} data-expanded={isExpanded}>
            <CopyReportButton iconOnly label={`Copy athlete ${row.athlete.name}`} getText={() => formatAthleteReport(meet, row)} title={`Copy ${row.athlete.name}’s complete breakdown`} />
            <button type="button" className={styles.athleteButton} aria-expanded={isExpanded} onClick={() => updateSelection({ athlete: isExpanded ? null : row.athlete.id })}>
              <span className={styles.identity}>
                <strong>{row.athlete.name}</strong>
                <small>{row.athlete.group}{(maximum || standardsOnly) && <> · {standardsOnly ? "Provisional age" : "Meet age"} {meetAge(row.athlete)}</>}</small>
              </span>
              <span className={styles.eventChips}>
                {row.meetExclusion ? <span className={styles.badge} data-status={row.meetExclusion.status === "excluded" ? "Ineligible" : "Missing details"}>{row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Meet eligibility unavailable"}</span> : events.map(e => {
                  const definition = meet.events.find(event => event.id === e.eventId);
                  const status = view === "bonuses" ? "Bonus" : eventState(e, maximum, standardsOnly, meet.rules.bonusLimit > 0);
                  return <span className={styles.badge} data-status={status} key={e.eventId}>
                    {status === "Close" && <span className="sr-only">Close </span>}
                    {definition?.label}{status === "Close" && closeGap(e, definition)}
                  </span>;
                })}
                {events.length === 0 && !row.meetExclusion && <span className={styles.muted}>{!row.athlete.athleteId ? "No linked results" : standardsOnly ? "No recorded standards met" : maximum ? "No eligible events shown" : "No qualifying times"}</span>}
              </span>
              <span className={styles.openLabel}>{isExpanded ? "Close" : "Details"}</span>
            </button>
            <div className={styles.parentCopy}>
              <CopyReportButton label={`Copy parent emails for ${row.athlete.name}`} buttonText="Emails" textLabel="Parent email addresses" getText={() => familyEmails.join(", ")} disabled={!familyEmails.length} title={familyEmails.length ? `Copy all ${familyEmails.length} family email address${familyEmails.length === 1 ? "" : "es"} for Gmail` : "No family email addresses on file"} />
              {!familyEmails.length && <small>No emails on file</small>}
            </div>
          </div>{isExpanded && <AthleteDetail key={meet.id} row={row} meet={meet} copyOptions={copyOptions} />}</section>;
        })}
        {filtered.length === 0 && <p className={styles.empty}>No athletes match these filters.</p>}
      </div>
      <footer className={styles.footer}><span>{rows.length} roster athletes · Latest swim {data.report.latestSwimDate ? date(data.report.latestSwimDate) : "not available"}</span><span>Updated {new Date(data.refreshedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span></footer>
    </>}
  </main>;
}
