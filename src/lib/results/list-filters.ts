import type { RecordKind } from "./types";

const raceFilters = [
  "course",
  "gender",
  "stroke",
  "distance",
  "round",
  "status",
  "official",
  "startDate",
  "endDate",
] as const;
const allowedFilters: Record<RecordKind, readonly string[]> = {
  swim: raceFilters,
  relay: raceFilters,
  athlete: ["gender", "status", "birthYear", "hasBirthday"],
  meet: ["startDate", "endDate", "location", "hasSanction"],
  standard: [
    "category",
    "governingBody",
    "seasonYears",
    "course",
    "gender",
    "validity",
  ],
};
const choices: Record<string, readonly string[]> = {
  course: ["SCY", "SCM", "LCM"],
  gender: ["F", "M", "X"],
  stroke: ["FR", "BK", "BR", "FL", "IM"],
  round: ["F", "P", "S", "TT"],
  official: ["true", "false"],
  hasBirthday: ["true", "false"],
  hasSanction: ["true", "false"],
  category: ["motivational", "championship"],
  validity: ["current", "upcoming", "expired"],
};

/** Keep URL filters bounded and scoped to the record kind before the RPC. */
export function readRecordListFilters(
  kind: RecordKind,
  params: URLSearchParams,
) {
  const filters: Record<string, string> = {};
  for (const key of allowedFilters[kind]) {
    const value = params.get(key)?.trim();
    if (!value) continue;
    let valid = value.length <= 100;
    if (choices[key])
      valid &&= (
        key === "gender" && kind === "standard"
          ? [...choices.gender, "Mixed"]
          : choices[key]
      ).includes(value);
    if (key === "status")
      valid &&= (
        kind === "athlete"
          ? ["active", "inactive", "taking_break", "alumni"]
          : ["OK", "DQ", "DFS", "NS", "DNF", "SCR"]
      ).includes(value);
    if (key === "distance")
      valid &&= /^\d{1,4}$/.test(value) && Number(value) > 0;
    if (key === "birthYear") valid &&= /^(19|20)\d{2}$/.test(value);
    if (key === "startDate" || key === "endDate") {
      valid &&=
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value;
    }
    if (!valid) throw new Error(`Invalid ${key} filter.`);
    filters[key] = value;
  }
  if (
    filters.startDate &&
    filters.endDate &&
    filters.startDate > filters.endDate
  )
    throw new Error("Start date must be on or before end date.");
  return filters;
}
