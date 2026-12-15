"use client";

import { useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import AthleteDetail from "@/components/coach/AthleteDetail";
import MeetTimeline from "@/components/coach/MeetTimeline";
import { date, sourceLink } from "@/components/coach/presentation";
import coach from "@/components/coach/CoachPage.module.css";
import type { Race } from "@/features/swimming/domain/times";
import { CLOSE_PERCENT } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { coachToday, defaultCoachMeetKey } from "@/lib/coach/timeline";
import type {
  AthleteAssessment,
  EventAssessment,
  MeetDefinition,
} from "@/lib/coach/types";
import type { AccountAthlete } from "@/lib/account-athletes";
import { pastMeetCatalog } from "./meet-performance";
import { assessTimesMeet } from "./meet-qualification";
import PastMeetPerformance from "./PastMeetPerformance";
import { useRaceHistory } from "./use-race-history";
import type { useStandards } from "./use-standards";
import { useTimesSelection } from "./use-times-selection";
import s from "./MeetAnalysis.module.css";

const dates = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function dateRange(start: string, end: string) {
  return dates.formatRange(new Date(start), new Date(end));
}

function outcome(event: EventAssessment) {
  switch (event.status) {
    case "qualified":
    case "eligible":
      return "met";
    case "close":
      return "close";
    case "outside":
      return event.cut ? "outside" : "unknown";
    case "dequalified":
      return "outside";
    case "no-time":
      return "missing";
    default:
      return "unknown";
  }
}

function EventResults({
  meet,
  row,
}: {
  meet: MeetDefinition;
  row: AthleteAssessment;
}) {
  const [filter, setFilter] = useState("all");
  const maximum = meet.rules.qualificationMode === "maximum";
  const provisional = meet.state === "standards-published";
  const labels = {
    all: "All events",
    met: maximum ? "Eligible" : provisional ? "Meets standard" : "Qualified",
    close: "Close",
    outside: maximum
      ? "Dequalified"
      : provisional
        ? "Outside standard"
        : "Not qualified",
    missing: "No time",
    unknown: "Unavailable",
  };
  const events = row.events.filter(
    (event) => event.status !== "age-ineligible",
  );
  const matches = (event: EventAssessment, key: string) =>
    key === "all" ||
    outcome(event) === key ||
    (maximum && key === "met" && event.status === "close");

  if (row.meetExclusion)
    return (
      <AthleteDetail row={row} meet={meet} statusLabel={() => "Ineligible"} />
    );
  if (!events.length)
    return (
      <p className={s.message} role="status">
        This meet has no individual events for this age group.
      </p>
    );

  const shown = events.filter((event) => matches(event, filter));
  return (
    <>
      <div className={s.card}>
        <div
          className={s.filters}
          role="group"
          aria-label="Filter events by status"
        >
          {Object.entries(labels).map(([key, label]) => {
            const count = events.filter((event) => matches(event, key)).length;
            if (!count && (key === "unknown" || key === "missing")) return null;
            return (
              <button
                type="button"
                key={key}
                data-group={key}
                disabled={!count}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label} <strong>{count}</strong>
              </button>
            );
          })}
        </div>
        <AthleteDetail
          row={{ ...row, events: shown }}
          meet={meet}
          statusLabel={(event) => labels[outcome(event)]}
        />
      </div>
      <p className={s.note}>
        {maximum
          ? `A time at or faster than the cut disqualifies the event. Close events are still eligible and within ${CLOSE_PERCENT}% of the cut.`
          : `Close means within ${CLOSE_PERCENT}% over the cut.`}{" "}
        Based on published Velocity SCY and LCM results. Confirm entries with
        your coach.
      </p>
    </>
  );
}

function Qualification({
  meet,
  athlete,
  races,
  today,
}: {
  meet: MeetDefinition;
  athlete: AccountAthlete;
  races: Race[];
  today: string;
}) {
  const [age, setAge] = useState("");
  const initial = useMemo(
    () => assessTimesMeet(meet, athlete, races, today),
    [meet, athlete, races, today],
  );
  const needsAge =
    initial.athlete.gender &&
    initial.athlete.age == null &&
    initial.events.some((event) => event.status === "unknown");
  const ageAtMeet = /^[1-9]\d?$/.test(age) ? Number(age) : undefined;
  const row = ageAtMeet
    ? assessTimesMeet(meet, athlete, races, today, ageAtMeet)
    : initial;
  const { qualificationStart: start, qualificationEnd: end } = meet;
  const window =
    start && end
      ? dateRange(start, end)
      : start
        ? `From ${date(start)}`
        : end
          ? `Through ${date(end)}`
          : "All recorded dates";
  return (
    <>
      <div className={s.criteria}>
        {needsAge && (
          <label className={s.age}>
            Age on {date(meet.startDate)}
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              autoComplete="off"
              placeholder="Age"
              value={age}
              aria-invalid={!!age && !ageAtMeet}
              onChange={(e) => setAge(e.target.value)}
            />
          </label>
        )}
        <p>
          Qualifying swims <strong>{window}</strong>
        </p>
        {row.bonusLimit > 0 && (
          <p>
            Bonus entries <strong>Up to {row.bonusLimit}</strong>
          </p>
        )}
      </div>
      {meet.reportNotice && <p className={s.notice}>{meet.reportNotice}</p>}
      {!races.length ? (
        <p className={s.message} role="status">
          No published individual Velocity results for {athlete.name} yet.
        </p>
      ) : !row.athlete.gender ? (
        <p className={s.message} role="status">
          The available results don’t establish a single competition category
          for {athlete.name}. Check with your coach to confirm the applicable
          cuts.
        </p>
      ) : needsAge && !ageAtMeet ? (
        <p className={s.message} role="status">
          Enter the swimmer’s age on the first day of the meet to compare
          age-group cuts.
        </p>
      ) : (
        <EventResults key={ageAtMeet} meet={meet} row={row} />
      )}
    </>
  );
}

export default function MeetAnalysis({
  athlete,
  standards,
}: {
  athlete: AccountAthlete;
  standards: ReturnType<typeof useStandards>;
}) {
  const [requested, selectMeet] = useTimesSelection("myMeet", "");
  const history = useRaceHistory({ athleteId: athlete.id, course: "ALL" });
  const { races, loaded, total } = history;
  const today = coachToday();
  const pastMeets = useMemo(
    () => pastMeetCatalog(races ?? []).filter((meet) => meet.date <= today),
    [races, today],
  );
  const upcoming = useMemo(
    () => coachMeets.filter((meet) => meet.endDate >= today),
    [today],
  );
  const available =
    upcoming.some((meet) => `report:${meet.id}` === requested) ||
    pastMeets.some((meet) => `past:${meet.id}` === requested);
  const selected =
    available || (!races && requested.startsWith("past:"))
      ? requested
      : defaultCoachMeetKey(upcoming, pastMeets, today);
  const past = pastMeets.find((meet) => `past:${meet.id}` === selected);
  const future = upcoming.find((meet) => `report:${meet.id}` === selected);
  const link = sourceLink(future?.source.url ?? null);

  return (
    <section
      className={`${s.analysis} ${coach.comparisonColors}`}
      aria-label="Meet Analysis"
    >
      <div className={s.timeline}>
        <MeetTimeline
          meets={upcoming}
          pastMeets={pastMeets}
          selectedKey={selected}
          onSelect={selectMeet}
          loading={history.loading}
        />
      </div>
      {requested && !available && races && (
        <p className={s.note} role="status">
          The selected meet isn’t available for {athlete.name}.
        </p>
      )}
      {(past || future) && (
        <header className={s.header}>
          <div>
            <h2>{past?.name ?? future?.name}</h2>
            <p>
              {past
                ? dateRange(past.start, past.date)
                : future && dateRange(future.startDate, future.endDate)}
              {future && ` · ${future.location}`}
            </p>
          </div>
          {link && (
            <a href={link} target="_blank" rel="noreferrer">
              {future?.state === "standards-published"
                ? "Time standards"
                : "Meet announcement"}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </header>
      )}
      {history.error ? (
        <p className={s.message} role="alert">
          {history.error}{" "}
          <button type="button" onClick={history.retry}>
            Try again
          </button>
        </p>
      ) : future?.state === "scheduled" ? (
        <div className={s.message}>
          <p>Qualification standards are pending.</p>
          {future.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      ) : !races ? (
        <p role="status" className={s.message}>
          Loading results for {athlete.name}…
          {total ? ` ${loaded} of ${total}` : ""}
        </p>
      ) : past ? (
        <>
          <PastMeetPerformance
            meet={past}
            races={races}
            sets={standards.sets}
          />
          {standards.error && (
            <p className={s.message} role="alert">
              Motivational ranks are temporarily unavailable.{" "}
              <button type="button" onClick={standards.retry}>
                Retry standards
              </button>
            </p>
          )}
        </>
      ) : future ? (
        <Qualification
          key={selected}
          athlete={athlete}
          races={races}
          meet={future}
          today={today}
        />
      ) : null}
    </section>
  );
}
