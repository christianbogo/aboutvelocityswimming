import type { AthleteAssessment, CoachSwim, EventAssessment, MeetDefinition, MeetEvent } from "./types";
import { bestCourseGapPercent, isAlreadyIn } from "./calculate";

export interface ReportTextOptions {
  closePercent: number;
  refreshedAt: string;
  latestSwimDate: string | null;
  includeAlreadyIn?: boolean;
}
export type ReportGroup = "qualified" | "close" | "bonuses" | "dequalified" | "excluded" | "all";
type Section = Exclude<ReportGroup, "all" | "excluded">;

const strokes: Record<string, string> = { FR: "free", BK: "back", BR: "breast", FL: "fly", IM: "IM" };
const clean = (value: string) => value.replace(/[\s\u0000-\u001f]+/g, " ").trim();
const maximum = (meet: MeetDefinition) => meet.rules.qualificationMode === "maximum";
const standardsOnly = (meet: MeetDefinition) => meet.state === "standards-published";

function time(ms: number) {
  const hundredths = Math.round(Math.abs(ms) / 10);
  const seconds = Math.floor(hundredths / 100);
  const minutes = Math.floor(seconds / 60);
  return `${minutes ? `${minutes}:` : ""}${String(seconds % 60).padStart(minutes ? 2 : 1, "0")}.${String(hundredths % 100).padStart(2, "0")}`;
}
function date(value: string) {
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }) : "date unavailable";
}
function course(code: string) { return code.split("_").at(-1) ?? ""; }
function swimEvent(code: string) {
  const [distance, stroke] = code.split("_");
  return `${distance} ${strokes[stroke] ?? stroke}`;
}
function eligible(event: EventAssessment, meet: MeetDefinition) {
  return event.status === "qualified" || (maximum(meet) && (event.status === "eligible" || event.status === "close"));
}
function close(event: EventAssessment, percent: number) {
  return event.gapPercent !== null && event.gapPercent > 0 && event.gapPercent <= percent &&
    !["unknown", "age-ineligible", "dequalified", "meet-ineligible"].includes(event.status);
}
function matches(event: EventAssessment, meet: MeetDefinition, kind: Section, options: ReportTextOptions) {
  if (kind === "qualified") return eligible(event, meet);
  if (kind === "close") return close(event, options.closePercent);
  if (kind === "dequalified") return event.status === "dequalified";
  return event.bonusEligible && !eligible(event, meet) && !["unknown", "age-ineligible", "dequalified", "meet-ineligible"].includes(event.status);
}
function title(meet: MeetDefinition, kind: Section, options: ReportTextOptions) {
  if (kind === "qualified") return standardsOnly(meet) ? "Meets standard" : maximum(meet) ? "Eligible events" : "Qualified events";
  if (kind === "close") return `Close to ${standardsOnly(meet) ? "standard" : maximum(meet) ? "dequalifying" : "qualifying"} (within ${options.closePercent}%)`;
  return kind === "bonuses" ? "Bonus options" : "Dequalified events";
}
function person(row: AthleteAssessment) {
  const category = row.athlete.gender === "F" ? "Women" : row.athlete.gender === "M" ? "Men" : "category unverified";
  return `${clean(row.athlete.name)} (${category})`;
}
function ordered(meet: MeetDefinition, row: AthleteAssessment, kind: Section, options: ReportTextOptions) {
  if (row.meetExclusion) return [];
  return meet.events.flatMap(definition => {
    const event = row.events.find(item => item.eventId === definition.id);
    return event && matches(event, meet, kind, options) ? [{ definition, event }] : [];
  }).sort((a, b) => bestCourseGapPercent(a.event) - bestCourseGapPercent(b.event));
}
function swimText(swim: Pick<CoachSwim, "eventCode" | "timeMs">, definition: MeetEvent, showAlternate = true) {
  const [distance] = swim.eventCode.split("_");
  const alternate = showAlternate && Number(distance) !== definition.distance;
  const units = course(swim.eventCode) === "SCY" ? "y" : "m";
  const actualEvent = swimEvent(swim.eventCode).replace(distance, `${distance}${units}`);
  return `${time(swim.timeMs)} ${course(swim.eventCode)}${alternate ? ` (${actualEvent})` : ""}`;
}
function details(meet: MeetDefinition, definition: MeetEvent, event: EventAssessment, kind: Section) {
  const parts: string[] = [];
  const comparison = event.swim;
  if (kind === "bonuses") {
    const bonusSwim = definition.entryEventCodes ? event.entrySwim : comparison;
    parts.push(bonusSwim ? swimText(bonusSwim, definition) : meet.rules.bonusNoTime ? "NT (no time)" : "no recorded time");
  } else if (maximum(meet) && kind === "qualified") {
    parts.push(event.entrySwim ? `entry ${swimText(event.entrySwim, definition)}` : "estimated entry time needed");
    if (comparison && comparison.id !== event.entrySwim?.id) parts.push(`comparison ${swimText(comparison, definition)}`);
    if (event.cut) parts.push(`dequalifying cut ${swimText(event.cut, definition, !comparison)}`);
  } else {
    parts.push(comparison ? swimText(comparison, definition) : "no recorded time");
    if (event.cut) parts.push(`${maximum(meet) ? "dequalifying cut" : "cut"} ${time(event.cut.timeMs)} ${course(event.cut.eventCode)}`);
  }
  if (kind === "close" && event.gapMs !== null && event.gapPercent !== null) {
    parts.push(`+${time(event.gapMs)} (${event.gapPercent.toFixed(2)}%) to cut`);
  }
  if (kind !== "bonuses") for (const other of Object.values(event.courseComparisons ?? {})) {
    if (other.course === (comparison ? course(comparison.eventCode) : event.cut ? course(event.cut.eventCode) : null)) continue;
    if (!other.cut && !other.swim) continue;
    const gap = other.gapMs !== null && other.gapPercent !== null
      ? `; ${other.gapMs > 0 ? "+" : other.gapMs < 0 ? "−" : ""}${time(other.gapMs)} (${other.gapPercent > 0 ? "+" : ""}${other.gapPercent.toFixed(2)}%)` : "";
    parts.push(`${other.swim ? swimText(other.swim, definition) : `${other.course} no recorded time`}${other.cut ? `; cut ${time(other.cut.timeMs)} ${other.course}` : "; no applicable cut"}${gap}`);
  }
  return parts.join("; ");
}
function header(meet: MeetDefinition, label: string, options: ReportTextOptions) {
  const stamp = new Date(options.refreshedAt);
  const asOf = Number.isFinite(stamp.getTime()) ? stamp.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  }) + " Pacific" : "time unavailable";
  return [clean(meet.name), label, `${date(meet.startDate)} - ${date(meet.endDate)}`, `Report as of ${asOf}. Latest recorded swim: ${options.latestSwimDate ? date(options.latestSwimDate) : "unavailable"}.`, meet.reportNotice ? clean(meet.reportNotice) : ""].filter(Boolean).join("\n");
}
export function entryLimits(meet: MeetDefinition) {
  if (meet.rules.dailyIndividualLimit === null) return "Entry limits pending the meet announcement.";
  const daily = meet.rules.dailyIndividualLimits
    ? [...new Set(meet.events.flatMap(event => event.day ? [event.day] : []))].sort().map(day => `${date(day)}: ${meet.rules.dailyIndividualLimits?.[day] ?? meet.rules.dailyIndividualLimit}`).join("; ") + " individual events"
    : `${meet.rules.dailyIndividualLimit} individual events per day`;
  return `${daily}${meet.rules.meetIndividualLimit ? `; ${meet.rules.meetIndividualLimit} individual events total` : ""}.`;
}
export function bonusPolicy(meet: MeetDefinition) {
  if (!meet.rules.bonusByQualifiedCount) return `Up to ${meet.rules.bonusLimit} bonuses with ${meet.rules.bonusRequiresQualified} qualifying event${meet.rules.bonusRequiresQualified === 1 ? "" : "s"}.`;
  const tiers = Object.entries(meet.rules.bonusByQualifiedCount).sort(([a], [b]) => Number(a) - Number(b))
    .map(([count, limit]) => `${count} qualifying event${count === "1" ? "" : "s"}: up to ${limit} bonus${limit === 1 ? "" : "es"}`);
  return `${tiers.join("; ")}. No bonuses for other qualifying-event counts. Counts use recorded qualifying events; entry selections are not tracked.`;
}
function bonusNote(meet: MeetDefinition) {
  if (standardsOnly(meet)) return `Bonus rules pending; bonus eligibility is not assessed. ${entryLimits(meet)}`;
  if (meet.rules.bonusLimit === 0) return `This meet has no bonus events. ${entryLimits(meet)}`;
  const policy = meet.rules.bonusByQualifiedCount ? bonusPolicy(meet) : `up to ${meet.rules.bonusLimit} per swimmer with ${meet.rules.bonusRequiresQualified} qualifying event${meet.rules.bonusRequiresQualified === 1 ? "" : "s"}.`;
  return `Bonus options, not entries: ${policy} ${entryLimits(meet)}${meet.rules.bonusNoTime ? " NT is allowed for eligible bonus events." : " A recorded time is required for bonus events."}`;
}
function footer() {
  return "Based on team records; meet eligibility and entry limits still apply.";
}
function unknownRows(rows: AthleteAssessment[], eventId?: string) {
  return rows.filter(row => row.events.some(event => (!eventId || event.eventId === eventId) && event.status === "unknown"));
}
function unknownNote(rows: AthleteAssessment[], eventId?: string) {
  const unknown = unknownRows(rows, eventId);
  return unknown.length ? `Not fully assessed: ${unknown.map(row => clean(row.athlete.name)).join(", ")}. Missing or uncertain identity, category or age needs verification.` : "";
}
function empty(meet: MeetDefinition, kind: Section) {
  if (standardsOnly(meet) && kind === "qualified") return "No recorded events meet the published standards.";
  return kind === "qualified" ? `No ${maximum(meet) ? "eligible" : "qualifying"} events found in assessed records.`
    : kind === "close" ? "No close events found in assessed records."
      : kind === "bonuses" ? "No bonus options found in assessed records." : "No dequalified events found.";
}
function join(parts: string[]) { return parts.filter(Boolean).join("\n\n"); }

function exclusionText(meet: MeetDefinition, row: AthleteAssessment) {
  const exclusion = row.meetExclusion;
  if (!exclusion) return "";
  const lines = [`${exclusion.status === "excluded" ? "Ineligible" : "Verify meet eligibility"}: ${clean(exclusion.reason)}`];
  for (const { swim, cut } of exclusion.matches) {
    let source = "";
    try {
      const url = new URL(swim.sourceUrl ?? "");
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) source = `; source ${url.href}`;
    } catch { /* A result source may be unavailable. */ }
    lines.push(`- ${swimEvent(swim.eventCode)}: ${time(swim.timeMs)} ${course(swim.eventCode)}; exclusion cut ${time(cut.timeMs)} ${course(cut.eventCode)}; ${date(swim.date)}; ${clean(swim.meetName)}${source}`);
  }
  if (meet.exclusion?.source.url) lines.push(`Exclusion standards: ${meet.exclusion.source.url}`);
  return lines.join("\n");
}

function athleteSections(meet: MeetDefinition, row: AthleteAssessment, options: ReportTextOptions) {
  if (row.meetExclusion) return [exclusionText(meet, row)];
  const sections: Section[] = standardsOnly(meet) ? ["qualified", "close"] : maximum(meet) ? ["qualified", "close", "dequalified"] : meet.rules.bonusLimit > 0 ? ["qualified", "close", "bonuses"] : ["qualified", "close"];
  return sections.map(kind => {
    const events = ordered(meet, row, kind, options);
    return `${title(meet, kind, options)}${kind === "bonuses" && row.bonusLimit ? ` (choose up to ${row.bonusLimit})` : ""}\n${events.length ? events.map(({ definition, event }) => `- ${clean(definition.label)}: ${details(meet, definition, event, kind)}`).join("\n") : empty(meet, kind)}`;
  });
}

function meetLimits(meet: MeetDefinition) {
  return maximum(meet) ? `Close swimmers remain eligible until they reach a dequalifying cut. ${entryLimits(meet)}` : bonusNote(meet);
}

/** A complete athlete summary regardless of the currently selected report filters. */
export function formatAthleteReport(meet: MeetDefinition, row: AthleteAssessment, options: ReportTextOptions): string {
  const output = [header(meet, `${person(row)} - athlete breakdown`, options), ...athleteSections(meet, row, options)];
  const issues = row.issues.filter(issue => !issue.includes("assumed official status"));
  if (issues.length) output.push(`Missing details: ${issues.map(clean).join(" ")}`);
  output.push(unknownNote([row]));
  output.push(meetLimits(meet));
  output.push(footer());
  return join(output);
}

/** One athlete's selected event, including events outside the report categories. */
export function formatAthleteEventReport(meet: MeetDefinition, row: AthleteAssessment, eventId: string, options: ReportTextOptions): string {
  const definition = meet.events.find(event => event.id === eventId);
  const event = row.events.find(item => item.eventId === eventId);
  if (!definition || !event) throw new Error("Choose an assessed event in this meet.");
  const output = [header(meet, `${person(row)} - ${clean(definition.label)} breakdown`, options)];
  if (row.meetExclusion) {
    output.push(`${row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Verify meet eligibility"}: ${clean(row.meetExclusion.reason)}`);
  }
  const sections: Section[] = standardsOnly(meet) ? ["qualified", "close"] : maximum(meet) ? ["qualified", "close", "dequalified"] : meet.rules.bonusLimit > 0 ? ["qualified", "close", "bonuses"] : ["qualified", "close"];
  const matched = row.meetExclusion ? [] : sections.filter(kind => matches(event, meet, kind, options));
  for (const kind of matched) {
    output.push(`${title(meet, kind, options)}${kind === "bonuses" ? ` (choose up to ${row.bonusLimit})` : ""}\n- ${clean(definition.label)}: ${details(meet, definition, event, kind)}`);
  }
  if (!matched.length) {
    const status = row.meetExclusion ? "Event details"
      : event.status === "unknown" ? "Missing athlete details"
        : event.status === "age-ineligible" ? "Outside age group"
          : event.status === "meet-ineligible" ? "Ineligible for this meet"
            : event.status === "no-time" ? "No recorded time"
              : standardsOnly(meet) ? "Outside standard" : "Outside cut";
    output.push(`${status}\n- ${clean(definition.label)}: ${details(meet, definition, event, event.gapPercent !== null && event.gapPercent > 0 ? "close" : "dequalified")}`);
  }
  output.push(unknownNote([row], eventId), meetLimits(meet), footer());
  return join(output);
}

/** The full roster, with a complete breakdown for each athlete and shared meet limits. */
export function formatTeamReport(meet: MeetDefinition, rows: AthleteAssessment[], options: ReportTextOptions): string {
  const output = [header(meet, `Full-team report - ${rows.length} swimmer${rows.length === 1 ? "" : "s"}`, options)];
  const sorted = [...rows].sort((a, b) => b.qualifiedCount - a.qualifiedCount || a.athlete.name.localeCompare(b.athlete.name));
  for (const row of sorted) {
    const issues = row.issues.filter(issue => !issue.includes("assumed official status"));
    output.push(join([person(row), ...athleteSections(meet, row, options), issues.length ? `Missing details: ${issues.map(clean).join(" ")}` : ""]));
  }
  if (!rows.length) output.push("No athletes found in the current roster.");
  output.push(unknownNote(rows), meetLimits(meet), footer());
  return join(output);
}

/** All swimmers for one competition event, separated by their report status. */
export function formatEventReport(meet: MeetDefinition, rows: AthleteAssessment[], eventId: string, options: ReportTextOptions): string {
  const definition = meet.events.find(event => event.id === eventId);
  if (!definition) throw new Error("Choose an event in this meet.");
  const sections: Section[] = standardsOnly(meet) ? ["qualified", "close"] : maximum(meet) ? ["qualified", "close", "dequalified"] : meet.rules.bonusLimit > 0 ? ["qualified", "close", "bonuses"] : ["qualified", "close"];
  const output = [header(meet, `${clean(definition.label)} - event breakdown`, options)];
  const sorted = [...rows].sort((a, b) => a.athlete.name.localeCompare(b.athlete.name));
  for (const kind of sections) {
    const lines = sorted.flatMap(row => {
      const event = row.events.find(item => item.eventId === eventId);
      return !row.meetExclusion && event && matches(event, meet, kind, options)
        ? [`- ${person(row)}: ${details(meet, definition, event, kind)}${kind === "bonuses" ? `; choose up to ${row.bonusLimit} bonuses total` : ""}`] : [];
    });
    output.push(`${title(meet, kind, options)}\n${lines.length ? lines.join("\n") : empty(meet, kind)}`);
  }
  const excluded = sorted.filter(row => row.meetExclusion?.status === "excluded");
  if (excluded.length) output.push(`Ineligible for this meet\n${excluded.map(row => `${person(row)}\n${exclusionText(meet, row)}`).join("\n\n")}`);
  output.push(unknownNote(rows, eventId));
  output.push(maximum(meet) ? `Close swimmers remain eligible until they reach a dequalifying cut. ${entryLimits(meet)}` : bonusNote(meet), footer());
  return join(output);
}

/** Whole-meet category report; callers pass the full roster, not filtered rows. */
export function formatGroupReport(meet: MeetDefinition, rows: AthleteAssessment[], kind: ReportGroup, options: ReportTextOptions): string {
  if (kind === "all") return formatTeamReport(meet, rows, options);
  if (kind === "excluded") {
    const excluded = rows.filter(row => row.meetExclusion?.status === "excluded").sort((a, b) => a.athlete.name.localeCompare(b.athlete.name));
    return join([header(meet, `Ineligible - ${excluded.length} swimmer${excluded.length === 1 ? "" : "s"}`, options), ...excluded.map(row => `${person(row)}\n${exclusionText(meet, row)}`), excluded.length ? "" : "No meet-wide exclusions found in recorded results.", footer()]);
  }
  const groups = rows.filter(row => kind !== "close" || maximum(meet) || options.includeAlreadyIn || !isAlreadyIn(row))
    .map(row => ({ row, events: ordered(meet, row, kind, options) }))
    .sort((a, b) => b.events.length - a.events.length || a.row.athlete.name.localeCompare(b.row.athlete.name))
    .flatMap(({ row, events }) => {
      return events.length ? [`${person(row)}${kind === "bonuses" ? ` - choose up to ${row.bonusLimit} bonuses` : ""}\n${events.map(({ definition, event }) => `- ${clean(definition.label)}: ${details(meet, definition, event, kind)}`).join("\n")}`] : [];
  });
  const output = [header(meet, `All ${title(meet, kind, options).toLowerCase()} - ${groups.length} swimmer${groups.length === 1 ? "" : "s"}`, options), ...groups];
  if (!groups.length) output.push(empty(meet, kind));
  if (kind === "close" && !maximum(meet)) output.push(options.includeAlreadyIn ? "Includes swimmers already qualified for other events." : "Shows swimmers who have not yet qualified for this meet.");
  output.push(unknownNote(rows));
  if (kind === "bonuses") output.push(bonusNote(meet));
  else if (maximum(meet)) output.push(`Close swimmers remain eligible until they reach a dequalifying cut. ${entryLimits(meet)}`);
  else output.push(entryLimits(meet));
  output.push(footer());
  return join(output);
}
