"use client";

import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, X } from "lucide-react";
import type { TeamMeet } from "@/components/collection/team-data";
import type { CoachMeet } from "@/lib/coach/types";
import { buildMeetTimeline, coachToday, recentMeetCutoff, visibleMeetTimeline } from "@/lib/coach/timeline";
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

function centerToday(container: HTMLDivElement | null, marker: HTMLDivElement | null) {
  if (!container || !marker) return;
  const markerBounds = marker.getBoundingClientRect();
  container.scrollTop = Math.max(0, container.scrollTop + markerBounds.top - container.getBoundingClientRect().top
    - container.clientHeight / 2 + markerBounds.height / 2);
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
  const todayButton = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const todayMarker = useRef<HTMLDivElement>(null);
  const historyAnchor = useRef<{ element: HTMLElement; top: number } | null>(null);
  const [allPastResults, setAllPastResults] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const today = coachToday();
  const catalog = useMemo(() => buildMeetTimeline(meets, pastMeets), [meets, pastMeets]);
  const entries = useMemo(() => visibleMeetTimeline(catalog, today, allPastResults), [catalog, today, allPastResults]);
  const layoutKey = JSON.stringify(entries);
  const cutoff = recentMeetCutoff(today);
  const hasOlderResults = catalog.some(meet => meet.kind === "past" && meet.endDate < cutoff);
  const selected = catalog.find((meet) => meet.key === selectedKey);
  const nextReport = entries.find((meet) => meet.kind === "report" && meet.state !== "scheduled" && meet.endDate >= today);
  const latestResults = entries.filter((meet) => meet.kind === "past" && meet.endDate <= today).at(-1);
  const futureIndex = entries.findIndex((meet) => meet.startDate >= today);
  const todayIndex = futureIndex === -1 ? entries.length : futureIndex;

  useLayoutEffect(() => {
    const container = scroller.current;
    if (!dialog.current?.open || !container) return;
    const anchor = historyAnchor.current;
    historyAnchor.current = null;
    if (anchor?.element.isConnected) {
      container.scrollTop += anchor.element.getBoundingClientRect().top - container.getBoundingClientRect().top - anchor.top;
      (anchor.element.querySelector<HTMLButtonElement>("button") ?? todayButton.current)?.focus({ preventScroll: true });
    } else {
      // The result catalog can arrive after the picker first opens.
      centerToday(container, todayMarker.current);
    }
  }, [layoutKey, loading, error]);

  function showToday() {
    centerToday(scroller.current, todayMarker.current);
  }

  function loadAllPastMeets() {
    const container = scroller.current;
    if (container) {
      const bounds = container.getBoundingClientRect();
      const visible = [...container.querySelectorAll<HTMLElement>("[data-meet-key]")].find(element => {
        const item = element.getBoundingClientRect();
        return item.bottom > bounds.top && item.top < bounds.bottom;
      }) ?? todayMarker.current;
      if (visible) historyAnchor.current = { element: visible, top: visible.getBoundingClientRect().top - bounds.top };
    }
    setAllPastResults(true);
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
      <div className={styles.toolbar}><span>{allPastResults ? "All past meet results" : "Past 12 months of results"}</span><button ref={todayButton} type="button" onClick={showToday}>Jump to today</button></div>
      {error && <p className={styles.notice} role="alert">{error} {onRetry && <button type="button" onClick={onRetry}>Retry past meets</button>}</p>}
      <div ref={scroller} className={styles.scroller}>
        {loading && <p className={styles.loading} role="status">Loading past meets…</p>}
        {!allPastResults && hasOlderResults && <div className={styles.historyControls}><button type="button" onClick={loadAllPastMeets}>Load all past meets</button></div>}
        <ol className={styles.timeline} aria-label="Meet timeline">
          {entries.map((meet, index) => {
            const month = meet.startDate.slice(0, 7);
            const monthChanged = index === 0 || entries[index - 1].startDate.slice(0, 7) !== month;
            return <Fragment key={meet.key}>
              {index === todayIndex && <li className={styles.divider}>{todayDivider}</li>}
              {monthChanged && <li className={styles.month}>{formatDate(meet.startDate, { month: "long", year: "numeric" })}</li>}
              <li className={styles.item} data-meet-key={meet.key}>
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
