"use client";

import { ArrowRight, ArrowUpRight, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CollegeSwimmer } from "@/data/college-swimmers";
import {
  bestTimes,
  eventLabel,
  rounds,
} from "@/features/swimming/domain/times";
import { timesUrl } from "@/features/swimming/domain/times-query";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { useTimes } from "./use-times";
import RaceDate from "./RaceDate";
import s from "./CollegePage.module.css";

type School = CollegeSwimmer["teams"][number] & {
  name: string;
  colors: readonly [string, string];
};
type Results = { athleteId: string; count: number };
type Swimmer = Pick<CollegeSwimmer, "name" | "alias"> & {
  teams: School[];
  results?: Results;
};

function CollegeTimes({
  name,
  athleteId,
  onClose,
}: {
  name: string;
  athleteId: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [event, setEvent] = useState("");
  const [bests, setBests] = useState(false);
  const { data, loading, error, retry } = useTimes(
    timesUrl("college", { athleteId }),
  );
  const all = data?.races ?? [];
  const events = [...new Set(all.map((r) => r.event))].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
  const fastest = new Set(bestTimes(all).map((r) => r.id));
  const rows = all.filter(
    (r) => (!event || r.event === event) && (!bests || fastest.has(r.id)),
  );
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby="college-swimmer"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={s.dialogBody}>
        <header>
          <div>
            <h2 id="college-swimmer">{name}</h2>
            <p>College times · Short course yards</p>
          </div>
          <button
            type="button"
            aria-label="Close college times"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        {loading && <p role="status">Loading college swims…</p>}
        {error && (
          <p role="alert">
            {error}{" "}
            <button type="button" onClick={retry}>
              Retry
            </button>
          </p>
        )}
        {data && (
          <>
            <div className={s.controls}>
              <select
                aria-label="College event"
                value={event}
                onChange={(e) => setEvent(e.target.value)}
              >
                <option value="">All events</option>
                {events.map((key) => (
                  <option key={key} value={key}>
                    {eventLabel(key)}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={bests}
                  onChange={(e) => setBests(e.target.checked)}
                />{" "}
                Bests only
              </label>
            </div>
            <div className={s.list} key={event + bests}>
              {rows.map((race) => (
                <article key={race.id}>
                  <div>
                    <strong>{eventLabel(race.event)}</strong>
                    {fastest.has(race.id) && <small>Best</small>}
                  </div>
                  <strong className={s.time}>
                    {formatSwimTime(race.time)}
                  </strong>
                  <p>
                    {race.teamName} · <RaceDate race={race} />
                  </p>
                  <p>
                    {race.meet}
                    {race.round && " · " + rounds[race.round]}{" "}
                    <a
                      href={race.collegeSource}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Results <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  </p>
                </article>
              ))}
            </div>
            <p role="status">
              {rows.length} of {all.length} recorded swims · Partial history
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}

function SchoolLink({ team }: { team: School }) {
  const [field, stripe] = team.colors;
  return (
    <a href={team.source} target="_blank" rel="noopener noreferrer">
      <svg width="20" height="24" viewBox="0 0 20 24" aria-hidden="true">
        <path fill={field} d="M1 1h18v16L10 23 1 17Z" />
        <path fill={stripe} d="M1 12l9 6 9-6v3l-9 6-9-6Z" />
        <path fill={stripe} d="M1 3h18v2H1z" />
        <path fill="white" opacity=".12" d="M1 1h9v22l-9-6Z" />
      </svg>
      <span>
        {team.name} {team.club && <small>Club</small>}
      </span>
      <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  );
}

export default function CollegePage({ swimmers }: { swimmers: Swimmer[] }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<(Results & { name: string }) | null>(
    null,
  );
  const query = search.trim().toLowerCase();
  const schoolCount = new Set(
    swimmers.flatMap((swimmer) => swimmer.teams.map((team) => team.college)),
  ).size;
  const matches = swimmers.filter(
    ({ name, alias, teams }) =>
      name.toLowerCase().includes(query) ||
      alias?.toLowerCase().includes(query) ||
      teams.some(
        ({ college, name }) =>
          college.toLowerCase() === query || name.toLowerCase().includes(query),
      ),
  );

  return (
    <main className={s.page} aria-labelledby="college-heading">
      <header className={s.heading}>
        <div>
          <h1 id="college-heading">College</h1>
          <p role="status">
            {query
              ? `${matches.length} of ${swimmers.length} swimmers`
              : `${swimmers.length} Velocity swimmers · ${schoolCount} schools`}
          </p>
        </div>
        <label className={s.search}>
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search by swimmer or school"
            placeholder="Search by swimmer or school"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </header>
      {matches.length === 0 ? (
        <p className={s.empty}>
          No matches. Try a different swimmer or school.
        </p>
      ) : (
        <ul className={s.grid}>
          {matches.map(({ name, teams, results }) => (
            <li key={name} className={s.card}>
              <h2>{name}</h2>
              {teams.map((team) => (
                <SchoolLink key={team.college} team={team} />
              ))}
              {results ? (
                <button
                  type="button"
                  className={s.swims}
                  aria-haspopup="dialog"
                  onClick={() => setSelected({ name, ...results })}
                >
                  <span>
                    {results.count} college{" "}
                    {results.count === 1 ? "swim" : "swims"}{" "}
                    <span className="sr-only">for {name}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              ) : (
                <p className={s.swims}>Times unavailable</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <CollegeTimes {...selected} onClose={() => setSelected(null)} />
      )}
    </main>
  );
}
