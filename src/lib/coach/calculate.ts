import type { AthleteAssessment, CoachAthlete, CoachCourse, CoachSnapshot, CoachSwim, CourseComparison, EventAssessment, MeetCut, MeetDefinition, MeetEvent, MeetReport } from "./types";

/** Shared coaching margin for all meets. A time on the cut already meets it. */
export const CLOSE_PERCENT = 5;

const coachCourses = ["SCY", "LCM"] as const;
const supportedCourse = (eventCode: string) => coachCourses.some(course => eventCode.endsWith(`_${course}`));

/** Strongest signed margin first; missing comparable times sort after timed events. */
export function bestCourseGapPercent(event: EventAssessment): number {
  const gaps = event.courseComparisons
    ? coachCourses.flatMap(course => event.courseComparisons?.[course].gapPercent == null ? [] : [event.courseComparisons[course].gapPercent!])
    : event.gapPercent == null ? [] : [event.gapPercent];
  return gaps.length ? Math.min(...gaps) : Infinity;
}

export function isAlreadyIn(row: AthleteAssessment): boolean {
  return !row.meetExclusion && row.qualifiedCount > 0;
}

/** Dates are compared as ISO dates, in the team's local timezone. */
export function coachToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

interface AgeRange { minAge?: number; maxAge?: number }

function withinAge(range: AgeRange, age: number) {
  return (range.minAge === undefined || age >= range.minAge) &&
    (range.maxAge === undefined || age <= range.maxAge);
}

/** Use an inferred age interval only if every possible meet-day age has the same entry rule. */
function applicableCuts(event: MeetEvent, athlete: CoachAthlete): MeetCut[] | "unknown" | "age-ineligible" {
  const cuts = event.cuts.filter(cut => cut.gender === athlete.gender && supportedCourse(cut.eventCode));
  const ageLimited = [event, ...cuts].some(range => range.minAge !== undefined || range.maxAge !== undefined);
  if (!ageLimited) return cuts;
  const youngest = athlete.age ?? athlete.ageMin;
  const oldest = athlete.age ?? athlete.ageMax;
  if (youngest == null || oldest == null || youngest > oldest) return "unknown";
  if (oldest < (event.minAge ?? 0) || youngest > (event.maxAge ?? Infinity)) return "age-ineligible";
  if (!withinAge(event, youngest) || !withinAge(event, oldest)) return "unknown";
  const first = cuts.filter(cut => withinAge(cut, youngest));
  for (let age = youngest + 1; age <= oldest; age++) {
    const next = cuts.filter(cut => withinAge(cut, age));
    if (first.length !== next.length || !first.every(cut => next.some(other =>
      other.eventCode === cut.eventCode && other.timeMs === cut.timeMs))) return "unknown";
  }
  return first;
}

function coursePriority(swim: CoachSwim) {
  return swim.eventCode.endsWith("_SCY") ? 0 : 1;
}

function validSwim(swim: CoachSwim, today: string, start: string | null, end: string | null) {
  return Number.isFinite(swim.timeMs) && swim.timeMs > 0 && /^\d{4}-\d{2}-\d{2}$/.test(swim.date) &&
    Number.isFinite(Date.parse(`${swim.date}T12:00:00Z`)) && new Date(`${swim.date}T12:00:00Z`).toISOString().slice(0, 10) === swim.date &&
    swim.date <= today && (!start || swim.date >= start) && (!end || swim.date <= end);
}

function assessMeetExclusion(meet: MeetDefinition, athlete: CoachAthlete, swims: CoachSwim[], complete: boolean): AthleteAssessment["meetExclusion"] {
  const rule = meet.exclusion;
  if (!rule) return undefined;
  const youngest = athlete.age ?? athlete.ageMin;
  const oldest = athlete.age ?? athlete.ageMax;
  if (oldest != null && oldest < rule.minAge) return undefined;
  const unknown = (reason: string, matches: { swim: CoachSwim; cut: MeetCut }[] = []): AthleteAssessment["meetExclusion"] => ({ status: "unknown", reason, matches });
  if (!complete) return unknown(`Results for the ${rule.label} exclusion window are unavailable; verify meet eligibility.`);
  if (!athlete.athleteId || !athlete.gender) return unknown(`Verify identity and competition category before checking ${rule.label}.`);
  const matches = rule.cuts.filter(cut => cut.gender === athlete.gender).flatMap(cut =>
    swims.filter(swim => swim.athleteId === athlete.athleteId && swim.gender === cut.gender && swim.eventCode === cut.eventCode && swim.timeMs <= cut.timeMs)
      .map(swim => ({ swim, cut })));
  if (!matches.length) return undefined;
  if (youngest == null || oldest == null || youngest > oldest || youngest < rule.minAge) {
    return unknown(`${rule.label} found; confirm whether the swimmer is age ${rule.minAge} or older on the meet age date.`, matches);
  }
  return { status: "excluded", reason: `Age ${rule.minAge}+ with ${rule.label}; ineligible for this meet.`, matches };
}

function assess(event: MeetEvent, athlete: CoachAthlete, swims: CoachSwim[], rules: MeetDefinition["rules"]): EventAssessment {
  const courseComparisons = Object.fromEntries(coachCourses.map(course => [course, {
    course, swim: null, cut: null, gapMs: null, gapPercent: null,
  }])) as Record<CoachCourse, CourseComparison>;
  const empty = { eventId: event.id, swim: null, cut: null, gapMs: null, gapPercent: null, bonusEligible: false, courseComparisons };
  const cuts = applicableCuts(event, athlete);
  if (cuts === "age-ineligible") return { ...empty, status: cuts };
  if (cuts === "unknown" || !athlete.athleteId || !athlete.gender) return { ...empty, status: "unknown" };

  const maximum = rules.qualificationMode === "maximum";
  const entrySwim = event.entryEventCodes ? swims.filter(swim => swim.gender === athlete.gender && event.entryEventCodes?.includes(swim.eventCode))
    .sort((a, b) => coursePriority(a) - coursePriority(b) || a.timeMs - b.timeMs || b.date.localeCompare(a.date))[0] ?? null : null;
  const candidates = cuts.flatMap(cut => swims.filter(swim => swim.eventCode === cut.eventCode && swim.gender === cut.gender)
    .map(swim => ({ cut, swim, gapMs: swim.timeMs - cut.timeMs, gapPercent: (swim.timeMs - cut.timeMs) / cut.timeMs * 100 })));
  for (const course of coachCourses) {
    const best = candidates.filter(candidate => candidate.cut.eventCode.endsWith(`_${course}`))
      .sort((a, b) => a.gapPercent - b.gapPercent || b.swim.date.localeCompare(a.swim.date) || a.swim.id.localeCompare(b.swim.id))[0];
    const cut = cuts.find(item => item.eventCode.endsWith(`_${course}`) && Number(item.eventCode.split("_")[0]) === event.distance)
      ?? cuts.find(item => item.eventCode.endsWith(`_${course}`)) ?? null;
    const entry = event.entryEventCodes ? swims.filter(swim => swim.gender === athlete.gender && swim.eventCode.endsWith(`_${course}`) && event.entryEventCodes?.includes(swim.eventCode))
      .sort((a, b) => a.timeMs - b.timeMs || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))[0] ?? null : null;
    // A seed at another distance is not a comparison against this cut.
    const comparableEntry = entry && (!cut || entry.eventCode === cut.eventCode) ? entry : null;
    courseComparisons[course] = best ? { course, ...best } : { course, swim: comparableEntry, cut, gapMs: null, gapPercent: null };
  }
  // One time at the standard, including a corresponding 100 or a meter swim, decides the entry.
  const hits = candidates.filter(candidate => candidate.gapMs <= 0);
  const comparable = hits.length ? hits : maximum ? candidates.filter(candidate => candidate.swim.eventCode.endsWith("_SCY")) : candidates;
  const selected = comparable.sort((a, b) =>
    (hits.length ? coursePriority(a.swim) - coursePriority(b.swim) : 0) ||
    a.gapPercent - b.gapPercent || b.swim.date.localeCompare(a.swim.date) || a.swim.id.localeCompare(b.swim.id))[0];
  const defaultCut = cuts.find(cut => cut.eventCode.endsWith("_SCY")) ?? cuts[0] ?? null;
  if (maximum) {
    if (hits.length) return { ...empty, ...selected, entrySwim, status: "dequalified" };
    if (!entrySwim && !rules.estimatedEntryTimes) return { ...empty, cut: defaultCut, entrySwim, status: "no-time" };
    if (!selected) return { ...empty, cut: defaultCut, entrySwim, status: "eligible" };
    return { ...empty, ...selected, entrySwim, status: selected.gapPercent <= CLOSE_PERCENT ? "close" : "eligible" };
  }
  const entry = event.entryEventCodes ? { entrySwim } : {};
  if (!selected) return { ...empty, ...entry, cut: defaultCut, status: cuts.length ? "no-time" : "outside" };
  return { ...empty, ...entry, ...selected, status: hits.length ? "qualified" : selected.gapPercent <= CLOSE_PERCENT ? "close" : "outside" };
}

export function buildMeetReport(meet: MeetDefinition, snapshot: CoachSnapshot, today = coachToday()): MeetReport {
  const byAthlete = new Map<string, CoachSwim[]>();
  for (const swim of snapshot.swims) {
    if (!supportedCourse(swim.eventCode) || !validSwim(swim, today, meet.qualificationStart, meet.qualificationEnd)) continue;
    const items = byAthlete.get(swim.athleteId) ?? [];
    items.push(swim);
    byAthlete.set(swim.athleteId, items);
  }
  const exclusionSwims = meet.exclusion ? (snapshot.exclusionSwims ?? snapshot.swims).filter(swim =>
    supportedCourse(swim.eventCode) && validSwim(swim, today, meet.exclusion!.qualificationStart, meet.exclusion!.qualificationEnd)) : [];
  const exclusionDataAvailable = !meet.exclusion || snapshot.exclusionSwims !== undefined ||
    (meet.exclusion.qualificationStart === meet.qualificationStart && meet.exclusion.qualificationEnd === meet.qualificationEnd);
  const athletes: AthleteAssessment[] = snapshot.athletes.map(athlete => {
    const swims = athlete.athleteId ? byAthlete.get(athlete.athleteId) ?? [] : [];
    const events = meet.events.map(event => assess(event, athlete, swims, meet.rules));
    const meetExclusion = assessMeetExclusion(meet, athlete, exclusionSwims, exclusionDataAvailable);
    if (meetExclusion) for (const event of events) {
      if (event.status !== "age-ineligible") event.status = meetExclusion.status === "excluded" ? "meet-ineligible" : "unknown";
    }
    const maximum = meet.rules.qualificationMode === "maximum";
    const qualifiedCount = events.filter(event => event.status === "qualified" || event.status === "eligible" || (maximum && event.status === "close")).length;
    const dequalifiedCount = events.filter(event => event.status === "dequalified").length;
    const bonusLimit = meet.rules.bonusByQualifiedCount
      ? meet.rules.bonusByQualifiedCount[String(qualifiedCount)] ?? 0
      : qualifiedCount >= meet.rules.bonusRequiresQualified ? meet.rules.bonusLimit : 0;
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      // An alternate-distance qualifier can open an event without providing its bonus seed time.
      const bonusSwim = meet.events[index].entryEventCodes ? event.entrySwim : event.swim;
      event.bonusEligible = bonusLimit > 0 && meet.events[index].bonusAllowed && event.cut !== null &&
        event.status !== "qualified" && event.status !== "unknown" &&
        (bonusSwim != null || (event.status === "no-time" && meet.rules.bonusNoTime));
    }
    const issues: string[] = [];
    if (!athlete.athleteId) issues.push("No linked results profile.");
    else if (!swims.length) issues.push(meet.state === "standards-published" ? "No usable recorded results." : "No eligible results in the qualifying window.");
    if (!athlete.gender) issues.push("Competition category is missing or conflicting.");
    if (meetExclusion?.status === "unknown") issues.push(meetExclusion.reason);
    if (events.some(event => event.status === "unknown") && athlete.age === null && athlete.gender && athlete.athleteId) issues.push("Age is needed to assess these standards.");
    return { athlete, events, qualifiedCount, dequalifiedCount, closeCount: events.filter(event => event.status === "close").length, bonusLimit, issues, ...(meetExclusion ? { meetExclusion } : {}) };
  }).sort((a, b) => a.athlete.name.localeCompare(b.athlete.name));
  return {
    meetId: meet.id, athletes, latestSwimDate: snapshot.latestSwimDate,
    summary: {
      roster: athletes.length,
      qualified: athletes.filter(athlete => athlete.qualifiedCount > 0).length,
      dequalified: athletes.filter(athlete => athlete.dequalifiedCount > 0).length,
      close: athletes.filter(athlete => (meet.rules.qualificationMode === "maximum" || athlete.qualifiedCount === 0) && athlete.closeCount > 0).length,
      needsReview: athletes.filter(athlete => athlete.issues.length > 0).length,
    },
  };
}
