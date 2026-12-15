"use client";

import { useId, useMemo, type CSSProperties } from "react";
import { VELOCITY_TEAM } from "@/features/swim-resources/lib/domain/entities";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import {
  ageGroups,
  eventLabel,
  resultName,
  recordCourses,
  recordEvents,
  recordKey,
  relayMemberName,
  type Race,
} from "./times-data";
import {
  mastersRecordGroups,
  mastersRecordEvents,
} from "@/features/swimming/domain/masters-records";
import { mastersGroupIncludesTeam, mastersGroupLabel } from "@/lib/records/masters-groups";
import { clubRecordAgeGroups } from "@/lib/records/url-state";
import type { MastersRecordGroup } from "@/lib/records/types";
import s from "./TeamRecords.module.css";
import loadingStyles from "./TimesLoading.module.css";
import { SkeletonText, SkeletonStatus } from "./LoadingSkeleton";
import { collegeTeamLabel } from "./college-team-label";
import RelayLineup from "./RelayLineup";
import {
  useRecordsSelection,
  type RecordsSelection,
} from "./use-records-selection";

const clubCourses = recordCourses.filter(
  (entry): entry is (typeof recordCourses)[0] | (typeof recordCourses)[1] =>
    entry[0] !== "SCM",
);
const recordGenders = [
  ["F", "Girls"],
  ["M", "Boys"],
] as const;
const emptyRecordBoard: Record<string, string[]> = {};

function shortEventLabel(event: string) {
  return eventLabel(event)
    .replace("Freestyle", "Free")
    .replace("Backstroke", "Back")
    .replace("Breaststroke", "Breast")
    .replace("Butterfly", "Fly")
    .replace(/Individual medley/i, "IM");
}

export interface RecordSelection {
  course: string;
  ageGroup: string;
  event: string;
  gender: string;
  relay?: boolean;
}
function RecordCell({
  holders,
  names,
  selection,
  ageLabel,
  onRecord,
  loading = false,
  masters = false,
}: {
  loading?: boolean;
  masters?: boolean;
  holders: Race[];
  names: Map<string, string>;
  selection: RecordSelection;
  ageLabel: string;
  onRecord?: (selection: RecordSelection) => void;
}) {
  const gender =
    selection.gender === "X"
      ? "mixed"
      : masters
        ? selection.gender === "F"
          ? "women"
          : "men"
        : selection.gender === "F"
          ? "girls"
          : "boys";
  const label = `View ${gender} ${ageLabel} ${selection.course} ${selection.event.replace("_", " ")} rankings`;
  const column =
    selection.gender === "X"
      ? s.mixedColumn
      : selection.gender === "F"
        ? s.girlsColumn
        : s.boysColumn;
  return (
    <td
      className={`${s.recordCell} ${column}`}
      data-relay={selection.relay || undefined}
    >
      <div>
        {loading ? (
          Array.from({ length: Math.max(holders.length, 1) }, (_, index) => (
            <div
              key={index}
              className={`${s.recordBoard} ${s.loadingBoard} ${loadingStyles.pulse}`}
              aria-hidden="true"
            >
              <div className={s.recordName}>
                {selection.relay ? (
                  <div className={s.relayNameSkeleton}>
                    {Array.from({ length: 4 }, (_, leg) => (
                      <span key={leg}>
                        <SkeletonText width="85%" height={13} />
                      </span>
                    ))}
                  </div>
                ) : (
                  <SkeletonText width="85%" height={13} />
                )}
              </div>
              <span className={s.time}>
                <SkeletonText width={64} height={15} />
              </span>
              <span className={s.recordYear}>
                <SkeletonText width={28} height={11} />
              </span>
            </div>
          ))
        ) : holders.length ? (
          holders.map((race) => {
            const year = race.date.slice(0, 4) || "—";
            const name = resultName(race, names);
            const time = formatSwimTime(race.time);
            const contents = (
              <>
                <span className={s.recordName}>
                  <span className={s.fullName}>{name}</span>
                  <span className={s.mobileName}>{relayMemberName(name)}</span>
                </span>
                <span className={s.time}>{time}</span>
                <span className={s.recordYear}>{year}</span>
                {race.resultOrigin === "college" && (
                  <span className={s.collegeTeam}>{collegeTeamLabel(race)}</span>
                )}
              </>
            );
            return race.relay ? (
              <div key={race.id} className={s.recordBoard}>
                <div className={s.recordName}>
                  <RelayLineup race={race} />
                </div>
                {onRecord ? (
                  <button
                    className={s.time}
                    onClick={() => onRecord(selection)}
                    aria-label={label}
                  >
                    {time}
                  </button>
                ) : (
                  <span className={s.time}>{time}</span>
                )}
                <span className={s.recordYear}>{year}</span>
              </div>
            ) : onRecord ? (
              <button
                key={race.id}
                className={s.recordBoard}
                onClick={() => onRecord(selection)}
                aria-label={label}
                title={`${name} · ${time} · ${year}`}
              >
                {contents}
              </button>
            ) : (
              <div key={race.id} className={s.recordBoard}>
                {contents}
              </div>
            );
          })
        ) : selection.relay && onRecord ? (
          <button
            className={`${s.recordBoard} ${s.missing}`}
            onClick={() => onRecord(selection)}
            aria-label={label}
          />
        ) : (
          <div
            className={`${s.recordBoard} ${s.missing}`}
            aria-label="No available record"
          />
        )}
      </div>
    </td>
  );
}

export function TeamRecordsSkeleton({
  masters = false,
}: { masters?: boolean } = {}) {
  return (
    <TeamRecords
      races={[]}
      masters={masters}
      names={new Map()}
      onRecord={() => {}}
      loading
      ready={false}
    />
  );
}
interface TeamRecordsProps {
  masters?: boolean;
  mastersGroup?: MastersRecordGroup;
  races: Race[];
  recordBoard?: Record<string, string[]>;
  updatedAt?: string | null;
  names: Map<string, string>;
  onRecord?: (selection: RecordSelection) => void;
  ready?: boolean;
  loading?: boolean;
}

export default function TeamRecords(props: TeamRecordsProps) {
  const [selection, onSelectionChange] = useRecordsSelection(props.masters);
  return (
    <RecordsBoard
      {...props}
      selection={selection}
      onSelectionChange={onSelectionChange}
    />
  );
}

export function RecordsBoard({
  races,
  recordBoard = emptyRecordBoard,
  updatedAt,
  names,
  onRecord,
  ready = true,
  loading = false,
  masters = false,
  mastersGroup = "vs",
  selection,
  onSelectionChange: updateSelection,
  publicView = false,
  includeCollege = false,
}: TeamRecordsProps & {
  selection: RecordsSelection;
  onSelectionChange: (update: Partial<RecordsSelection>) => void;
  publicView?: boolean;
  includeCollege?: boolean;
}) {
  const prefix = useId().replaceAll(":", "");
  const {
    course: selectedCourse,
    ageGroup: selectedGroup,
    mobileGender,
    showAll,
    relay: relayMode,
    mixed,
  } = selection;
  const visibleCourses = masters ? recordCourses : clubCourses;
  const genders = masters
    ? ([
        ["F", "Women"],
        ["M", "Men"],
      ] as const)
    : recordGenders;
  const teamName = masters ? mastersGroupLabel(mastersGroup) : VELOCITY_TEAM.name;
  const refreshed = updatedAt ? new Date(updatedAt) : null;
  const currentDate = refreshed?.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  });
  const dateValue = refreshed?.toLocaleDateString("en-CA", {
    timeZone: "America/Los_Angeles",
  });
  const visibleRaces = useMemo(
    () =>
      races.filter((race) =>
        masters
          ? mastersGroupIncludesTeam(mastersGroup, race.team) &&
            race.relay === relayMode &&
            (mixed ? race.gender === "X" : race.gender !== "X")
          : (race.team === VELOCITY_TEAM.id || (includeCollege && race.resultOrigin === "college")) &&
            race.course !== "SCM" &&
            (!race.relay || race.gender !== "X"),
      ),
    [races, masters, mastersGroup, relayMode, mixed, includeCollege],
  );
  const records = useMemo(() => {
    const byId = new Map(visibleRaces.map((race) => [race.id, race]));
    return new Map(
      Object.entries(recordBoard)
        .filter(
          ([key]) =>
            masters || (!key.startsWith("SCM:") && !key.endsWith(":X")),
        )
        .map(
          ([key, ids]) =>
            [key, ids.flatMap((id) => byId.get(id) ?? [])] as const,
        )
        .filter(([, holders]) => !masters || holders.length),
    );
  }, [recordBoard, visibleRaces, masters]);
  const clubGroups = (publicView ? clubRecordAgeGroups : ageGroups).map(
    ([key, label, minAge]) =>
      [key, key === "8&U" || key === "19&O" ? key : label, minAge] as const,
  );
  const groupsForCourse = (course: string) =>
    masters
      ? mastersRecordGroups(course, relayMode, recordBoard).map(
          (key) => [key, key, parseInt(key)] as const,
        )
      : clubGroups;
  const events = useMemo(
    () =>
      new Map(
        visibleCourses.map(([course]) => [
          course,
          masters
            ? mastersRecordEvents(course, relayMode, visibleRaces)
            : recordEvents(course, visibleRaces),
        ]),
      ),
    [visibleRaces, visibleCourses, masters, relayMode],
  );
  const anchor = (course: string, group?: string) =>
    `${prefix}-${course}${group ? `-${group.replace(/[^a-z0-9]/gi, "")}` : ""}`;
  return (
    <section
      className={`${s.records} ${masters ? s.masters : ""} ${publicView ? s.publicRecords : ""}`}
      aria-label={masters ? "Masters records" : "Records"}
      aria-busy={loading}
      data-mobile-gender={mobileGender}
      data-mobile-course={selectedCourse}
      data-mixed={(masters && mixed) || undefined}
    >
      {loading && <SkeletonStatus>Loading team records…</SkeletonStatus>}
      {!publicView && (
        <div id={`${prefix}-top`} className={s.controls}>
          {masters && (
            <div
              className={s.kindToggle}
              role="group"
              aria-label="Masters record type"
            >
              {(
                [
                  [false, false, "Individual"],
                  [true, false, "Relays"],
                  [true, true, "Mixed relays"],
                ] as const
              ).map(([relay, mixedMode, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={relayMode === relay && mixed === mixedMode}
                  onClick={() =>
                    updateSelection({ relay, mixed: mixedMode, showAll: false })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <nav className={s.jumpLinks} aria-label="Record sections">
            {visibleCourses.map(([course, label]) => (
              <div
                className={s.jumpRow}
                style={
                  masters
                    ? ({
                        "--record-groups": groupsForCourse(course).length,
                      } as CSSProperties)
                    : undefined
                }
                data-course={course}
                key={course}
                role="group"
                aria-label={`${label} navigation`}
              >
                <button
                  type="button"
                  className={s.courseLink}
                  title={label}
                  aria-label={`${label} records`}
                  aria-pressed={!showAll && selectedCourse === course}
                  onClick={() => updateSelection({ course, showAll: false })}
                >
                  {course}
                </button>
                {groupsForCourse(course).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={`${course} ${text} records`}
                    aria-pressed={
                      !showAll &&
                      selectedCourse === course &&
                      selectedGroup === key
                    }
                    onClick={() =>
                      updateSelection({ course, ageGroup: key, showAll: false })
                    }
                  >
                    {text}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          {!publicView && (
            <div
              className={s.courseToggle}
              role="group"
              aria-label="Record course"
            >
              {visibleCourses.map(([course, label]) => (
                <button
                  key={course}
                  type="button"
                  title={label}
                  aria-pressed={selectedCourse === course}
                  onClick={() => updateSelection({ course, showAll: false })}
                >
                  {course}
                </button>
              ))}
            </div>
          )}
          {(ready || loading) && !mixed && (
            <div
              className={s.genderToggle}
              role="group"
              aria-label="Record gender"
            >
              {genders.map(([gender, label]) => (
                <button
                  key={gender}
                  type="button"
                  aria-pressed={mobileGender === gender}
                  onClick={() => updateSelection({ mobileGender: gender })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {(ready || loading) && (
        <>
          {!loading && ready && !records.size && (
            <p className={s.empty}>
              No eligible {teamName} records in the available results.
            </p>
          )}
          {visibleCourses
            .filter(([course]) => showAll || course === selectedCourse)
            .map(([course]) => (
              <section
                key={course}
                id={anchor(course)}
                className={s.course}
                aria-label={`${course} records`}
              >
                {groupsForCourse(course)
                  .filter(([group]) => showAll || group === selectedGroup)
                  .map(([group, ageLabel, minAge]) => (
                    <section
                      key={group}
                      id={anchor(course, group)}
                      className={s.ageSection}
                      aria-label={`${course} ${ageLabel} records`}
                    >
                      <div
                        className={s.tableWrap}
                        role="region"
                        aria-label={`${course} ${ageLabel} record table`}
                      >
                        <table className={s.table}>
                          <caption>
                            <div className={s.tableHeading}>
                              <span
                                className={s.genderLabel}
                                aria-hidden="true"
                              >
                                {mixed ? "" : genders[0][1]}
                              </span>
                              <div className={s.tableTitle}>
                                {loading ? (
                                  <span
                                    className={`${s.updatedLine} ${loadingStyles.pulse}`}
                                    aria-hidden="true"
                                  >
                                    <SkeletonText width={132} height={12} />
                                  </span>
                                ) : currentDate ? (
                                  <time dateTime={dateValue}>
                                    Updated {currentDate}
                                  </time>
                                ) : (
                                  <span>Updating records</span>
                                )}
                                <h3>
                                  {teamName} · {ageLabel} · {course}
                                  {masters && relayMode ? " · Relays" : ""}
                                </h3>
                              </div>
                              <span
                                className={s.genderLabel}
                                aria-hidden="true"
                              >
                                {mixed ? "Mixed" : genders[1][1]}
                              </span>
                            </div>
                          </caption>
                          {masters && mixed ? (
                            <colgroup>
                              <col className={s.mixedEvent} />
                              <col className={s.mixedColumn} />
                            </colgroup>
                          ) : (
                            <colgroup>
                              <col className={s.mobileEvent} />
                              <col className={s.girlsColumn} />
                              <col className={s.desktopEvent} />
                              <col className={s.boysColumn} />
                            </colgroup>
                          )}
                          <thead className="sr-only">
                            {masters && mixed ? (
                              <tr>
                                <th scope="col">Event</th>
                                <th scope="col">Mixed</th>
                              </tr>
                            ) : (
                              <tr>
                                <th scope="col" className={s.mobileEvent}>
                                  Event
                                </th>
                                <th scope="col" className={s.girlsColumn}>
                                  {mixed ? "" : genders[0][1]}
                                </th>
                                <th scope="col" className={s.desktopEvent}>
                                  Event
                                </th>
                                <th scope="col" className={s.boysColumn}>
                                  {mixed ? "Mixed" : genders[1][1]}
                                </th>
                              </tr>
                            )}
                          </thead>
                          <tbody
                            data-loading-skeleton={
                              loading ? "records" : undefined
                            }
                          >
                            {(events.get(course) ?? [])
                              .filter(
                                (event) =>
                                  masters ||
                                  (!(
                                    course === "SCY" &&
                                    minAge >= 11 &&
                                    event.startsWith("25_")
                                  ) &&
                                    (!event.startsWith("100_") ||
                                      !event.endsWith("-R") ||
                                      (course === "SCY" && group === "8&U"))),
                              )
                              .map((event) => {
                                const label = eventLabel(event);
                                const relay = event.endsWith("-R");
                                if (masters && mixed)
                                  return (
                                    <tr key={event}>
                                      <th
                                        scope="row"
                                        className={`${s.event} ${s.mixedEvent}`}
                                      >
                                        <span>{shortEventLabel(event)}</span>
                                      </th>
                                      <RecordCell
                                        loading={loading}
                                        masters
                                        holders={
                                          records.get(
                                            recordKey(
                                              course,
                                              group,
                                              event,
                                              "X",
                                            ),
                                          ) ?? []
                                        }
                                        names={names}
                                        selection={{
                                          course,
                                          ageGroup: group,
                                          event,
                                          gender: "X",
                                          relay,
                                        }}
                                        ageLabel={ageLabel}
                                        onRecord={onRecord}
                                      />
                                    </tr>
                                  );
                                return (
                                  <tr key={event}>
                                    <th
                                      scope="row"
                                      className={`${s.event} ${s.mobileEvent}`}
                                    >
                                      <span>{shortEventLabel(event)}</span>
                                    </th>
                                    <RecordCell
                                      loading={loading}
                                      masters={masters}
                                      holders={
                                        records.get(
                                          recordKey(course, group, event, "F"),
                                        ) ?? []
                                      }
                                      names={names}
                                      selection={{
                                        course,
                                        ageGroup: group,
                                        event,
                                        gender: "F",
                                        relay,
                                      }}
                                      ageLabel={ageLabel}
                                      onRecord={onRecord}
                                    />
                                    <th
                                      scope="row"
                                      className={`${s.event} ${s.desktopEvent}`}
                                    >
                                      <span>{label}</span>
                                    </th>
                                    <RecordCell
                                      loading={loading}
                                      masters={masters}
                                      holders={
                                        records.get(
                                          recordKey(course, group, event, "M"),
                                        ) ?? []
                                      }
                                      names={names}
                                      selection={{
                                        course,
                                        ageGroup: group,
                                        event,
                                        gender: "M",
                                        relay,
                                      }}
                                      ageLabel={ageLabel}
                                      onRecord={onRecord}
                                    />
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ))}
              </section>
            ))}
        </>
      )}
      {!publicView && (
        <div className={s.footer}>
          <button
            type="button"
            className={s.renderAll}
            aria-pressed={showAll}
            onClick={() => updateSelection({ showAll: true })}
          >
            Render all records
          </button>
        </div>
      )}
    </section>
  );
}
