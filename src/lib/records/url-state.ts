import { mastersRecordGroups } from "@/features/swimming/domain/masters-records";
import { ageGroups } from "@/features/swimming/domain/times";
import type { PublicRecordsData, RecordProgram, RecordsSelection } from "./types";
import { mastersGroupBoard, normalizeMastersGroup } from "./masters-groups";

export type RecordsView = RecordProgram | "hall-of-fame";

// The public projection already includes Open. Keep it outside the primary
// age groups used for scoring and Hall of Fame credit.
export const clubRecordAgeGroups: typeof ageGroups = [
  ...ageGroups,
  ["Open", "Open", 0, Infinity],
];

export function defaultRecordsSelection(program: RecordProgram): RecordsSelection {
  return {
    course: "SCY",
    ageGroup: program === "masters" ? "18-24" : "13-14",
    mobileGender: "F",
    showAll: false,
    relay: false,
    mixed: false,
    ...(program === "masters" ? { mastersGroup: "vs" as const } : {}),
  };
}

/** Keep URL and in-page changes within the same selectable record categories. */
export function normalizeRecordsSelection(
  program: RecordProgram,
  selection: RecordsSelection,
  boardRecords: Record<string, string[]> = {},
): RecordsSelection {
  const masters = program === "masters";
  const defaults = defaultRecordsSelection(program);
  const course = selection.course === "LCM"
    ? "LCM"
    : masters && selection.course === "SCM" ? "SCM" : "SCY";
  const relay = masters && selection.relay === true;
  const groups = masters
    ? mastersRecordGroups(course, relay, boardRecords)
    : clubRecordAgeGroups.map(([key]) => key);
  return {
    course,
    ageGroup: groups.includes(selection.ageGroup)
      ? selection.ageGroup
      : masters ? groups[0] : defaults.ageGroup,
    mobileGender: selection.mobileGender === "M" ? "M" : "F",
    showAll: false,
    relay,
    mixed: relay && selection.mixed === true,
    ...(masters ? { mastersGroup: normalizeMastersGroup(selection.mastersGroup) } : {}),
  };
}

export function readRecordsLocation(
  params: Pick<URLSearchParams, "get">,
  records: PublicRecordsData,
): { view: RecordsView; selection: RecordsSelection } {
  const requestedView = params.get("view");
  const view: RecordsView = requestedView === "club" || requestedView === "masters" || requestedView === "hall-of-fame"
    ? requestedView
    : params.get("team") === "masters" ? "masters" : "club";
  if (view === "hall-of-fame")
    return { view, selection: defaultRecordsSelection("club") };
  const defaults = defaultRecordsSelection(view);
  const type = params.get("type");
  const mastersGroup = normalizeMastersGroup(params.get("group"));
  return {
    view,
    selection: normalizeRecordsSelection(view, {
      ...defaults,
      course: (params.get("course") ?? defaults.course) as RecordsSelection["course"],
      ageGroup: params.get("age") ?? defaults.ageGroup,
      mobileGender: params.get("gender") === "M" ? "M" : "F",
      relay: type === "relay" || type === "mixed",
      mixed: type === "mixed",
      mastersGroup,
    }, (view === "masters" ? mastersGroupBoard(records, mastersGroup) : records.club)?.records),
  };
}

/** Preserve unrelated query parameters while replacing the complete filter state. */
export function writeRecordsLocation(
  params: URLSearchParams,
  view: RecordsView,
  selection: RecordsSelection,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete("team");
  next.set("view", view);
  for (const key of ["course", "age", "gender", "type", "group"]) next.delete(key);
  if (view !== "hall-of-fame") {
    next.set("course", selection.course);
    next.set("age", selection.ageGroup);
    next.set("gender", selection.mobileGender);
    if (view === "masters") {
      next.set("type", selection.mixed ? "mixed" : selection.relay ? "relay" : "individual");
      next.set("group", normalizeMastersGroup(selection.mastersGroup));
    }
  }
  return next;
}
