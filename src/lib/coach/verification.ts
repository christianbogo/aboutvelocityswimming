import type { AthleteAssessment, CoachSwim, MeetDefinition } from "./types";

export interface VerificationItem {
  id: string;
  kind: "profile" | "category" | "age" | "results" | "official" | "eligibility";
  label: string;
  reason: string;
  action: string;
  eventIds: string[];
  swims: CoachSwim[];
}

const strokes: Record<string, string> = { FR: "free", BK: "back", BR: "breast", FL: "fly", IM: "IM" };

function raceLabel(swim: CoachSwim) {
  const [distance, stroke, course] = swim.eventCode.split("_");
  return `${distance} ${strokes[stroke] ?? stroke} ${course}`;
}

function hasSource(swim: CoachSwim) {
  try { return Boolean(swim.sourceUrl && ["https:", "http:"].includes(new URL(swim.sourceUrl).protocol)); }
  catch { return false; }
}

/** Explain existing report flags without treating a review as a record correction. */
export function getVerificationItems(meet: MeetDefinition, row: AthleteAssessment): VerificationItem[] {
  const items: VerificationItem[] = [];
  const unknown = row.events.filter(event => event.status === "unknown").map(event => event.eventId);
  if (row.meetExclusion?.status === "unknown") items.push({
    id: "eligibility", kind: "eligibility", label: "Meet eligibility",
    reason: row.meetExclusion.reason,
    action: "Confirm the athlete's age, competition category and exclusion evidence before treating any event as eligible for entry.",
    eventIds: meet.events.map(event => event.id), swims: row.meetExclusion.matches.map(match => match.swim),
  });
  if (!row.athlete.athleteId) items.push({
    id: "profile", kind: "profile", label: "Results profile",
    reason: "This roster athlete is not linked to a results profile, so their times cannot be matched reliably.",
    action: "Match the athlete to the correct results profile using their name and recorded meets, then correct the roster link.",
    eventIds: unknown, swims: [],
  });
  if (!row.athlete.gender) items.push({
    id: "category", kind: "category", label: "Competition category",
    reason: "The competition category is missing or conflicting, so the applicable cuts are unknown.",
    action: "Confirm the athlete's competition category against their registration and official results, then correct the results profile.",
    eventIds: unknown, swims: [],
  });
  if (unknown.length && row.athlete.age === null && row.athlete.gender && row.athlete.athleteId) {
    const { ageMin, ageMax } = row.athlete;
    const ageRange = ageMin != null && ageMax != null && ageMin <= ageMax ? `${ageMin}–${ageMax}` : null;
    const meetDate = new Date(`${meet.startDate}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" });
    items.push({
      id: "age", kind: "age", label: "Meet-day age",
      reason: ageRange ? `Possible age ${ageRange} on ${meetDate} spans different event or cut rules.` : `Age on ${meetDate} is not established for these age-limited events.`,
      action: "Confirm the athlete's birth date against their registration and update the private athlete record. Coach will recalculate the applicable events and cuts.",
      eventIds: unknown, swims: [],
    });
  }
  if (row.issues.includes("No eligible results in the qualifying window.") || row.issues.includes("No usable recorded results.")) items.push({
    id: "results", kind: "results", label: "Results missing",
    reason: meet.state === "standards-published" ? "No usable recorded results were returned for this athlete. The meet's qualifying window is not yet confirmed." : "No usable results were returned for this athlete within this meet's qualifying window.",
    action: "Check the linked results profile and official meet results for missing swims. If a result is missing or incorrect, correct the source record before relying on this report.",
    eventIds: row.events.filter(event => event.status !== "age-ineligible").map(event => event.eventId), swims: [],
  });

  const races = new Map<string, VerificationItem>();
  for (const definition of meet.events) {
    const assessment = row.events.find(event => event.eventId === definition.id);
    if (!assessment) continue;
    for (const swim of [assessment.swim, assessment.entrySwim]) {
      if (!swim?.officialAssumed) continue;
      const existing = races.get(swim.id);
      if (existing) {
        if (!existing.eventIds.includes(definition.id)) existing.eventIds.push(definition.id);
        continue;
      }
      races.set(swim.id, {
        id: `official:${swim.id}`, kind: "official", label: raceLabel(swim),
        reason: "Official status was assumed during import; the time is included in this report but still needs source confirmation.",
        action: `${hasSource(swim) ? "Open Result source" : "Find the official results for the meet shown here"} and match the swimmer, event, time, course and date. Confirm the swim is an official result before using it for entry.`,
        eventIds: [definition.id], swims: [swim],
      });
    }
  }
  for (const { swim } of row.meetExclusion?.matches ?? []) {
    if (!swim.officialAssumed) continue;
    const eventIds = meet.events.map(event => event.id);
    const existing = races.get(swim.id);
    if (existing) {
      existing.eventIds = [...new Set([...existing.eventIds, ...eventIds])];
      continue;
    }
    races.set(swim.id, {
      id: `official:${swim.id}`, kind: "official", label: raceLabel(swim),
      reason: "Official status was assumed during import; this time is used for the meet-wide exclusion and needs source confirmation.",
      action: `${hasSource(swim) ? "Open Result source" : "Find the official results for the meet shown here"} and confirm the swimmer, event, time, course and date before relying on the exclusion.`,
      eventIds, swims: [swim],
    });
  }
  return [...items, ...races.values()];
}
