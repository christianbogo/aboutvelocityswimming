"use client";

import { Fragment, useId, useRef } from "react";
import { CalendarDays, ChevronDown, X } from "lucide-react";
import type { TeamMeet } from "@/components/collection/team-data";
import type { CoachMeet } from "@/lib/coach/types";
import { buildMeetTimeline, coachToday } from "@/lib/coach/timeline";
import styles from "./MeetTimeline.module.css";

const stateLabel = {
  results: "Meet breakdown",
  ready: "Qualification report",
  standards: "Standards report",
  scheduled: "Schedule · report pending",
};

function formatDate(value: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "America/Los_Angeles" });
}

function dateRange(start: string, end: string) {
  const first = formatDate(start, { month: "short", day: "numeric" });
  return start === end ? first : `${first} – ${formatDate(end, { month: "short", day: "numeric" })}`;
}

export default function MeetTimeline({ meets, pastMeets, selectedKey, onSelect, loading = false, error, onRetry }: {
  meets: CoachMeet[];
  pastMeets: TeamMeet[];
  selectedKey: string;
  onSelect: (key: string) => void;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const todayMarker = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const today = coachToday();
  const entries = buildMeetTimeline(meets, pastMeets);
  const selected = entries.find((meet) => meet.key === selectedKey);
  const nextReport = entries.find((meet) => meet.kind === "report" && meet.state !== "scheduled" && meet.endDate >= today);
  const latestResults = entries.filter((meet) => meet.kind === "past" && meet.endDate <= today).at(-1);
  const futureIndex = entries.findIndex((meet) => meet.startDate >= today);
  const todayIndex = futureIndex === -1 ? entries.length : futureIndex;

  function showToday() {
    const container = scroller.current;
    const marker = todayMarker.current;
    if (container && marker) container.scrollTop = Math.max(0, marker.offsetTop - container.offsetTop - container.clientHeight / 2 + marker.clientHeight / 2);
  }

  function open() {
    dialog.current?.showModal();
    showToday();
  }

  function select(key: string) {
    onSelect(key);
    dialog.current?.close();
  }

  const todayDivider = <div className={styles.today} ref={todayMarker}><span>Today</span><time dateTime={today}>{formatDate(today, { month: "short", day: "numeric", year: "numeric" })}</time></div>;

  return <>
    <button ref={trigger} className={styles.trigger} type="button" aria-haspopup="dialog" onClick={open}>
      <CalendarDays size={19} aria-hidden="true" />
      <span><small>Browse meets</small><strong>{selected?.shortName ?? "Past results & upcoming reports"}</strong></span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onClose={() => trigger.current?.focus()} onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.currentTarget.close();
    }}>
      <header className={styles.heading}>
        <div><h2 id={titleId}>Meets</h2><p id={descriptionId}>Past results and upcoming reports, in date order.</p></div>
        <button type="button" className={styles.close} aria-label="Close meet picker" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
      </header>
      <div className={styles.toolbar}><span>Scroll back or ahead</span><button type="button" onClick={showToday}>Jump to today</button></div>
      {error && <p className={styles.notice} role="alert">{error} {onRetry && <button type="button" onClick={onRetry}>Retry past meets</button>}</p>}
      <div ref={scroller} className={styles.scroller}>
        {loading && <p className={styles.loading} role="status">Loading past meets…</p>}
        <ol className={styles.timeline} aria-label="Meet timeline">
          {entries.map((meet, index) => {
            const month = meet.startDate.slice(0, 7);
            const monthChanged = index === 0 || entries[index - 1].startDate.slice(0, 7) !== month;
            return <Fragment key={meet.key}>
              {index === todayIndex && <li className={styles.divider}>{todayDivider}</li>}
              {monthChanged && <li className={styles.month}>{formatDate(meet.startDate, { month: "long", year: "numeric" })}</li>}
              <li className={styles.item}>
                <button type="button" className={styles.meet} aria-current={meet.key === selectedKey ? "true" : undefined} onClick={() => select(meet.key)}>
                  <span className={styles.date}><time dateTime={meet.startDate}>{dateRange(meet.startDate, meet.endDate)}</time>{meet.key === latestResults?.key ? <span className={styles.marker}>Latest results</span> : meet.key === nextReport?.key ? <span className={styles.marker}>Next report</span> : null}</span>
                  <strong>{meet.name}</strong>
                  <span className={styles.kind}>{stateLabel[meet.state]}{meet.key === selectedKey && <span> · Selected</span>}</span>
                </button>
              </li>
            </Fragment>;
          })}
          {todayIndex === entries.length && <li className={styles.divider}>{todayDivider}</li>}
        </ol>
        {!entries.length && !loading && <p className={styles.loading}>No meets available yet.</p>}
      </div>
    </dialog>
  </>;
}
