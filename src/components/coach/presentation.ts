import type { CoachAthlete, EventAssessment, MeetEvent } from "@/lib/coach/types";

export function canEnter(event: EventAssessment, maximum: boolean) {
  return event.status === "qualified" || event.status === "eligible" || (maximum && event.status === "close");
}
export function time(ms: number | null | undefined) {
  if (ms == null) return "—";
  const hundredths = Math.round(ms / 10);
  const seconds = Math.floor(hundredths / 100);
  return `${seconds >= 60 ? `${Math.floor(seconds / 60)}:` : ""}${String(seconds % 60).padStart(seconds >= 60 ? 2 : 1, "0")}.${String(hundredths % 100).padStart(2, "0")}`;
}
export function date(value: string) { return new Date(value.length === 10 ? `${value}T12:00:00Z` : value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }); }
export function isClose(event: EventAssessment, percent: number) { return !["unknown", "age-ineligible", "meet-ineligible", "dequalified"].includes(event.status) && event.gapPercent != null && event.gapPercent > 0 && event.gapPercent <= percent; }
export function eventState(event: EventAssessment, percent: number, maximum: boolean, standardsOnly = false, hasBonuses = true) {
  if (event.status === "meet-ineligible") return "Ineligible";
  if (event.status === "qualified") return standardsOnly ? "Meets standard" : "Qualified";
  if (event.status === "dequalified") return "Dequalified";
  if (isClose(event, percent)) return "Close";
  if (canEnter(event, maximum)) return "Eligible";
  if (event.status === "age-ineligible") return "Outside age group";
  if (event.status === "unknown") return "Missing details";
  if (standardsOnly) return event.status === "no-time" ? "No time" : "Outside standard";
  if (!maximum && !hasBonuses) return event.status === "no-time" ? "No time" : "Outside cut";
  if (!maximum) return event.bonusEligible ? "Bonus eligible" : "Not bonus eligible";
  if (event.status === "no-time") return "No time";
  return "Outside cut";
}
export function closeGap(assessment: EventAssessment, event?: MeetEvent) {
  if (assessment.gapMs == null) return "";
  const code = assessment.swim?.eventCode;
  const alternate = code && event?.entryEventCodes && !event.entryEventCodes.includes(code);
  const gap = ` +${time(assessment.gapMs)}`;
  if (!alternate) return gap;
  const [distance, stroke] = code.split("_");
  const strokes: Record<string, string> = { BK: "back", BR: "breast", FL: "fly", FR: "free", IM: "IM" };
  return `${gap} in ${distance} ${strokes[stroke] ?? stroke}`;
}
export function meetAge(athlete: CoachAthlete) {
  if (athlete.age != null) return String(athlete.age);
  if (athlete.ageMin != null && athlete.ageMax != null) return `${athlete.ageMin}–${athlete.ageMax}`;
  return "unavailable";
}
export function sourceLink(url: string | null) { if (!url) return null; try { return ["https:", "http:"].includes(new URL(url).protocol) ? url : null; } catch { return null; } }

