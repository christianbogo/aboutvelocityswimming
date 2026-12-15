"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import IncludeCollege, { useIncludeCollege } from "@/components/collection/IncludeCollege";
import { RecordsBoard } from "@/components/collection/TeamRecords";
import SelectionDropdown from "@/components/collection/TimesSelectionDropdown";
import selectionStyles from "@/components/collection/TimesSelectionDropdown.module.css";
import { mastersRecordGroups } from "@/features/swimming/domain/masters-records";
import { recordCourses } from "@/features/swimming/domain/times";
import type { PublicRecordsData, RecordsSelection } from "@/lib/records/types";
import {
  mastersGroupBoard,
  mastersGroupLabel,
  mastersRecordGroups as mastersGroups,
  normalizeMastersGroup,
} from "@/lib/records/masters-groups";
import {
  clubRecordAgeGroups,
  defaultRecordsSelection,
  normalizeRecordsSelection,
  readRecordsLocation,
  writeRecordsLocation,
  type RecordsView,
} from "@/lib/records/url-state";
import RecordsHallOfFame from "./RecordsHallOfFame";
import PublicRecordsSkeleton from "./PublicRecordsSkeleton";
import s from "./PublicRecords.module.css";

type Program = "club" | "masters";

const subscribeHydration = () => () => {};

function RecordFilter<T extends string>({
  label,
  value,
  options,
  onChange,
  displayValue,
  disabled = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  displayValue?: string;
  disabled?: boolean;
}) {
  return (
    <SelectionDropdown
      label={label}
      selection={displayValue ?? options.find(([key]) => key === value)?.[1] ?? value}
      disabled={disabled}
    >
      {(close) => options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => {
            onChange(key);
            close();
          }}
        >
          {text}
        </button>
      ))}
    </SelectionDropdown>
  );
}

export default function PublicRecords({
  records: snapshot,
}: {
  records: PublicRecordsData;
}) {
  const params = useSearchParams();
  const { view, selection } = readRecordsLocation(params, snapshot);
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const includeCollege = useIncludeCollege() && view !== "masters";
  const records = useMemo(() => {
    const club = snapshot.club;
    if (!includeCollege || !club?.college) return snapshot;
    return {
      ...snapshot,
      club: {
        ...club,
        races: [...club.races, ...club.college.races],
        records: { ...club.records, ...club.college.records },
        hallOfFame: club.college.hallOfFame,
      },
    };
  }, [includeCollege, snapshot]);
  const hallOfFame = view === "hall-of-fame";
  const program = view === "masters" ? "masters" : "club";
  const [selections, setSelections] = useState<
    Record<Program, RecordsSelection>
  >(() => ({
    club: defaultRecordsSelection("club"),
    masters: defaultRecordsSelection("masters"),
  }));
  const masters = program === "masters";
  // The preference is browser-local. Keep the requested skeleton until we
  // can select the right holders, but only on boards where they could differ.
  if (!hydrated && !masters && snapshot.club?.college && (
    hallOfFame || Object.keys(snapshot.club.college.records).some((slot) =>
      slot.startsWith(`${selection.course}:${selection.ageGroup}:`))
  )) return <PublicRecordsSkeleton location={{ view, selection }} />;

  const mastersGroup = normalizeMastersGroup(selection.mastersGroup);
  const board = masters ? mastersGroupBoard(records, mastersGroup) : records.club;
  const disabled = hallOfFame || !board;
  const courses = masters
    ? recordCourses
    : recordCourses.filter(([course]) => course !== "SCM");
  const groups: [string, string][] = masters
    ? mastersRecordGroups(selection.course, selection.relay, board?.records ?? {}).map((group) => [group, group])
    : clubRecordAgeGroups.map(([key, label]) => [
        key,
        key === "8&U" ? "8 & under" : key === "19&O" ? "19 & over" : label,
      ]);
  const names = new Map(
    (board?.races ?? []).map((race) => [
      race.athleteId,
      race.athleteName || race.athleteId,
    ]),
  );

  function navigate(nextView: RecordsView, nextSelection: RecordsSelection) {
    const url = new URL(window.location.href);
    url.search = writeRecordsLocation(url.searchParams, nextView, nextSelection).toString();
    if (url.href !== window.location.href) {
      // Native history updates useSearchParams without a server navigation.
      window.history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  function updateView(nextView: RecordsView) {
    if (nextView === view) return;
    if (!hallOfFame) setSelections((previous) => ({ ...previous, [program]: selection }));
    const nextSelection = nextView === "hall-of-fame"
      ? selection
      : normalizeRecordsSelection(nextView, selections[nextView], (nextView === "masters"
        ? mastersGroupBoard(records, normalizeMastersGroup(selections.masters.mastersGroup))
        : records.club)?.records);
    navigate(nextView, nextSelection);
  }

  function updateSelection(update: Partial<RecordsSelection>) {
    // Group selection stays available when an individual board failed to load.
    if (disabled && update.mastersGroup === undefined) return;
    const nextBoard = masters
      ? mastersGroupBoard(records, normalizeMastersGroup(update.mastersGroup ?? mastersGroup))
      : records.club;
    const next = normalizeRecordsSelection(program, { ...selection, ...update }, nextBoard?.records);
    setSelections((previous) => ({ ...previous, [program]: next }));
    navigate(view, next);
  }

  return (
    <div className={s.content} data-public-records="">
      <section
        className={`${selectionStyles.filterPanel} ${s.filters} ${masters ? s.mastersFilters : ""}`}
        aria-label="Records filters"
      >
        <RecordFilter
          label="View"
          value={view}
          options={[["club", "USA Swimming"], ["masters", "US Masters"], ["hall-of-fame", "Hall of Fame"]]}
          onChange={updateView}
        />
        {masters && (
          <RecordFilter
            label="Masters group"
            value={mastersGroup}
            options={mastersGroups}
            onChange={(mastersGroup) => updateSelection({ mastersGroup })}
          />
        )}
        <RecordFilter
          label="Course"
          value={selection.course}
          displayValue={hallOfFame ? "All courses" : selection.course}
          options={courses}
          disabled={disabled}
          onChange={(course) => updateSelection({ course })}
        />
        <RecordFilter
          label={masters && selection.relay ? "Relay age group" : "Age group"}
          value={selection.ageGroup}
          displayValue={hallOfFame ? "All ages" : undefined}
          options={groups}
          disabled={disabled}
          onChange={(ageGroup) => updateSelection({ ageGroup })}
        />
        <RecordFilter
          label="Record type"
          value={selection.mixed ? "mixed" : selection.relay ? "relay" : "individual"}
          displayValue={!masters ? "All records" : undefined}
          options={[["individual", "Individual"], ["relay", "Relays"], ["mixed", "Mixed relays"]]}
          disabled={disabled || !masters}
          onChange={(type) => updateSelection({ relay: type !== "individual", mixed: type === "mixed" })}
        />
        <div className={s.genderFilter}>
          <RecordFilter
            label="Gender"
            value={selection.mobileGender}
            displayValue={hallOfFame ? "Women & men" : selection.mixed ? "Mixed" : undefined}
            options={[["F", masters ? "Women" : "Girls"], ["M", masters ? "Men" : "Boys"]]}
            disabled={disabled || selection.mixed}
            onChange={(mobileGender) => updateSelection({ mobileGender })}
          />
        </div>
        {!masters && (
          <div className={s.collegeFilter}>
            <IncludeCollege />
          </div>
        )}
      </section>
      {includeCollege && board && (
        <p className={s.collegeNote}>
          {hallOfFame
            ? "Only age-group records count toward the USA Swimming totals. Open records are excluded."
            : "Open compares Velocity’s published records with college swims of any age, including those without a reported age."}
        </p>
      )}
      {hallOfFame ? <RecordsHallOfFame records={records} /> : board ? (
        <>
          <RecordsBoard
            publicView
            includeCollege={includeCollege}
            masters={masters}
            mastersGroup={mastersGroup}
            races={board.races}
            recordBoard={board.records}
            updatedAt={board.recordsUpdatedAt}
            names={names}
            selection={selection}
            onSelectionChange={updateSelection}
          />
          {masters && selection.relay && (
            <p className={s.note}>
              {selection.course === "SCY"
                ? "Relay age groups are based on the youngest swimmer."
                : "Relay age groups are based on the swimmers’ combined ages."}
            </p>
          )}
        </>
      ) : (
        <div className={s.message} role="status">
          <h2>
            {masters ? mastersGroupLabel(mastersGroup) : "USA Swimming"} records are temporarily unavailable
          </h2>
          <p>Please try again in a few minutes.</p>
        </div>
      )}
    </div>
  );
}
