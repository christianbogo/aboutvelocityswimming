import { recordEvents, type Race } from "./times";

export const MASTERS_TEAM_ID = "velocity-masters";
export const WENATCHEE_MASTERS_TEAM_ID = "wenatchee-valley-masters";
export const ALL_WENATCHEE_MASTERS_TEAM_ID = "all-wenatchee-masters";
export type MastersTeam =
  | typeof MASTERS_TEAM_ID
  | typeof WENATCHEE_MASTERS_TEAM_ID
  | typeof ALL_WENATCHEE_MASTERS_TEAM_ID;
export type MastersCourse = "SCY" | "SCM" | "LCM";

export function mastersResultDate(race: {
  date: string;
  datePrecision?: "day" | "meet";
  meetStartDate?: string;
  meetEndDate?: string;
}) {
  const format = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const start = new Date(
    `${(race.meetStartDate || race.date).slice(0, 10)}T00:00:00Z`,
  );
  const end = new Date(
    `${(race.meetEndDate || race.date).slice(0, 10)}T00:00:00Z`,
  );
  if (
    race.datePrecision === "meet" &&
    Number.isFinite(start.valueOf()) &&
    end > start
  )
    return format.formatRange(start, end);
  const date = new Date(`${race.date.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(date.valueOf())
    ? `${format.format(date)}${race.datePrecision === "meet" ? " (meet date)" : ""}`
    : "Date unavailable";
}

export function isMastersAgeGroup(
  group: string,
  course: string,
  relay: boolean,
) {
  if (relay && course === "SCY") {
    const match = /^(\d{2,3})\+$/.exec(group);
    const age = Number(match?.[1]);
    return Boolean(
      match && (age === 18 || (age >= 25 && (age - 25) % 10 === 0)),
    );
  }
  const match = /^(\d{2,3})-(\d{2,3})$/.exec(group);
  if (!match) return false;
  const min = Number(match[1]),
    max = Number(match[2]);
  if (!relay)
    return (
      (min === 18 && max === 24) ||
      (min >= 25 && min % 5 === 0 && max === min + 4)
    );
  return (
    (min === 72 && max === 99) ||
    (min === 100 && max === 119) ||
    (min >= 120 && min % 40 === 0 && max === min + 39)
  );
}

// USMS publishes these competition groups; do not derive them from club ages.
export function mastersAgeGroups(course: string, relay: boolean) {
  if (!relay)
    return [
      "18-24",
      ...Array.from({ length: 17 }, (_, i) => `${25 + i * 5}-${29 + i * 5}`),
    ];
  if (course === "SCY")
    return ["18+", ...Array.from({ length: 9 }, (_, i) => `${25 + i * 10}+`)];
  return [
    "72-99",
    "100-119",
    ...Array.from({ length: 8 }, (_, i) => `${120 + i * 40}-${159 + i * 40}`),
  ];
}

export function mastersRecordGroups(
  course: string,
  relay: boolean,
  records: Record<string, string[]>,
) {
  const groups = new Set(mastersAgeGroups(course, relay));
  for (const key of Object.keys(records)) {
    const [recordCourse, group, event] = key.split(":");
    if (
      recordCourse === course &&
      event?.endsWith("-R") === relay &&
      isMastersAgeGroup(group, course, relay)
    )
      groups.add(group);
  }
  return [...groups].sort((a, b) => parseInt(a) - parseInt(b));
}

export function mastersRecordEvents(
  course: string,
  relay: boolean,
  races: Race[],
) {
  return recordEvents(course, races).filter(
    (event) =>
      event.endsWith("-R") === relay &&
      !event.startsWith("25_") &&
      !(relay && event.startsWith("100_")),
  );
}

export function parseMastersQuery(params: URLSearchParams) {
  const kind = params.get("view") ?? "records_board";
  if (kind !== "records_board" && kind !== "rankings")
    throw new Error("Invalid Masters view.");
  const team = params.get("team") ?? MASTERS_TEAM_ID;
  if (![MASTERS_TEAM_ID, WENATCHEE_MASTERS_TEAM_ID, ALL_WENATCHEE_MASTERS_TEAM_ID].includes(team))
    throw new Error("Invalid Masters team.");
  const input: Record<string, string | boolean> = { team };
  if (kind === "rankings") {
    const course = params.get("course") ?? "";
    const relay = params.get("relay") ?? "false";
    const ageGroup = params.get("ageGroup") ?? "";
    const event = params.get("event") ?? "";
    const gender = params.get("gender") ?? "";
    if (
      !["SCY", "SCM", "LCM"].includes(course) ||
      !["true", "false"].includes(relay) ||
      !["F", "M", "X"].includes(gender) ||
      !/^\d{2,4}_(?:FR|BK|BR|FL|IM|FR-R|MED-R)$/.test(event) ||
      event.endsWith("-R") !== (relay === "true") ||
      (gender === "X" && relay !== "true")
    )
      throw new Error("Invalid Masters filters.");
    // Retain source-published future age groups while rejecting club age syntax.
    if (!isMastersAgeGroup(ageGroup, course, relay === "true"))
      throw new Error("Invalid Masters age group.");
    Object.assign(input, {
      course,
      ageGroup,
      event,
      gender,
      relay: relay === "true",
    });
  }
  return { kind, input } as const;
}

export function mastersUrl(selection?: {
  team?: MastersTeam;
  course: string;
  ageGroup: string;
  event: string;
  gender: string;
  relay?: boolean;
}) {
  const params = new URLSearchParams({
    view: selection ? "rankings" : "records_board",
  });
  if (selection)
    for (const [key, value] of Object.entries(selection))
      params.set(key, String(value));
  return `/api/masters?${params}`;
}
