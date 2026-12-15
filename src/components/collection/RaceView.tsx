"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  TrendingDown,
} from "lucide-react";
import {
  eventLabel,
  rounds,
  timesEvents,
  type Race,
} from "@/features/swimming/domain/times";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import SelectionDropdown from "./TimesSelectionDropdown";
import { useTimesSelection } from "./use-times-selection";
import { useRaceHistory } from "./use-race-history";
import { collegeTeamLabel } from "./college-team-label";
import RaceDate, { raceDateLabel } from "./RaceDate";
import { isTimedRace, summarizeRaceCourse } from "./race-view-data";
import { SkeletonText } from "./LoadingSkeleton";
import selection from "./TimesSelectionDropdown.module.css";
import loading from "./TimesLoading.module.css";
import s from "./RaceView.module.css";

const courses = [
  ["SCY", "Short Course Yards"],
  ["LCM", "Long Course Meters"],
  ["SCM", "Short Course Meters"],
] as const;

function meetLabel(race: Race) {
  return [race.meet || "Meet unavailable", collegeTeamLabel(race)]
    .filter(Boolean)
    .join(" · ");
}

function swimDateAndTeam(race: Race) {
  return [raceDateLabel(race), collegeTeamLabel(race)]
    .filter(Boolean)
    .join(" · ");
}

function RaceTrend({
  summary,
  course,
}: {
  summary: ReturnType<typeof summarizeRaceCourse>;
  course: string;
}) {
  const id = useId();
  const [selectedId, setSelectedId] = useState("");
  const plotContainer = useRef<HTMLDivElement>(null);
  const [plotWidth, setPlotWidth] = useState(760);
  useEffect(() => {
    const element = plotContainer.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0)
        setPlotWidth(Math.max(280, Math.min(760, entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const active =
    summary.points.find(({ race }) => race.id === selectedId) ??
    summary.points.at(-1);
  if (!summary.timed.length) {
    return (
      <p className={s.notice}>
        There are no completed timed swims to chart in {course} yet. All
        recorded results appear below.
      </p>
    );
  }
  const hasRanges = summary.timed.some((race) => race.datePrecision === "meet");
  const staggerDates = hasRanges && plotWidth < 600 && summary.points.length > 1;
  const width = plotWidth,
    height = width < 480 ? 260 : 290,
    left = width < 480 ? 62 : 74,
    right = 24,
    top = 24,
    bottom = staggerDates ? 64 : 48;
  const values = summary.timed.map((race) => race.time);
  const min = values.reduce(
    (lowest, value) => Math.min(lowest, value),
    Infinity,
  );
  const max = values.reduce(
    (highest, value) => Math.max(highest, value),
    -Infinity,
  );
  const padding = Math.max((max - min) * 0.15, 500);
  const floor = Math.max(0, min - padding),
    ceiling = max + padding;
  const x = (index: number) =>
    summary.points.length === 1
      ? (left + width - right) / 2
      : left + (index / (summary.points.length - 1)) * (width - left - right);
  const y = (time: number) =>
    top + ((ceiling - time) / (ceiling - floor)) * (height - top - bottom);
  const line = summary.points
    .map(({ race }, index) => `${index ? "L" : "M"}${x(index)},${y(race.time)}`)
    .join(" ");
  const bestLine = summary.points
    .map(({ best }, index) =>
      index === 0
        ? `M${x(index)},${y(best.time)}`
        : `H${x(index)}V${y(best.time)}`,
    )
    .join(" ");
  const ticks = [ceiling, (ceiling + floor) / 2, floor];
  const labelIndexes = [
    ...new Set(
      width < 480 || staggerDates
        ? [0, summary.points.length - 1]
        : [
            0,
            Math.floor((summary.points.length - 1) / 2),
            summary.points.length - 1,
          ],
    ),
  ];
  return (
    <div className={s.chart}>
      <div className={s.chartHeading}>
        <h3 id={`${id}-title`}>Time & personal-best progression</h3>
        <span>
          <ArrowDownRight size={15} aria-hidden="true" /> Lower is faster
        </span>
      </div>
      <div className={s.legend}>
        <span>
          <i className={s.swimKey} /> Swim time
        </span>
        <span>
          <i className={s.bestKey} /> Personal best
        </span>
      </div>
      <div ref={plotContainer}>
        <svg
          className={s.plot}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-description`}
        >
          <desc id={`${id}-description`}>
            {summary.timed.length} completed swims in {course}, ordered by date.
            Each point is one swim. Tab to the chart, then use the Left and
            Right arrow keys to explore points. All results are also listed
            below.
          </desc>
          {ticks.map((time) => (
            <g key={time} aria-hidden="true">
              <line
                className={s.gridLine}
                x1={left}
                x2={width - right}
                y1={y(time)}
                y2={y(time)}
              />
              <text
                className={s.axisLabel}
                x={left - 12}
                y={y(time) + 4}
                textAnchor="end"
              >
                {formatSwimTime(time)}
              </text>
            </g>
          ))}
          <path className={s.bestLine} d={bestLine} />
          <path className={s.swimLine} d={line} />
          {summary.points.map(({ race, personalBest }, index) => (
            <circle
              key={race.id}
              cx={x(index)}
              cy={y(race.time)}
              r={race.id === active?.race.id ? 6 : 4}
              className={s.point}
              tabIndex={race.id === active?.race.id ? 0 : -1}
              role="button"
              aria-keyshortcuts="ArrowLeft ArrowRight"
              aria-label={`${formatSwimTime(race.time)}, ${raceDateLabel(race)}, ${meetLabel(race)}${personalBest ? ", personal best" : ""}`}
              aria-pressed={race.id === active?.race.id}
              onFocus={() => setSelectedId(race.id)}
              onMouseEnter={() => setSelectedId(race.id)}
              onClick={() => setSelectedId(race.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedId(race.id);
                }
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  const target =
                    event.currentTarget.parentElement?.querySelectorAll<SVGCircleElement>(
                      'circle[role="button"]',
                    );
                  target?.[
                    Math.max(
                      0,
                      Math.min(
                        summary.points.length - 1,
                        index + (event.key === "ArrowRight" ? 1 : -1),
                      ),
                    )
                  ]?.focus();
                }
              }}
            >
              <title>{`${formatSwimTime(race.time)} · ${raceDateLabel(race)} · ${meetLabel(race)}`}</title>
            </circle>
          ))}
          {labelIndexes.map((index) => (
            <text
              key={index}
              className={s.axisLabel}
              aria-hidden="true"
              x={x(index)}
              y={height - bottom + (staggerDates && index > 0 ? 40 : 24)}
              textAnchor={
                summary.points.length === 1
                  ? "middle"
                  : index === 0
                    ? "start"
                    : index === summary.points.length - 1
                      ? "end"
                      : "middle"
              }
            >
              {raceDateLabel(summary.points[index].race)}
            </text>
          ))}
        </svg>
      </div>
      <p className={s.chartCaption}>
        Each point is a swim in date order.{" "}
        {hasRanges ? (
          <>
            Date ranges show meets where the exact swim day is unknown. Personal
            bests use the fastest time for each date or range. The swimmer set{" "}
            {summary.bestUpdates} new personal{" "}
            {summary.bestUpdates === 1 ? "best" : "bests"} after the first result.
          </>
        ) : (
          <>
            Personal bests use each day’s fastest time. Race order within a day
            may be unavailable. {summary.bestUpdates}{" "}
            {summary.bestUpdates === 1 ? "day" : "days"} with a personal-best
            improvement after the first recorded day.
          </>
        )}
      </p>
      {active && (
        <div className={s.pointDetail} aria-live="polite">
          <strong>{formatSwimTime(active.race.time)}</strong>
          <span>
            {raceDateLabel(active.race)} · {meetLabel(active.race)}
          </span>
          {active.personalBest && (
            <span className={s.bestBadge}>Personal best</span>
          )}
        </div>
      )}
    </div>
  );
}

function ResultsList({
  races,
  course,
  event,
}: {
  races: Race[];
  course: string;
  event: string;
}) {
  const [page, setPage] = useState(0);
  const pageSize = 25;
  const newest = [...races].reverse();
  const lastPage = Math.max(0, Math.ceil(newest.length / pageSize) - 1);
  const selectedPage = Math.min(page, lastPage);
  const visible = newest.slice(
    selectedPage * pageSize,
    (selectedPage + 1) * pageSize,
  );
  return (
    <div className={s.results}>
      <div className={s.resultsHeading}>
        <h3>All performances</h3>
        <span>{races.length} results</span>
      </div>
      <div
        className={s.tableWrap}
        tabIndex={0}
        role="region"
        aria-label={`${course} performance table`}
      >
        <table className={s.table}>
          <caption className="sr-only">
            All {eventLabel(event)} performances in {course}, newest first
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Time / result</th>
              <th scope="col">Age</th>
              <th scope="col">Round</th>
              <th scope="col">Meet</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((race) => (
              <tr key={race.id}>
                <td>
                  <RaceDate race={race} />
                </td>
                <td>
                  <strong>
                    {isTimedRace(race)
                      ? formatSwimTime(race.time)
                      : race.status && race.status !== "OK"
                        ? race.status
                        : "No time"}
                  </strong>
                  {race.official === false && <small>Unofficial</small>}
                  {race.resultOrigin === "relay_leadoff" && (
                    <small>Relay lead-off</small>
                  )}
                </td>
                <td>{race.ageAtSwim ?? "—"}</td>
                <td>{rounds[race.round] || race.round || "—"}</td>
                <td>
                  {race.meet || "Meet unavailable"}
                  {race.resultOrigin === "college" && (
                    <small>{collegeTeamLabel(race)}</small>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && (
        <nav
          className={s.pagination}
          aria-label={`${course} performance pages`}
        >
          <button
            type="button"
            disabled={selectedPage === 0}
            onClick={() => setPage(selectedPage - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            Previous
          </button>
          <span>
            {selectedPage * pageSize + 1}–
            {Math.min((selectedPage + 1) * pageSize, races.length)} of{" "}
            {races.length}
          </span>
          <button
            type="button"
            disabled={selectedPage === lastPage}
            onClick={() => setPage(selectedPage + 1)}
          >
            Next
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}

function CourseProgress({
  races,
  course,
  label,
  event,
}: {
  races: Race[];
  course: string;
  label: string;
  event: string;
}) {
  const summary = useMemo(() => summarizeRaceCourse(races), [races]);
  return (
    <section className={s.course} aria-label={`${label} race progress`}>
      <div className={s.courseHeading}>
        <h2>{label}</h2>
        <span>{eventLabel(event)}</span>
      </div>
      <div className={s.stats}>
        <div>
          <span>Personal best</span>
          <strong>
            {summary.best ? formatSwimTime(summary.best.time) : "—"}
          </strong>
          <small>
            {summary.best ? swimDateAndTeam(summary.best) : "No timed swims"}
          </small>
        </div>
        <div>
          <span>
            {summary.latest?.datePrecision === "meet"
              ? "Latest meet’s best"
              : "Latest day’s best"}
          </span>
          <strong>
            {summary.latest ? formatSwimTime(summary.latest.time) : "—"}
          </strong>
          <small>
            {summary.latest
              ? swimDateAndTeam(summary.latest)
              : "No timed swims"}
          </small>
        </div>
        <div>
          <span>
            {summary.first?.datePrecision === "meet"
              ? "First recorded meet to best"
              : "First recorded day to best"}
          </span>
          <strong>
            {summary.improvement !== null
              ? `${(summary.improvement / 1000).toFixed(2)}s`
              : "—"}
          </strong>
          <small>
            {summary.improvementPercent !== null
              ? `${summary.improvementPercent.toFixed(1)}% faster`
              : summary.first?.datePrecision === "meet"
                ? "Needs two dated results"
                : "Needs two timed days"}
          </small>
        </div>
        <div>
          <span>Timed swims</span>
          <strong>{summary.timed.length}</strong>
          <small>
            {summary.otherCount} other{" "}
            {summary.otherCount === 1 ? "result" : "results"}
          </small>
        </div>
      </div>
      <RaceTrend summary={summary} course={course} />
      <ResultsList
        key={`${course}:${event}`}
        races={races}
        course={course}
        event={event}
      />
    </section>
  );
}

export default function RaceView({
  athleteId,
  athleteName,
  course,
}: {
  athleteId: string;
  athleteName: string;
  course: string;
}) {
  const [selectedEvent, setEvent] = useTimesSelection("myRaceEvent", "");
  const events = timesEvents(course === "ALL" ? "" : course).filter(
    (event) => !event.startsWith("25_"),
  );
  const event = events.includes(selectedEvent) ? selectedEvent : "";
  const history = useRaceHistory(event ? { athleteId, event, course } : null);
  return (
    <section
      className={s.view}
      aria-label={`${athleteName} race view`}
      aria-busy={history.loading}
    >
      <div className={`${selection.filterPanel} ${s.eventPicker}`}>
        <SelectionDropdown
          label="Event"
          selection={event ? eventLabel(event) : "Choose an event"}
        >
          {(close) =>
            events.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={event === key}
                onClick={() => {
                  setEvent(key);
                  close();
                }}
              >
                {eventLabel(key)}
              </button>
            ))
          }
        </SelectionDropdown>
      </div>
      {!event ? (
        <div className={s.empty}>
          <TrendingDown size={28} aria-hidden="true" />
          <h2>Follow a race over time</h2>
          <p>
            Choose an event to see every performance, your personal-best
            progression, and how far you’ve come.
          </p>
        </div>
      ) : history.error ? (
        <div className={s.notice} role="alert">
          <p>{history.error}</p>
          <button
            className={s.textButton}
            type="button"
            onClick={history.retry}
          >
            Try again
          </button>
        </div>
      ) : history.loading ? (
        <div className={`${s.loading} ${loading.pulse}`}>
          <p role="status">
            {history.total === null
              ? "Loading race history…"
              : `Loaded ${history.loaded} of ${history.total} performances…`}
          </p>
          <div className={s.stats} aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index}>
                <SkeletonText width="12ch" />
                <SkeletonText width="6ch" height="2rem" />
                <SkeletonText width="10ch" />
              </div>
            ))}
          </div>
          <SkeletonText width="100%" height="16rem" />
        </div>
      ) : history.races?.length === 0 ? (
        <p className={s.notice} role="status">
          No {eventLabel(event)} performances are available for {athleteName} in{" "}
          {course === "ALL" ? "any course" : course} yet.
        </p>
      ) : (
        <>
          <div className={s.loadedSummary}>
            <p>
              {history.races?.length} performances loaded
              {course === "ALL" ? " · Each course is shown separately" : ""}
            </p>
            <button
              type="button"
              className={s.textButton}
              onClick={history.retry}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </button>
          </div>
          {courses
            .filter(([key]) => course === "ALL" || course === key)
            .map(([key, label]) => {
              const races =
                history.races?.filter((race) => race.course === key) ?? [];
              return races.length ? (
                <CourseProgress
                  key={`${athleteId}:${event}:${key}`}
                  races={races}
                  course={key}
                  label={label}
                  event={event}
                />
              ) : null;
            })}
        </>
      )}
    </section>
  );
}
