"use client";

import { useId, useState } from "react";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import {
  eventLabel,
  rounds,
  timesAgeGroups,
  timesEvents,
  type Race,
} from "@/features/swimming/domain/times";
import { timesUrl } from "@/features/swimming/domain/times-query";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { useTimes, useDebouncedSearch } from "./use-times";
import { useTimesSelection } from "./use-times-selection";
import SelectionDropdown from "./TimesSelectionDropdown";
import { SkeletonStatus, SkeletonText } from "./LoadingSkeleton";
import selection from "./TimesSelectionDropdown.module.css";
import loadingStyles from "./TimesLoading.module.css";
import s from "./SwimHistory.module.css";

const defaults = {
  group: "meet",
  sort: "newest",
  event: "",
  ageGroup: "",
  startDate: "",
  endDate: "",
  round: "",
  status: "",
  official: "",
  meetSearch: "",
};
const pageSize = 50;
const statuses = [
  ["", "All results"],
  ["OK", "Completed"],
  ["DQ", "Disqualified"],
  ["DFS", "Declared false start"],
  ["NS", "No show"],
  ["DNF", "Did not finish"],
  ["SCR", "Scratched"],
] as const;

function dateLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Date unavailable";
}

function groupRaces(races: Race[], byMeet: boolean) {
  const groups = new Map<string, { title: string; races: Race[] }>();
  for (const race of races) {
    const key = byMeet
      ? race.meetId || `${race.meet}:${race.date.slice(0, 10)}`
      : race.date.slice(0, 10);
    const group = groups.get(key) ?? {
      title: byMeet ? race.meet || "Meet unavailable" : dateLabel(race.date),
      races: [],
    };
    group.races.push(race);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
}

export function SwimHistorySkeleton() {
  return (
    <>
      <SkeletonStatus>Loading swim history…</SkeletonStatus>
      <div className={`${s.loading} ${loadingStyles.pulse}`} aria-hidden="true">
        <SkeletonText width="14ch" height="1.1rem" />
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={s.race}>
            <span className={s.performance}>
              <SkeletonText width="15ch" />
              <SkeletonText width="7ch" height="1.4rem" />
            </span>
            <SkeletonText width="24ch" />
          </div>
        ))}
      </div>
    </>
  );
}

export default function SwimHistory({
  athleteId,
  athleteName,
  course,
}: {
  athleteId: string;
  athleteName: string;
  course: string;
}) {
  const id = useId();
  const [filters, setFilters] = useTimesSelection("myHistory", defaults);
  const [page, setPage] = useState({ key: "", offset: 0, total: 0 });
  const eventOptions = [
    ...new Set((course === "ALL" ? ["SCY", "LCM", "SCM"] : [course]).flatMap(
      (value) => timesEvents(value),
    )),
  ].filter((event) => !event.startsWith("25_")).sort(
    (a, b) => a.localeCompare(b, undefined, { numeric: true }),
  );
  const event = eventOptions.includes(filters.event) ? filters.event : "";
  const ageGroup = timesAgeGroups.some(([key]) => key === filters.ageGroup)
    ? filters.ageGroup
    : "";
  const round = Object.hasOwn(rounds, filters.round) ? filters.round : "";
  const status = statuses.some(([key]) => key === filters.status)
    ? filters.status
    : "";
  const official = ["official", "unofficial"].includes(filters.official)
    ? filters.official
    : "";
  const sort = filters.sort === "oldest" ? "oldest" : "newest";
  const byMeet = filters.group !== "date";
  const invalidDates = Boolean(
    filters.startDate && filters.endDate && filters.startDate > filters.endDate,
  );
  const query = {
    athleteId,
    course,
    event,
    ageGroup,
    round,
    status,
    official,
    sort,
    startDate: filters.startDate,
    endDate: filters.endDate,
    meetSearch: filters.meetSearch.trim(),
  };
  const queryKey = timesUrl("history", query);
  const offset = page.key === queryKey ? page.offset : 0;
  const url = timesUrl("history", { ...query, offset, limit: pageSize });
  const debouncedUrl = useDebouncedSearch(url);
  const history = useTimes(!invalidDates && url === debouncedUrl ? url : null);
  const loading = !invalidDates && (history.loading || url !== debouncedUrl);
  const races = (history.data?.rows ?? [])
    .map(({ race }) => race)
    .filter((race) => !race.event.startsWith("25_"));
  const total = history.data?.total ?? 0;
  const paginationTotal =
    history.data?.total ?? (page.key === queryKey ? page.total : 0);
  // A refreshed result set can shrink while the swimmer is on a later page.
  // Adjust before rendering so the next request uses the last available page.
  if (history.data && offset > 0 && offset >= total) {
    setPage({
      key: queryKey,
      offset: Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize,
      total,
    });
  }
  const groups = groupRaces(races, byMeet);
  const activeFilters = [
    event,
    ageGroup,
    round,
    status,
    official,
    filters.startDate,
    filters.endDate,
    filters.meetSearch.trim(),
  ].filter(Boolean).length;

  function change(key: keyof typeof defaults, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
    if (key !== "group") setPage({ key: "", offset: 0, total: 0 });
  }

  return (
    <section
      className={s.history}
      aria-label={`${athleteName} swim history`}
      aria-busy={loading}
    >
      <div className={`${selection.filterPanel} ${s.viewOptions}`}>
        <SelectionDropdown
          label="Group by"
          selection={byMeet ? "Meet" : "Date"}
        >
          {(close) =>
            [
              ["meet", "Meet"],
              ["date", "Date"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={(byMeet ? "meet" : "date") === key}
                onClick={() => {
                  change("group", key);
                  close();
                }}
              >
                {label}
              </button>
            ))
          }
        </SelectionDropdown>
        <SelectionDropdown
          label="Order"
          selection={sort === "newest" ? "Newest first" : "Oldest first"}
        >
          {(close) =>
            [
              ["newest", "Newest first"],
              ["oldest", "Oldest first"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sort === key}
                onClick={() => {
                  change("sort", key);
                  close();
                }}
              >
                {label}
              </button>
            ))
          }
        </SelectionDropdown>
      </div>
      <details className={s.filters}>
        <summary>
          <SlidersHorizontal size={16} aria-hidden="true" />
          Filter performances
          {activeFilters > 0 && (
            <span className={s.filterCount}>{activeFilters}</span>
          )}
        </summary>
        <div className={s.fields}>
          <div className={s.field}>
            <label htmlFor={`${id}-meet`}>Meet name</label>
            <input
              id={`${id}-meet`}
              type="search"
              placeholder="Search meets"
              maxLength={100}
              value={filters.meetSearch}
              onChange={(e) => change("meetSearch", e.target.value)}
            />
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-event`}>Event</label>
            <select
              id={`${id}-event`}
              value={event}
              onChange={(e) => change("event", e.target.value)}
            >
              <option value="">All events</option>
              {eventOptions.map((key) => (
                <option key={key} value={key}>
                  {eventLabel(key)}
                </option>
              ))}
            </select>
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-age`}>Age at swim</label>
            <select
              id={`${id}-age`}
              value={ageGroup}
              onChange={(e) => change("ageGroup", e.target.value)}
            >
              <option value="">All ages</option>
              {timesAgeGroups.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-from`}>From date</label>
            <input
              id={`${id}-from`}
              type="date"
              value={filters.startDate}
              onChange={(e) => change("startDate", e.target.value)}
            />
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-through`}>Through date</label>
            <input
              id={`${id}-through`}
              type="date"
              value={filters.endDate}
              onChange={(e) => change("endDate", e.target.value)}
            />
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-round`}>Round</label>
            <select
              id={`${id}-round`}
              value={round}
              onChange={(e) => change("round", e.target.value)}
            >
              <option value="">All rounds</option>
              {Object.entries(rounds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-status`}>Result status</label>
            <select
              id={`${id}-status`}
              value={status}
              onChange={(e) => change("status", e.target.value)}
            >
              {statuses.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className={s.field}>
            <label htmlFor={`${id}-official`}>Timing</label>
            <select
              id={`${id}-official`}
              value={official}
              onChange={(e) => change("official", e.target.value)}
            >
              <option value="">All timing</option>
              <option value="official">Official</option>
              <option value="unofficial">Unofficial</option>
            </select>
          </div>
        </div>
        {activeFilters > 0 && (
          <button
            type="button"
            className={s.textButton}
            onClick={() =>
              setFilters({ ...defaults, group: filters.group, sort })
            }
          >
            Clear filters
          </button>
        )}
      </details>
      {invalidDates ? (
        <p role="alert" className={s.notice}>
          From date must be on or before through date.
        </p>
      ) : history.error ? (
        <p role="alert" className={s.notice}>
          {history.error}{" "}
          <button
            type="button"
            className={s.textButton}
            onClick={history.retry}
          >
            Try again
          </button>
        </p>
      ) : loading ? (
        <SwimHistorySkeleton />
      ) : (
        <>
          <div className={s.summary} role="status">
            <span>
              {total.toLocaleString()}{" "}
              {total === 1 ? "performance" : "performances"}
            </span>
            {total > 0 && (
              <span>
                {offset + 1}–{Math.min(offset + races.length, total)} of{" "}
                {total.toLocaleString()}
              </span>
            )}
          </div>
          {races.length === 0 ? (
            <p className={s.notice}>No performances match these filters.</p>
          ) : (
            groups.map((group) => (
              <section
                className={s.group}
                key={group.key}
                aria-label={group.title}
              >
                <div className={s.groupHeading}>
                  <h2>{group.title}</h2>
                  <span>
                    {group.races.length}{" "}
                    {group.races.length === 1 ? "swim" : "swims"}
                  </span>
                </div>
                <ul className={s.races}>
                  {group.races.map((race) => (
                    <li className={s.race} key={race.id}>
                      <div className={s.performance}>
                        <strong className={s.event}>
                          {eventLabel(race.event)}
                        </strong>
                        <strong className={s.time}>
                          {race.status === "OK" || !race.status
                            ? race.time > 0
                              ? formatSwimTime(race.time)
                              : "—"
                            : race.status}
                        </strong>
                      </div>
                      <div className={s.raceDetails}>
                        <span className={s.meet}>
                          {byMeet ? (
                            <time dateTime={race.date.slice(0, 10)}>
                              {dateLabel(race.date)}
                            </time>
                          ) : (
                            race.meet || "Meet unavailable"
                          )}
                        </span>
                        <span>Age {race.ageAtSwim ?? "unavailable"}</span>
                        {course === "ALL" && <span className={s.course}>{race.course}</span>}
                        {race.round && (
                          <span>{rounds[race.round] || race.round}</span>
                        )}
                        {race.official === false && <span>Unofficial</span>}
                        {race.resultOrigin === "relay_leadoff" && (
                          <span>Relay lead-off</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
      {!invalidDates && (offset > 0 || paginationTotal > pageSize) && (
        <div className={s.pagination}>
          {byMeet && <p>Meets may continue on another page.</p>}
          <nav aria-label="Swim history pages">
            <button
              type="button"
              disabled={loading || Boolean(history.error) || offset === 0}
              onClick={() =>
                setPage({
                  key: queryKey,
                  offset: Math.max(0, offset - pageSize),
                  total: paginationTotal,
                })
              }
            >
              <ChevronLeft size={16} aria-hidden="true" /> Previous
            </button>
            <span>
              Page {Math.floor(offset / pageSize) + 1} of{" "}
              {Math.max(1, Math.ceil(paginationTotal / pageSize))}
            </span>
            <button
              type="button"
              disabled={
                loading ||
                Boolean(history.error) ||
                offset + pageSize >= paginationTotal
              }
              onClick={() =>
                setPage({
                  key: queryKey,
                  offset: offset + pageSize,
                  total: paginationTotal,
                })
              }
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </button>
          </nav>
        </div>
      )}
    </section>
  );
}
