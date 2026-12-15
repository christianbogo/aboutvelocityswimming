"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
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

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function shortLabel(name: string, start: string) {
  // The year already appears in the date line.
  const year = start.slice(0, 4);
  if (name.startsWith(`${year} `)) return name.slice(5);
  if (name.endsWith(` ${year}`)) return name.slice(0, -5);
  return name;
}

function center(viewport: HTMLDivElement | null, target: HTMLElement | null) {
  if (!viewport || !target) return;
  const bounds = target.getBoundingClientRect();
  viewport.scrollLeft += bounds.left - viewport.getBoundingClientRect().left + (bounds.width - viewport.clientWidth) / 2;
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
  const selector = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const todayMarker = useRef<HTMLLIElement>(null);
  const historyAnchor = useRef<{ element: HTMLElement; left: number } | null>(null);
  const [allPastResults, setAllPastResults] = useState(false);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const today = coachToday();
  const { entries, hasOlder } = useMemo(() => {
    const catalog = buildMeetTimeline(meets, pastMeets);
    const cutoff = recentMeetCutoff(today);
    const older = catalog.filter(meet => meet.kind === "past" && meet.endDate < cutoff);
    const showHistory = allPastResults || older.some(meet => meet.key === selectedKey);
    const entries = visibleMeetTimeline(catalog, today, showHistory).map(meet => ({
      ...meet,
      dates: dateFormat.formatRange(new Date(meet.startDate), new Date(meet.endDate)),
      label: shortLabel(meet.shortName, meet.startDate),
    }));
    return { entries, hasOlder: !showHistory && older.length > 0 };
  }, [meets, pastMeets, allPastResults, selectedKey, today]);
  const selectedIndex = entries.findIndex(meet => meet.key === selectedKey);
  const nextReport = entries.find(meet => meet.kind === "report" && meet.state !== "scheduled");
  const latestResults = entries.findLast(meet => meet.kind === "past");
  const futureIndex = entries.findIndex(meet => meet.startDate >= today);
  const todayIndex = futureIndex === -1 ? entries.length : futureIndex;

  useLayoutEffect(() => {
    const viewport = scroller.current;
    if (!viewport) return;
    const anchor = historyAnchor.current;
    historyAnchor.current = null;
    if (anchor?.element.isConnected) {
      viewport.scrollLeft += anchor.element.getBoundingClientRect().left - anchor.left;
      anchor.element.focus({ preventScroll: true });
    } else {
      // Also reveal a shared selection when the past results arrive asynchronously.
      center(viewport, viewport.querySelector<HTMLElement>("[aria-current]") ?? todayMarker.current);
    }
  }, [selectedKey, selectedIndex, entries.length, todayIndex]);

  useEffect(() => {
    const nav = selector.current;
    const viewport = scroller.current;
    if (!nav || !viewport) return;

    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.cancelable || viewport.scrollWidth <= viewport.clientWidth) return;
      // Leave horizontal trackpad gestures native. Map vertical wheels, including
      // diagonal input, without handing off to page scrolling at either edge.
      if (!event.deltaY && viewport.contains(event.target as Node)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      event.preventDefault();
      viewport.scrollLeft += delta * unit;
    };

    const updateEdges = () => {
      setAtStart(viewport.scrollLeft <= 1);
      setAtEnd(viewport.scrollLeft + viewport.clientWidth >= viewport.scrollWidth - 1);
    };
    let width = viewport.clientWidth;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (width !== viewport.clientWidth) {
        width = viewport.clientWidth;
        center(viewport, viewport.querySelector<HTMLElement>("[aria-current]") ?? todayMarker.current);
      }
      updateEdges();
    });
    resize?.observe(viewport);
    resize?.observe(viewport.firstElementChild!);
    nav.addEventListener("wheel", wheel, { passive: false });
    viewport.addEventListener("scroll", updateEdges);
    return () => {
      resize?.disconnect();
      nav.removeEventListener("wheel", wheel);
      viewport.removeEventListener("scroll", updateEdges);
    };
  }, []);

  function page(direction: number) {
    const viewport = scroller.current;
    if (viewport) viewport.scrollLeft += direction * viewport.clientWidth * 0.8;
  }

  function loadAllPastMeets() {
    const element = scroller.current?.querySelector<HTMLElement>("[data-meet-key] button") ?? todayMarker.current;
    if (element) historyAnchor.current = { element, left: element.getBoundingClientRect().left };
    setAllPastResults(true);
  }

  function navigate(event: KeyboardEvent<HTMLOListElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? buttons[0] : event.key === "End" ? buttons.at(-1)
      : buttons[index + (event.key === "ArrowRight" ? 1 : -1)];
    if (target) {
      target.focus({ preventScroll: true });
      center(scroller.current, target);
    }
  }

  const todayDivider = <li className={styles.today} ref={todayMarker}>
    <span>Today</span><time dateTime={today}>{dayFormat.format(new Date(today))}</time>
  </li>;

  return <nav className={styles.selector} ref={selector} aria-label="Meet selector">
    <div className={styles.controls}>
      <button type="button" aria-label="Jump to today" onClick={() => center(scroller.current, todayMarker.current)}>
        <CalendarDays size={15} aria-hidden="true" /> Today
      </button>
      <button type="button" aria-label="Earlier meets" disabled={atStart} onClick={() => page(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" aria-label="Later meets" disabled={atEnd} onClick={() => page(1)}><ChevronRight size={18} aria-hidden="true" /></button>
    </div>
    <div ref={scroller} className={styles.scroller} data-start={atStart} data-end={atEnd}>
      <ol className={styles.timeline} aria-label="Meet timeline" onKeyDown={navigate}>
        {hasOlder && <li className={styles.history}>
          <button type="button" onClick={loadAllPastMeets}><ChevronLeft size={16} aria-hidden="true" /> Load all past meets</button>
        </li>}
        {entries.map((meet, index) => {
          const marker = meet === latestResults ? "Latest results" : meet === nextReport ? "Next report" : null;
          const name = meet.name.includes(meet.label) ? meet.name : `${meet.label} · ${meet.name}`;
          return <Fragment key={meet.key}>
            {index === todayIndex && todayDivider}
            <li className={styles.item} data-meet-key={meet.key}>
              <button type="button" className={styles.meet} aria-current={index === selectedIndex ? "true" : undefined}
                tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
                title={meet.name} aria-label={`${name} · ${stateLabel[meet.state]} · ${meet.dates}${marker ? ` · ${marker}` : ""}`}
                onClick={() => onSelect(meet.key)}>
                <time dateTime={meet.startDate}>{meet.dates}</time>
                <strong>{meet.label}</strong>
                <span className={marker ? styles.marker : undefined}>{marker ?? stateLabel[meet.state]}</span>
              </button>
            </li>
          </Fragment>;
        })}
        {todayIndex === entries.length && todayDivider}
      </ol>
    </div>
    {loading && <p className={styles.notice} role="status">Loading past meets…</p>}
    {error && <p className={styles.notice} role="alert">{error} {onRetry && <button type="button" onClick={onRetry}>Retry past meets</button>}</p>}
    {!entries.length && !loading && !error && <p className={styles.notice}>No meets available yet.</p>}
  </nav>;
}
