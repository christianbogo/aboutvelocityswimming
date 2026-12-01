import type { AthleteAssessment, CoachAthlete, CoachSnapshot, CoachSwim, EventAssessment, MeetCut, MeetDefinition, MeetEvent, MeetReport } from "./types";

/** Dates are compared as ISO dates, in the team's local timezone. */
export function coachToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function applies(cut: MeetCut, athlete: CoachAthlete) {
  return cut.gender === athlete.gender &&
    (cut.minAge === undefined || (athlete.age !== null && athlete.age >= cut.minAge)) &&
    (cut.maxAge === undefined || (athlete.age !== null && athlete.age <= cut.maxAge));
}

function assess(event: MeetEvent, athlete: CoachAthlete, swims: CoachSwim[], closePercent: number): EventAssessment {
  const empty = { eventId: event.id, swim: null, cut: null, gapMs: null, gapPercent: null, bonusEligible: false };
  if (!athlete.athleteId || !athlete.gender) return { ...empty, status: "unknown" };
  const cuts = event.cuts.filter(cut => applies(cut, athlete));
  if (!cuts.length) {
    const missingAge = athlete.age === null && event.cuts.some(cut => cut.gender === athlete.gender && (cut.minAge !== undefined || cut.maxAge !== undefined));
    return { ...empty, status: missingAge ? "unknown" : "outside" };
  }
  const candidates = cuts.flatMap(cut => swims.filter(swim => swim.eventCode === cut.eventCode && swim.gender === cut.gender)
    .map(swim => ({ cut, swim, gapMs: swim.timeMs - cut.timeMs, gapPercent: (swim.timeMs - cut.timeMs) / cut.timeMs * 100 })));
  const qualified = candidates.filter(candidate => candidate.gapMs <= 0);
  const selected = (qualified.length ? qualified : candidates).sort((a, b) => {
    // Entry seeding favors an actual SCY qualifying swim. Never convert courses.
    if (qualified.length && a.swim.eventCode.endsWith("_SCY") !== b.swim.eventCode.endsWith("_SCY")) return a.swim.eventCode.endsWith("_SCY") ? -1 : 1;
    return a.gapPercent - b.gapPercent || b.swim.date.localeCompare(a.swim.date) || a.swim.id.localeCompare(b.swim.id);
  })[0];
  if (!selected) return { ...empty, cut: cuts.find(cut => cut.eventCode.endsWith("_SCY")) ?? cuts[0], status: "no-time" };
  return { ...empty, ...selected, status: selected.gapMs <= 0 ? "qualified" : selected.gapPercent <= closePercent ? "close" : "outside" };
}

export function buildMeetReport(meet: MeetDefinition, snapshot: CoachSnapshot, today = coachToday()): MeetReport {
  const byAthlete = new Map<string, CoachSwim[]>();
  for (const swim of snapshot.swims) {
    if (!Number.isFinite(swim.timeMs) || swim.timeMs <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(swim.date) || !Number.isFinite(Date.parse(`${swim.date}T12:00:00Z`)) || new Date(`${swim.date}T12:00:00Z`).toISOString().slice(0, 10) !== swim.date || swim.date > today ||
      (meet.qualificationStart && swim.date < meet.qualificationStart) || (meet.qualificationEnd && swim.date > meet.qualificationEnd)) continue;
    const items = byAthlete.get(swim.athleteId) ?? [];
    items.push(swim);
    byAthlete.set(swim.athleteId, items);
  }
  const athletes: AthleteAssessment[] = snapshot.athletes.map(athlete => {
    const swims = athlete.athleteId ? byAthlete.get(athlete.athleteId) ?? [] : [];
    const events = meet.events.map(event => assess(event, athlete, swims, meet.rules.closePercent));
    const qualifiedCount = events.filter(event => event.status === "qualified").length;
    const bonusLimit = qualifiedCount >= meet.rules.bonusRequiresQualified ? meet.rules.bonusLimit : 0;
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      event.bonusEligible = bonusLimit > 0 && meet.events[index].bonusAllowed && event.cut !== null &&
        event.status !== "qualified" && event.status !== "unknown" &&
        (event.swim !== null || (event.status === "no-time" && meet.rules.bonusNoTime));
    }
    const issues: string[] = [];
    if (!athlete.athleteId) issues.push("No linked results profile.");
    else if (!swims.length) issues.push("No eligible results in the qualifying window.");
    if (!athlete.gender) issues.push("Competition category is missing or conflicting.");
    if (events.some(event => event.status === "unknown") && athlete.age === null && athlete.gender && athlete.athleteId) issues.push("Age is needed to assess these standards.");
    if (events.some(event => event.swim?.officialAssumed)) issues.push("Some displayed swims have assumed official status; verify their source before entry.");
    return { athlete, events, qualifiedCount, closeCount: events.filter(event => event.status === "close").length, bonusLimit, issues };
  }).sort((a, b) => a.athlete.name.localeCompare(b.athlete.name));
  return {
    meetId: meet.id, athletes, latestSwimDate: snapshot.latestSwimDate,
    summary: {
      roster: athletes.length,
      qualified: athletes.filter(athlete => athlete.qualifiedCount > 0).length,
      close: athletes.filter(athlete => athlete.qualifiedCount === 0 && athlete.closeCount > 0).length,
      needsReview: athletes.filter(athlete => athlete.issues.length > 0).length,
    },
  };
}
