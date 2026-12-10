import type { CoachMeet } from "./types";

interface PastMeet { id: string; name: string; start: string; date: string }

export interface CoachTimelineMeet {
  key: string;
  name: string;
  shortName: string;
  startDate: string;
  endDate: string;
  kind: "past" | "report";
  state: "results" | "ready" | "standards" | "scheduled";
}

export function coachToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function buildMeetTimeline(meets: CoachMeet[], pastMeets: PastMeet[]): CoachTimelineMeet[] {
  const entries: CoachTimelineMeet[] = [
    ...pastMeets.map((meet): CoachTimelineMeet => ({
      key: `past:${meet.id}`,
      name: meet.name,
      shortName: meet.name,
      startDate: meet.start.slice(0, 10),
      endDate: meet.date.slice(0, 10),
      kind: "past",
      state: "results",
    })),
    ...meets.map((meet): CoachTimelineMeet => ({
      key: `report:${meet.id}`,
      name: meet.name,
      shortName: meet.shortName,
      startDate: meet.startDate,
      endDate: meet.endDate,
      kind: "report",
      state: meet.state === "scheduled" ? "scheduled" : meet.state === "standards-published" ? "standards" : "ready",
    })),
  ];
  return entries.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.key.localeCompare(b.key));
}

export function defaultCoachMeetKey(meets: CoachMeet[], pastMeets: PastMeet[], today = coachToday()) {
  const timeline = buildMeetTimeline(meets, pastMeets);
  const upcoming = timeline.filter((meet) => meet.kind === "report" && meet.endDate >= today);
  return (
    upcoming.find((meet) => meet.state !== "scheduled") ??
    upcoming[0] ??
    timeline.filter((meet) => meet.kind === "past" && meet.endDate <= today).at(-1) ??
    timeline.at(-1)
  )?.key ?? "";
}
