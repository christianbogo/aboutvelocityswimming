"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CALENDAR_TIME_ZONE, CALENDAR_URL, eventsOnDay, monthDays, type CalendarEvent } from "@/lib/calendar-shared";
import styles from "./ScheduleCalendar.module.css";
import { CalendarContentSkeleton } from "./ScheduleCalendarSkeleton";

const timeFormatter = new Intl.DateTimeFormat("en-US", { timeZone: CALENDAR_TIME_ZONE, hour: "numeric", minute: "2-digit" });
const dayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
const monthFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
const REFRESH_INTERVAL = 5 * 60 * 1000;
const MAX_CACHED_MONTHS = 9;
const updatedFormatter = new Intl.DateTimeFormat("en-US", { timeZone: CALENDAR_TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
type MonthResult = {
  events?: CalendarEvent[];
  syncedAt?: string;
  stale?: boolean;
  error?: string;
  checkedAt: number;
};

function adjacentMonth(month: string, direction: number): string | null {
  const [year, number] = month.split("-").map(Number);
  const value = new Date(Date.UTC(year, number - 1 + direction, 1)).toISOString().slice(0, 7);
  return value >= "1900-01" && value <= "2099-12" ? value : null;
}

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function timeLabel(event: CalendarEvent) {
  return event.allDay ? "All day" : `${timeFormatter.format(new Date(event.start))} – ${timeFormatter.format(new Date(event.end))}`;
}

function eventKind(title: string) {
  if (/\bno practice\b|\bcancel(?:led|ed)\b/i.test(title)) return "notice";
  if (/\bmeet\b|\binvitational\b|\bchampionship\b|\bchallenge\b/i.test(title)) return "meet";
  return "practice";
}

function groupByStart(events: CalendarEvent[]): CalendarEvent[][] {
  const groups = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = event.allDay ? "all-day" : event.start;
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export default function ScheduleCalendar({ initialMonth, today, initialEvents, initialError, initialSyncedAt, initialStale }: {
  initialMonth: string;
  today: string;
  initialEvents: CalendarEvent[];
  initialError?: string;
  initialSyncedAt?: string;
  initialStale?: boolean;
}) {
  const [month, setMonth] = useState(initialMonth);
  const [view, setView] = useState<"month" | "agenda">("month");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cache, setCache] = useState(() => new Map<string, MonthResult>([[initialMonth, {
    events: initialError ? undefined : initialEvents,
    syncedAt: initialSyncedAt,
    stale: initialStale,
    error: initialError,
    checkedAt: Date.now(),
  }]]));
  const cacheRef = useRef(cache);
  const requests = useRef(new Map<string, { controller: AbortController; promise: Promise<void> }>());
  const activeMonth = useRef(initialMonth);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const loadMonth = useCallback((target: string, force = false): Promise<void> => {
    const pending = requests.current.get(target);
    if (pending) return pending.promise;
    const previous = cacheRef.current.get(target);
    if (!force && previous && Date.now() - previous.checkedAt < REFRESH_INTERVAL) return Promise.resolve();
    const controller = new AbortController();
    const request = { controller, promise: Promise.resolve() };
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      if (!controller.signal.aborted) { timedOut = true; controller.abort(); }
    }, 15000);
    request.promise = (async () => {
      let next: MonthResult;
      try {
        const response = await fetch(`/api/calendar?month=${target}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load the calendar.");
        if (!Array.isArray(data.events) || typeof data.syncedAt !== "string" || !Number.isFinite(Date.parse(data.syncedAt))) {
          throw new Error("Unable to load the calendar.");
        }
        next = { events: data.events, syncedAt: data.syncedAt, stale: data.stale === true, checkedAt: Date.now() };
      } catch (error) {
        if (controller.signal.aborted && !timedOut) return;
        // Retain even an empty successful month when a later refresh fails.
        next = { ...previous, checkedAt: Date.now(), error: timedOut ? "Calendar refresh took too long. Please try again." : error instanceof Error ? error.message : "Unable to load the calendar." };
      }
      if (controller.signal.aborted && !timedOut) return;
      const updated = new Map(cacheRef.current);
      updated.delete(target);
      updated.set(target, next);
      // Keep the displayed month while bounding memory during long browsing sessions.
      for (const key of updated.keys()) {
        if (updated.size <= MAX_CACHED_MONTHS) break;
        if (key !== activeMonth.current) updated.delete(key);
      }
      cacheRef.current = updated;
      setCache(updated);
    })().finally(() => {
      window.clearTimeout(timeout);
      if (requests.current.get(target) === request) requests.current.delete(target);
    });
    requests.current.set(target, request);
    return request.promise;
  }, []);

  useEffect(() => {
    const inFlight = requests.current;
    return () => {
      for (const { controller } of inFlight.values()) controller.abort();
      inFlight.clear();
    };
  }, []);

  useEffect(() => {
    activeMonth.current = month;
    void loadMonth(month);
    for (const direction of [-1, 1]) {
      const neighbor = adjacentMonth(month, direction);
      if (neighbor) void loadMonth(neighbor);
    }
    const refresh = () => {
      if (document.visibilityState === "visible") void loadMonth(month);
    };
    const timer = window.setInterval(refresh, REFRESH_INTERVAL);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [month, loadMonth]);

  useEffect(() => {
    if (selected) dialog.current?.showModal();
    else dialog.current?.close();
  }, [selected]);

  const result = cache.get(month);
  const loading = !result;
  const events = useMemo(() => result?.events ?? [], [result]);
  const hasSavedEvents = result?.events !== undefined;
  const freshnessNotice = hasSavedEvents && (result.stale || result.error);
  const updatedLabel = result?.syncedAt ? updatedFormatter.format(new Date(result.syncedAt)) : undefined;
  const days = monthDays(month);
  const filtered = useMemo(() => events.filter(event =>
    (!search.trim() || `${event.title} ${event.location} ${event.description}`.toLowerCase().includes(search.trim().toLowerCase())),
  ), [events, search]);
  const visibleEvents = filtered.filter(event => event.startDay <= `${month}-31` && event.endDay >= `${month}-01`);
  const agenda = days.filter(day => day.startsWith(month)).map(day => ({ day, events: eventsOnDay(filtered, day) })).filter(day => day.events.length);
  const displayedAgenda = view === "month" ? agenda.filter(({ day }) => day === selectedDay) : agenda;
  const selectedDayEvents = selectedDay ? eventsOnDay(filtered, selectedDay) : [];
  const hasFilters = Boolean(search.trim());
  const monthLabel = monthFormatter.format(new Date(`${month}-01T12:00:00Z`));

  function moveMonth(direction: number) {
    const next = adjacentMonth(month, direction);
    if (next) setMonth(next);
    setSelectedDay(null);
  }

  function clearFilters() { setSearch(""); }

  return (
    <section className={styles.calendar} aria-label="Team calendar" aria-busy={loading}>
      <div className={styles.toolbar}>
        <div className={styles.navigation}>
          <div className={styles.arrows}><button type="button" aria-label="Previous month" disabled={month === "1900-01"} onClick={() => moveMonth(-1)}>‹</button><button type="button" aria-label="Next month" disabled={month === "2099-12"} onClick={() => moveMonth(1)}>›</button></div>
          <h3>{monthLabel}</h3>
          <button type="button" className={styles.today} onClick={() => { setMonth(initialMonth); setSelectedDay(today); }}>Today</button>
        </div>
        <div className={styles.toolbarControls}>
          <div className={styles.filters}>
            <label><span className="sr-only">Search</span><input type="search" placeholder="Find a practice or meet…" value={search} onChange={event => setSearch(event.target.value)} /></label>
            {hasFilters ? <button type="button" className={styles.clear} onClick={clearFilters}>Clear search</button> : null}
          </div>
          <div className={styles.views} role="group" aria-label="Calendar view"><button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}>Month</button><button type="button" aria-pressed={view === "agenda"} onClick={() => setView("agenda")}>Agenda</button></div>
        </div>
      </div>
      {freshnessNotice ? <p className={styles.freshness} role="status">Showing the last saved schedule{updatedLabel ? <> from <time dateTime={result.syncedAt}>{updatedLabel}</time></> : null}. Updates are temporarily delayed. <button type="button" onClick={() => void loadMonth(month, true)}>Check again</button> <a href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Check Google Calendar ↗</a></p> : null}
      {hasFilters ? <p className={styles.filterNote}>Showing matching events only. <button type="button" onClick={clearFilters}>Show all events</button> to check team notices and schedule changes.</p> : null}

      {view === "month" ? <div className={styles.mobilePicker}>
        <p className={styles.pickerHint}>Select a day to see its schedule.</p>
        <div className={styles.dateGrid} role="group" aria-label="Choose a date">
          {weekdays.map(day => <span className={styles.dateWeekday} key={day}>{day}</span>)}
          {days.map(day => {
            const dayEvents = eventsOnDay(filtered, day);
            const kinds = [...new Set(dayEvents.map(event => eventKind(event.title)))];
            const label = dayFormatter.format(new Date(`${day}T12:00:00Z`));
            return <button type="button" key={day} className={`${styles.dateButton} ${day === today ? styles.dateToday : ""}`} disabled={!day.startsWith(month)} aria-label={`${label}${loading ? "" : `, ${dayEvents.length} ${dayEvents.length === 1 ? "event" : "events"}`}`} aria-pressed={selectedDay === day} aria-current={day === today ? "date" : undefined} aria-controls="mobile-day-schedule" onClick={() => setSelectedDay(day)}>
              <time dateTime={day}>{Number(day.slice(-2))}</time>
              <span className={styles.dateDots} aria-hidden="true">{kinds.map(kind => <i key={kind} className={styles[`${kind}Dot`]} />)}</span>
            </button>;
          })}
        </div>
      </div> : null}

      {loading ? <CalendarContentSkeleton view={view} dayCount={days.length} selectedDay={Boolean(selectedDay)} /> : result?.error && !hasSavedEvents ? (
        <div className={styles.message} role="alert"><h3>We couldn’t load the calendar.</h3><p>{result.error}</p><button type="button" onClick={() => void loadMonth(month, true)}>Try again</button><a href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Open Google Calendar ↗</a></div>
      ) : (
        <>
          {view === "month" ? <div className={styles.monthGrid}>
            {weekdays.map(day => <div className={styles.weekday} key={day}>{day}</div>)}
            {days.map(day => <div key={day} className={`${styles.day} ${day.startsWith(month) ? "" : styles.outside}`}>
              <time dateTime={day} className={day === today ? styles.currentDay : styles.dayNumber} aria-label={dayFormatter.format(new Date(`${day}T12:00:00Z`))} aria-current={day === today ? "date" : undefined}>{Number(day.slice(-2))}</time>
              {groupByStart(eventsOnDay(filtered, day)).map(group => <div className={`${styles.eventRow} ${styles[eventKind(group[0].title)]}`} key={group[0].id}>
                <span className={styles.eventTime}>{group[0].allDay ? "All day" : timeFormatter.format(new Date(group[0].start))}</span>
                {group.map(event => <button type="button" key={event.id} className={`${styles.event} ${styles[eventKind(event.title)]}`} aria-label={`${event.title}, ${timeLabel(event)}`} onClick={() => setSelected(event)}><span>{event.title}</span></button>)}
              </div>)}
            </div>)}
          </div> : null}
          <div id="mobile-day-schedule" className={view === "month" ? styles.mobileAgenda : styles.agenda} aria-live={view === "month" ? "polite" : undefined}>
            {view === "month" && selectedDay ? <h2 className={styles.selectedDateHeading}>{dayFormatter.format(new Date(`${selectedDay}T12:00:00Z`))}</h2> : null}
            {view === "month" && selectedDay && !selectedDayEvents.length ? <p className={styles.dayEmpty}>{hasFilters ? "No events match your search on this day." : "No events scheduled for this day."}</p> : null}
            {displayedAgenda.length ? displayedAgenda.map(({ day, events: dayEvents }) => <section className={styles.agendaDay} key={day} aria-label={dayFormatter.format(new Date(`${day}T12:00:00Z`))}>
              <div className={styles.agendaDate}><span>{weekdays[new Date(`${day}T12:00:00Z`).getUTCDay()]}</span><time dateTime={day} className={day === today ? styles.currentDay : ""}>{Number(day.slice(-2))}</time></div>
              <div className={styles.agendaEvents}>{groupByStart(dayEvents).map(group => <div className={`${styles.agendaGroup} ${styles[eventKind(group[0].title)]}`} key={group[0].id}>{group.map(event => <button type="button" className={`${styles.agendaEvent} ${styles[eventKind(event.title)]}`} key={event.id} onClick={() => setSelected(event)}><span className={styles.agendaTime}>{timeLabel(event)}</span><span className={styles.agendaDetails}><strong>{event.title}</strong>{event.location ? <span>{event.location}</span> : null}</span><span className={styles.detailArrow} aria-hidden="true">↗</span></button>)}</div>)}</div>
            </section>) : null}
          </div>
          {!visibleEvents.length ? <div className={styles.message}><h3>{hasFilters ? "No events match your search." : "No events scheduled this month."}</h3><p>{hasFilters ? "Try another search." : "Check another month or come back for schedule updates."}</p>{hasFilters ? <button type="button" onClick={clearFilters}>Clear search</button> : null}</div> : null}
        </>
      )}

      <div className={styles.footer}><div className={styles.legend}><span><i className={styles.practiceDot} />Practice &amp; team events</span><span><i className={styles.meetDot} />Meets</span><span><i className={styles.noticeDot} />Schedule notices</span></div><p>{updatedLabel ? <>Updated <time dateTime={result?.syncedAt}>{updatedLabel}</time>.</> : "Updated from the team’s Google Calendar."}</p></div>
      <noscript><p className={styles.message}>Enable JavaScript to browse and filter events, or <a href={CALENDAR_URL}>view the team calendar in Google Calendar</a>.</p></noscript>

      <dialog ref={dialog} className={styles.dialog} onClose={() => setSelected(null)} aria-labelledby="event-title">
        {selected ? <><div className={styles.dialogTop}><span className={styles.dialogEyebrow}>Team calendar</span><button type="button" autoFocus aria-label="Close event details" onClick={() => setSelected(null)}>×</button></div><h2 id="event-title">{selected.title}</h2><p className={styles.dialogDate}>{dayFormatter.format(new Date(`${selected.startDay}T12:00:00Z`))}{selected.endDay !== selected.startDay ? ` – ${dayFormatter.format(new Date(`${selected.endDay}T12:00:00Z`))}` : ""}</p><p>{timeLabel(selected)}{selected.allDay ? "" : " · Pacific time"}</p>{selected.location ? <p className={styles.dialogLocation}>{selected.location}<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selected.location)}`} target="_blank" rel="noopener noreferrer">Get directions ↗</a></p> : null}{selected.description ? <p className={styles.description}>{selected.description}</p> : null}<a className={styles.subscribe} href={CALENDAR_URL} target="_blank" rel="noopener noreferrer">Open team calendar ↗</a></> : null}
      </dialog>
    </section>
  );
}
