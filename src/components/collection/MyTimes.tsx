"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowUpRight, Search, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/features/auth/context";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import {
  loadAccountAthlete,
  type AccountAthlete,
  loadAccountAthletes,
  cachedAccountAthletes,
  accountAthletesChangedEvent,
  type AccountAthletePreferences,
} from "@/lib/account-athletes";
import { hasBackendConfiguration } from "@/lib/supabase/client";
import { ageGroups, eventLabel } from "@/features/swimming/domain/times";
import type { MyTimesEvent } from "@/features/swimming/domain/times-query";
import { useBestsCourses } from "./use-bests-courses";
import { courseNames } from "./times-courses";
import type { useStandards } from "./use-standards";
import { useTimesSelection } from "./use-times-selection";
import { strokeColumns, eventColumn, compareEvents } from "./event-layout";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import { motivationalRankForRace } from "./motivational-ranks";
import grid from "./TimeStandards.module.css";
import times from "./TimesDatabase.module.css";
import s from "./MyTimes.module.css";
import MyTimesSkeleton from "./MyTimesSkeleton";
import TimesHighlights from "./TimesHighlights";
import Nemeses from "./Nemeses";
import SwimHistory from "./SwimHistory";
import RaceView from "./RaceView";
import { SkeletonText } from "./LoadingSkeleton";
import SelectionDropdown from "./TimesSelectionDropdown";
import selectionStyles from "./TimesSelectionDropdown.module.css";
import FindAthleteDialog from "./FindAthleteDialog";
import IncludeCollege, { useIncludeCollege } from "./IncludeCollege";
import { collegeTeamLabel } from "./college-team-label";
import RaceDate from "./RaceDate";

const MeetAnalysis = dynamic(() => import("./MeetAnalysis"), {
  loading: () => <MyTimesSkeleton view="meet-analysis" full={false} />,
});

const views = {
  highlights: "Highlights",
  "bests-grid": "Bests Grid",
  history: "Swim History",
  race: "Race View",
  "meet-analysis": "Meet Analysis",
};

function timesView(value: string) {
  return Object.hasOwn(views, value)
    ? (value as keyof typeof views)
    : "highlights";
}

export type MyTimesRankingSelection = {
  event: string;
  course: string;
  gender: string;
  ageGroup: string;
};

const defaultFilters = {
  course: "ALL",
  mode: "all",
  age: "",
  startYear: "",
  endYear: "",
};

function swimAgeGroup(age: number | null | undefined) {
  const group = ageGroups.find(
    ([, , min, max]) => age != null && age >= min && age <= max,
  );
  return group?.[1] ?? "age unavailable";
}

function MyTimesResults({
  preferences,
  standards,
  onRankings,
}: {
  preferences: AccountAthletePreferences;
  standards: ReturnType<typeof useStandards>;
  onRankings: (selection: MyTimesRankingSelection) => void;
}) {
  const cardId = useId();
  const [selectedView, setView] = useTimesSelection("myView", "highlights");
  const view = timesView(selectedView);
  const [athleteId, setAthleteId] = useTimesSelection("myAthlete", "");
  const [findAthleteOpen, setFindAthleteOpen] = useState(false);
  const athleteTrigger = useRef<HTMLButtonElement>(null);
  const [filters, setFilters] = useTimesSelection("myFilters", defaultFilters);
  const includeCollege = useIncludeCollege();
  const athletes = [
    ...(preferences.primaryAthlete ? [preferences.primaryAthlete] : []),
    ...preferences.favoriteAthletes.filter(
      (athlete) => athlete.id !== preferences.primaryAthlete?.id,
    ),
  ];
  const followed = athletes.find((item) => item.id === athleteId);
  const [sharedAthlete, setSharedAthlete] = useState<{
    id: string;
    athlete: AccountAthlete | null;
    failed: boolean;
  } | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const needsLookup = Boolean(athleteId && !followed);
  const resolved = sharedAthlete?.id === athleteId ? sharedAthlete : null;
  const lookupResolved = resolved !== null;
  useEffect(() => {
    if (!needsLookup || lookupResolved) return;
    const controller = new AbortController();
    void loadAccountAthlete(athleteId, controller.signal).then(
      (athlete) => {
        if (!controller.signal.aborted)
          setSharedAthlete({ id: athleteId, athlete, failed: false });
      },
      () => {
        if (!controller.signal.aborted)
          setSharedAthlete({ id: athleteId, athlete: null, failed: true });
      },
    );
    return () => controller.abort();
  }, [athleteId, needsLookup, lookupAttempt, lookupResolved]);
  const athlete = athleteId ? (followed ?? resolved?.athlete) : athletes[0];
  if (needsLookup && resolved?.athlete) athletes.push(resolved.athlete);
  const course =
    (["ALL", "SCY", "LCM", "SCM"] as const).find(
      (candidate) => candidate === filters.course,
    ) ?? "ALL";
  const mode = ["all", "age", "years"].includes(filters.mode)
    ? filters.mode
    : "all";
  const showBests = view === "highlights" || view === "bests-grid";
  const overviews = useBestsCourses(athlete?.id, course, showBests);
  const details = overviews.flatMap((query) =>
    query.details ? [query.details] : [],
  );
  const ages = [...new Set(details.flatMap((detail) => detail.ages))].sort(
    (a, b) => a - b,
  );
  const years = [...new Set(details.flatMap((detail) => detail.years))].sort();
  const latestRecordedAge = Math.max(
    -1,
    ...details.flatMap((detail) =>
      detail.latestAge == null ? [] : [detail.latestAge],
    ),
  );
  const fallbackAge = /^\d{1,3}$/.test(filters.age)
    ? Number(filters.age)
    : latestRecordedAge >= 0
      ? latestRecordedAge
      : (ages.at(-1) ?? -1);
  const age = ageGroups.some(([key]) => key === filters.age)
    ? filters.age
    : (ageGroups.find(
        ([, , min, max]) => fallbackAge >= min && fallbackAge <= max,
      )?.[0] ?? "11-12");
  const startYear = years.includes(filters.startYear)
    ? filters.startYear
    : (years[0] ?? "");
  const endYear = years.includes(filters.endYear)
    ? filters.endYear
    : (years.at(-1) ?? "");
  const invalidYears = mode === "years" && startYear > endYear;
  const unavailableFilter = mode === "years" && !years.length;
  const filtered = useBestsCourses(
    athlete?.id,
    course,
    showBests &&
      mode !== "all" &&
      details.length === overviews.length &&
      !invalidYears &&
      !unavailableFilter,
    mode === "age" ? { ageGroup: age } : { startYear, endYear },
    true,
  );
  const activeQueries = mode === "all" ? overviews : filtered;
  const failedQuery = [...overviews, ...activeQueries].find(
    (query) => query.error,
  );
  const loading = [...overviews, ...activeQueries].some(
    (query) => query.loading,
  );
  const highlightsLoading =
    view === "highlights" && standards.loading && !standards.sets.length;
  const eventsByCourse = activeQueries.map((query) => ({
    course: query.course,
    events:
      query.details?.events
        .filter((event) => !event.event.startsWith("25_"))
        .map((event) => ({ ...event, course: query.course })) ?? [],
  }));
  const events = eventsByCourse.flatMap((group) => group.events);
  const bestCount = events?.filter((event) => event.race !== null).length ?? 0;
  const eventRanks = new Map(
    (view === "bests-grid" ? events : []).map((event) => [
      `${event.course}:${event.event}`,
      event.race ? motivationalRankForRace(event.race, standards.sets) : null,
    ]),
  );
  function openRankings(event: MyTimesEvent) {
    const race = event.race;
    const fallbackAge = race?.ageAtSwim;
    onRankings({
      event: event.event,
      course:
        race?.course || ("course" in event ? String(event.course) : course),
      gender: event.rankGender || race?.gender || "",
      ageGroup:
        event.rankAgeGroup ||
        ageGroups.find(
          ([, , min, max]) =>
            fallbackAge != null && fallbackAge >= min && fallbackAge <= max,
        )?.[0] ||
        "",
    });
  }

  function selectAthlete(item: AccountAthlete) {
    setSharedAthlete({ id: item.id, athlete: item, failed: false });
    setAthleteId(item.id);
    setFilters({ ...defaultFilters, course });
  }

  function closeAthleteSearch() {
    setFindAthleteOpen(false);
    requestAnimationFrame(() => athleteTrigger.current?.focus());
  }

  const athleteSearch = findAthleteOpen && (
    <FindAthleteDialog
      onClose={closeAthleteSearch}
      onSelect={(item) => {
        selectAthlete(item);
        closeAthleteSearch();
      }}
    />
  );

  if (needsLookup && !resolved) return <MyTimesLoading />;
  if (needsLookup && !athlete)
    return (
      <p className={s.notice} role={resolved?.failed ? "alert" : "status"}>
        {resolved?.failed
          ? "This swimmer’s profile couldn’t be loaded."
          : "This swimmer’s profile is unavailable."}{" "}
        {resolved?.failed && (
          <button
            type="button"
            className={times.link}
            onClick={() => {
              setSharedAthlete(null);
              setLookupAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        )}
      </p>
    );

  if (!athlete)
    return (
      <div className={s.empty}>
        <UserRound size={28} aria-hidden="true" />
        <h2>Make these times yours</h2>
        <p>
          Choose a Primary Athlete or add Favorite Athletes in your account to
          see their times here.
        </p>
        <Link href="/tools" className={s.accountLink}>
          Choose your athletes <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
        <button
          ref={athleteTrigger}
          type="button"
          className={s.accountLink}
          aria-haspopup="dialog"
          onClick={() => setFindAthleteOpen(true)}
        >
          Find athlete <Search size={16} aria-hidden="true" />
        </button>
        {athleteSearch}
      </div>
    );

  return (
    <section
      className={s.results}
      aria-label="Athlete times"
      aria-busy={loading || highlightsLoading}
    >
      <section
        className={`${selectionStyles.filterPanel} ${s.filters}`}
        aria-label="Times filters"
      >
        <SelectionDropdown label="View" selection={views[view]}>
          {(close) =>
            Object.entries(views).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => {
                  setView(key);
                  close();
                }}
              >
                {label}
              </button>
            ))
          }
        </SelectionDropdown>
        <SelectionDropdown
          label="Athlete"
          selection={athlete.name}
          triggerRef={athleteTrigger}
        >
          {(close) => (
            <>
              {athletes.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={athlete.id === item.id}
                  onClick={() => {
                    selectAthlete(item);
                    close();
                  }}
                >
                  {item.name}
                </button>
              ))}
              <Link href="/tools" className={s.athleteAction}>
                Manage athletes <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
              <button
                type="button"
                className={s.athleteAction}
                aria-haspopup="dialog"
                onClick={() => {
                  close();
                  setFindAthleteOpen(true);
                }}
              >
                Find athlete <Search size={15} aria-hidden="true" />
              </button>
            </>
          )}
        </SelectionDropdown>
        {view !== "meet-analysis" && (
          <SelectionDropdown label="Course" selection={courseNames[course]}>
            {(close) =>
              [
                ["ALL", "All"],
                ["SCY", "Short Course Yards"],
                ["LCM", "Long Course Meters"],
                ["SCM", "Short Course Meters"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={course === key}
                  onClick={() => {
                    setFilters((current) => ({ ...current, course: key }));
                    close();
                  }}
                >
                  {label}
                </button>
              ))
            }
          </SelectionDropdown>
        )}
        {showBests && (
          <>
            <SelectionDropdown
              label="Best times from"
              selection={
                { all: "All-Time", age: "Age Range", years: "Year Range" }[
                  mode
                ]!
              }
            >
              {(close) =>
                [
                  ["all", "All-Time"],
                  ["age", "Age Range"],
                  ["years", "Year Range"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={mode === key}
                    onClick={() => {
                      setFilters({
                        ...filters,
                        mode: key,
                        age,
                        startYear,
                        endYear,
                      });
                      close();
                    }}
                  >
                    {label}
                  </button>
                ))
              }
            </SelectionDropdown>
            {mode === "age" && (
              <SelectionDropdown
                label="Age Range"
                selection={ageGroups.find(([key]) => key === age)?.[1] ?? age}
              >
                {(close) =>
                  ageGroups.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={age === key}
                      onClick={() => {
                        setFilters((current) => ({ ...current, age: key }));
                        close();
                      }}
                    >
                      {label}
                    </button>
                  ))
                }
              </SelectionDropdown>
            )}
            {mode === "years" && (
              <SelectionDropdown
                label="Year Range"
                selection={
                  startYear === endYear
                    ? startYear || "No recorded years"
                    : `${startYear}–${endYear}`
                }
              >
                {() => (
                  <div className={s.yearRange}>
                    {[
                      ["startYear", "Start year", startYear],
                      ["endYear", "End year", endYear],
                    ].map(([key, label, value]) => (
                      <div key={key} className={times.field}>
                        <label htmlFor={`${cardId}-${key}`}>{label}</label>
                        <select
                          id={`${cardId}-${key}`}
                          value={value}
                          disabled={!years.length}
                          onChange={(event) => {
                            const value = event.target.value;
                            setFilters((current) => ({
                              ...current,
                              [key]: value,
                            }));
                          }}
                        >
                          {!years.length && (
                            <option value="">No recorded years</option>
                          )}
                          {years.map((year) => (
                            <option key={year}>{year}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </SelectionDropdown>
            )}
          </>
        )}
        {view !== "meet-analysis" && (
          <span className={s.collegeFilter}>
            <IncludeCollege />
          </span>
        )}
        {showBests && invalidYears && (
          <p className={s.filterNotice} role="alert">
            Start year must be earlier than or equal to end year.
          </p>
        )}
      </section>
      {athleteSearch}
      {view === "meet-analysis" ? (
        <MeetAnalysis
          key={athlete.id}
          athlete={athlete}
          standards={standards}
        />
      ) : view === "history" ? (
        <SwimHistory
          key={`${athlete.id}-${course}-${includeCollege}`}
          athleteId={athlete.id}
          athleteName={athlete.name}
          course={course}
        />
      ) : view === "race" ? (
        <RaceView
          key={`${athlete.id}-${course}`}
          athleteId={athlete.id}
          athleteName={athlete.name}
          course={course}
        />
      ) : (
        <>
          {failedQuery?.error && (
            <p role="alert" className={s.notice}>
              {failedQuery.error}{" "}
              <button
                type="button"
                className={times.link}
                onClick={failedQuery.retry}
              >
                Try again
              </button>
            </p>
          )}
          {(loading || highlightsLoading) && (
            <MyTimesSkeleton
              view={view}
              course={course}
              events={
                course === "ALL"
                  ? undefined
                  : (details[0]?.events ??
                    (overviews[0]?.placeholderData?.myTimes?.period === "all" &&
                    overviews[0].placeholderData.myTimes.athleteId ===
                      athlete.id
                      ? overviews[0].placeholderData.myTimes.events
                      : undefined))
              }
              full={false}
            />
          )}
          {!loading &&
            !highlightsLoading &&
            !failedQuery?.error &&
            !invalidYears &&
            (unavailableFilter ? (
              <p role="status" className={s.notice}>
                No recorded years are available for this athlete and course.
              </p>
            ) : events.length === 0 && view !== "bests-grid" ? (
              <p role="status" className={s.notice}>
                No eligible individual times are available for {athlete.name} in{" "}
                {course === "ALL" ? "any course" : course} yet.
              </p>
            ) : (
              events && (
                <>
                  {bestCount === 0 && (
                    <p role="status" className={s.notice}>
                      No times match these filters.
                    </p>
                  )}
                  {view === "highlights" ? (
                    <TimesHighlights
                      events={events}
                      sets={standards.sets}
                      onRankings={openRankings}
                      onBestsGrid={() => setView("bests-grid")}
                    />
                  ) : (
                    <div className={s.courseGrids}>
                      {eventsByCourse.map(
                        ({ course: gridCourse, events: courseEvents }) => (
                          <section
                            key={gridCourse}
                            className={s.courseGrid}
                            aria-label={`${courseNames[gridCourse]} best times`}
                          >
                            {course === "ALL" && (
                              <h2 className={s.courseHeading}>
                                {courseNames[gridCourse]}{" "}
                                <span>{gridCourse}</span>
                              </h2>
                            )}
                            {courseEvents.length === 0 && (
                              <p className={s.notice}>
                                No times in this course for this selection.
                              </p>
                            )}
                            <div className={grid.grid}>
                              {strokeColumns.map(([stroke, heading, title]) => {
                                const cards = courseEvents
                                  .filter(
                                    (event) =>
                                      eventColumn(event.event) === stroke,
                                  )
                                  .sort((a, b) =>
                                    compareEvents(a.event, b.event),
                                  );
                                return (
                                  <section
                                    className={grid.column}
                                    key={stroke}
                                    aria-label={
                                      course === "ALL"
                                        ? `${title} · ${gridCourse}`
                                        : title
                                    }
                                  >
                                    {course === "ALL" ? (
                                      <h3 title={title}>{heading}</h3>
                                    ) : (
                                      <h2 title={title}>{heading}</h2>
                                    )}
                                    {cards.length === 0 && (
                                      <p className={s.noEvents}>No events</p>
                                    )}
                                    {cards.map((event) => {
                                      const school = collegeTeamLabel(
                                        event.race,
                                      );
                                      const rank = eventRanks.get(
                                        `${gridCourse}:${event.event}`,
                                      );
                                      return (
                                        <button
                                          type="button"
                                          key={event.event}
                                          className={`${grid.chip} ${s.card}`}
                                          data-rank={rank?.rank.tier}
                                          aria-label={`View ${eventLabel(event.event)}${course === "ALL" ? ` ${gridCourse}` : ""} rankings`}
                                          aria-describedby={[
                                            `${cardId}-${gridCourse}-${event.event}-time`,
                                            `${cardId}-${gridCourse}-${event.event}-date`,
                                            `${cardId}-${gridCourse}-${event.event}-rank`,
                                            ...(rank
                                              ? [
                                                  `${cardId}-${gridCourse}-${event.event}-motivational`,
                                                ]
                                              : []),
                                          ].join(" ")}
                                          onClick={() => openRankings(event)}
                                        >
                                          <span className={s.cardHeader}>
                                            <span className={s.cardHeading}>
                                              <span className={grid.distance}>
                                                {event.event.split("_")[0]}{" "}
                                                {stroke === "DST"
                                                  ? "Free"
                                                  : heading}
                                              </span>
                                            </span>
                                            {(rank ||
                                              (standards.loading &&
                                                !standards.sets.length)) && (
                                              <span className={s.rankIcon}>
                                                {standards.loading &&
                                                !standards.sets.length ? (
                                                  <SkeletonText
                                                    width="100%"
                                                    height="100%"
                                                  />
                                                ) : (
                                                  rank && (
                                                    <>
                                                      <MotivationalRankIcon
                                                        tier={rank.rank.tier}
                                                        size={28}
                                                      />
                                                      <span
                                                        className="sr-only"
                                                        id={`${cardId}-${gridCourse}-${event.event}-motivational`}
                                                      >
                                                        {rank.rank.name} rank:{" "}
                                                        {rank.rank.tier}{" "}
                                                        motivational standard
                                                      </span>
                                                    </>
                                                  )
                                                )}
                                              </span>
                                            )}
                                          </span>
                                          <strong
                                            id={`${cardId}-${gridCourse}-${event.event}-time`}
                                          >
                                            <span className="sr-only">
                                              {event.race
                                                ? "Best time: "
                                                : "No time in this selection: "}
                                            </span>
                                            {event.race
                                              ? formatSwimTime(event.race.time)
                                              : "—"}
                                          </strong>
                                          <span
                                            className={s.raceDate}
                                            id={`${cardId}-${gridCourse}-${event.event}-date`}
                                          >
                                            {event.race ? (
                                              <>
                                                <RaceDate
                                                  race={event.race}
                                                  compact
                                                />{" "}
                                                <span className={s.swimAge}>
                                                  (
                                                  {swimAgeGroup(
                                                    event.race.ageAtSwim,
                                                  )}
                                                  )
                                                </span>
                                                {school && (
                                                  <span
                                                    className={s.collegeTeam}
                                                  >
                                                    {school}
                                                  </span>
                                                )}
                                              </>
                                            ) : (
                                              "No time in this selection"
                                            )}
                                          </span>
                                          <span
                                            className={s.teamRank}
                                            id={`${cardId}-${gridCourse}-${event.event}-rank`}
                                          >
                                            {event.allTimeRank !== null ? (
                                              <>Rank #{event.allTimeRank}</>
                                            ) : (
                                              <>
                                                {event.race?.ageAtSwim != null
                                                  ? "No all-time rank"
                                                  : "Age unavailable"}
                                              </>
                                            )}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </section>
                                );
                              })}
                            </div>
                          </section>
                        ),
                      )}
                    </div>
                  )}
                </>
              )
            ))}
          {standards.error && (
            <p className={s.notice} role="alert">
              Motivational ranks are temporarily unavailable.{" "}
              <button
                type="button"
                className={times.link}
                onClick={standards.retry}
              >
                Retry standards
              </button>
            </p>
          )}
          <p className={s.explainer}>
            Team ranks compare the displayed time with each swimmer’s all-time
            best in that swim’s age group. Select a card for all-time rankings
            of swimmers in the same age group, gender, event, and course. Icons
            use the USA Swimming standard in effect on the displayed swim’s
            date.
          </p>
          {view === "highlights" && !loading && !highlightsLoading && (
            <Nemeses athleteId={athlete.id} course={course} />
          )}
        </>
      )}
    </section>
  );
}

function MyTimesLoading() {
  const [view] = useTimesSelection("myView", "highlights");
  const [filters] = useTimesSelection("myFilters", defaultFilters);
  return (
    <MyTimesSkeleton
      course={
        ["ALL", "SCY", "LCM", "SCM"].includes(filters.course)
          ? filters.course
          : "SCY"
      }
      view={timesView(view)}
    />
  );
}

function FollowedAthletes({
  userId,
  ...props
}: { userId: string } & Omit<
  Parameters<typeof MyTimesResults>[0],
  "preferences"
>) {
  const [preferences, setPreferences] = useState<
    AccountAthletePreferences | undefined
  >(() => cachedAccountAthletes(userId));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let version = 0;
    const refresh = () => {
      const request = ++version;
      void loadAccountAthletes(userId)
        .then((result) => {
          if (active && request === version) {
            setPreferences(result);
            setFailed(false);
          }
        })
        .catch(() => {
          if (active && request === version) setFailed(true);
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener(accountAthletesChangedEvent, refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener(accountAthletesChangedEvent, refresh);
    };
  }, [userId, attempt]);
  if (failed)
    return (
      <p role="alert" className={s.notice}>
        Your followed athletes couldn’t be loaded.{" "}
        <button
          type="button"
          className={times.link}
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          Try again
        </button>
      </p>
    );
  if (!preferences)
    return (
      <div aria-busy="true">
        <MyTimesLoading />
      </div>
    );
  return <MyTimesResults preferences={preferences} {...props} />;
}

export default function MyTimes(
  props: Omit<Parameters<typeof MyTimesResults>[0], "preferences">,
) {
  const { user, loading } = useAuth();
  return (
    <section
      className={`${grid.page} ${s.page}`}
      aria-label="Times"
      aria-busy={loading || undefined}
    >
      {loading ? (
        <MyTimesLoading />
      ) : !user ? (
        <p className={s.notice}>
          <Link href="/login">Sign in</Link> to see the athletes you follow.
        </p>
      ) : hasBackendConfiguration ? (
        <FollowedAthletes key={user.uid} userId={user.uid} {...props} />
      ) : (
        <p className={s.notice}>
          Your times are unavailable while the database is disconnected.
        </p>
      )}
    </section>
  );
}
