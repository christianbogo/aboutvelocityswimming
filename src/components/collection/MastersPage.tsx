"use client";

import { useState } from "react";
import { hasBackendConfiguration } from "@/lib/supabase/client";
import {
  MASTERS_TEAM_ID,
  mastersResultDate,
  mastersUrl,
} from "@/features/swimming/domain/masters-records";
import { eventLabel } from "@/features/swimming/domain/times";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import TeamRecords, {
  TeamRecordsSkeleton,
  type RecordSelection,
} from "./TeamRecords";
import { QueryNotice, TimesConfigurationNotice } from "./TimesNotices";
import { useTimes } from "./use-times";
import RelayLineup from "./RelayLineup";
import s from "./TimesDatabase.module.css";

export function MastersSkeleton() {
  return (
    <main className={s.page}>
      <div className={`${s.content} ${s.recordsContent}`}>
        <TeamRecordsSkeleton masters />
      </div>
    </main>
  );
}

function MastersPerformances({
  selection,
  onBack,
}: {
  selection: RecordSelection;
  onBack: () => void;
}) {
  const query = useTimes(
    hasBackendConfiguration ? mastersUrl(selection) : null,
  );
  // Keep club careers out even if a malformed response contains a club result.
  const races = (query.data?.races ?? []).filter(
    (race) => race.team === MASTERS_TEAM_ID,
  );
  const gender =
    selection.gender === "X"
      ? "Mixed"
      : selection.gender === "F"
        ? "Women"
        : "Men";
  const label = `${gender} ${selection.ageGroup} · ${eventLabel(selection.event)} · ${selection.course}`;
  const ranks = new Map<number, number>();
  races.forEach((race, index) => {
    if (!ranks.has(race.time)) ranks.set(race.time, index + 1);
  });
  return (
    <section aria-label="Masters performances">
      <div className={s.toolbar}>
        <button type="button" className={s.button} onClick={onBack}>
          Back to Masters records
        </button>
        <h2>{label}</h2>
      </div>
      <QueryNotice query={query} />
      {query.loading ? (
        <p role="status">Loading Masters performances…</p>
      ) : (
        query.data && (
          <>
            <p>All performances representing Velocity Swimming Masters (VS).</p>
            {races.length ? (
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <caption className="sr-only">
                    {label} Masters performances, fastest first
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">
                        {selection.relay ? "Relay team" : "Athlete"}
                      </th>
                      <th scope="col">Time</th>
                      <th scope="col">Meet dates</th>
                      <th scope="col">Meet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {races.map((race) => {
                      return (
                        <tr key={race.id}>
                          <td className={s.rank}>{ranks.get(race.time)}</td>
                          <td>
                            {race.relay ? (
                              <RelayLineup race={race} />
                            ) : (
                              race.athleteName || race.athleteId
                            )}
                          </td>
                          <td className={s.time}>
                            {formatSwimTime(race.time)}
                          </td>
                          <td>{mastersResultDate(race)}</td>
                          <td>{race.meet}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No matching Masters performances.</p>
            )}
          </>
        )
      )}
    </section>
  );
}

export default function MastersPage() {
  const [selection, setSelection] = useState<RecordSelection | null>(null);
  const query = useTimes(hasBackendConfiguration ? mastersUrl() : null);
  const data = query.data ?? (query.loading ? query.placeholderData : null);
  const races = data?.races ?? [];
  const names = new Map(
    races.map((race) => [race.athleteId, race.athleteName || race.athleteId]),
  );
  function openPerformances(value: RecordSelection | null) {
    setSelection(value);
    window.scrollTo({ top: 0 });
  }
  return (
    <main className={s.page} data-times-page="" data-masters-page="">
      <div className={`${s.content} ${s.recordsContent}`}>
        <TimesConfigurationNotice />
        <div className={s.workspace}>
          <div className={s.main}>
            {selection ? (
              <MastersPerformances
                selection={selection}
                onBack={() => openPerformances(null)}
              />
            ) : (
              <>
                {query.error && <QueryNotice query={query} />}
                <TeamRecords
                  masters
                  races={races}
                  recordBoard={data?.records}
                  updatedAt={data?.recordsUpdatedAt}
                  ready={Boolean(query.data)}
                  loading={query.loading}
                  names={names}
                  onRecord={openPerformances}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
