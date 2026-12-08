import type { CoachMeet } from "./types.ts";

function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function text(value: unknown) { return typeof value === "string" && value.trim().length > 0; }
function date(value: unknown): value is string { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value; }
function integer(value: unknown, minimum = 0): value is number { return Number.isInteger(value) && (value as number) >= minimum; }

function eventCode(value: unknown) { return typeof value === "string" && /^[1-9]\d*_(FR|BK|BR|FL|IM)_(SCY|SCM|LCM)$/.test(value); }
function validAgeRange(range: Record<string, unknown>) {
  return (range.minAge === undefined || integer(range.minAge)) && (range.maxAge === undefined || integer(range.maxAge)) &&
    (range.minAge === undefined || range.maxAge === undefined || (range.minAge as number) <= (range.maxAge as number));
}

/** Reject incomplete/inconsistent announcements before they become report tabs. */
export function validateMeet(value: unknown): asserts value is CoachMeet {
  const fail = (message: string): never => { throw new Error(`Invalid coach meet: ${message}`); };
  if (!record(value)) fail("expected an object");
  const meet = value as Record<string, unknown>;
  for (const key of ["id", "name", "shortName", "location"]) if (!text(meet[key])) fail(`${key} is required`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meet.id as string)) fail("id must be a lowercase slug");
  if (!date(meet.startDate) || !date(meet.endDate) || meet.startDate > meet.endDate) fail("invalid meet dates");
  if (!record(meet.source) || !text(meet.source.filename) || !text(meet.source.pages) || typeof meet.source.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(meet.source.sha256)) fail("source filename, pages and SHA-256 are required");
  const source = meet.source as Record<string, unknown>;
  if (source.url !== undefined && (typeof source.url !== "string" || !/^https:\/\//.test(source.url))) fail("source URL must use HTTPS");
  if (!Array.isArray(meet.notes) || !meet.notes.every(text)) fail("notes must be nonempty strings");
  if (meet.state === "scheduled") {
    const keys = ["state", "id", "name", "shortName", "startDate", "endDate", "location", "source", "notes"];
    if (Object.keys(meet).some(key => !keys.includes(key))) fail("scheduled meets cannot include entry rules or events");
    return;
  }
  if (meet.state !== undefined && meet.state !== "reviewed" && meet.state !== "standards-published") fail("invalid meet state");
  const standardsOnly = meet.state === "standards-published";
  if (standardsOnly && !text(meet.reportNotice)) fail("published standards need a report notice explaining pending entry rules");
  if (meet.reportNotice !== undefined && !text(meet.reportNotice)) fail("reportNotice must be a nonempty string");
  if (!(standardsOnly && meet.entryDeadline === null) && (typeof meet.entryDeadline !== "string" || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(meet.entryDeadline) || !Number.isFinite(Date.parse(meet.entryDeadline)))) fail("entryDeadline must include a timezone");
  for (const key of ["qualificationStart", "qualificationEnd"]) if (meet[key] !== null && !date(meet[key])) fail(`${key} must be a date or null`);
  if (meet.qualificationStart && meet.qualificationEnd && (meet.qualificationStart as string) > (meet.qualificationEnd as string)) fail("qualifying window is reversed");
  if (!record(meet.rules)) fail("rules are required");
  const rules = meet.rules as Record<string, unknown>;
  for (const key of ["bonusLimit", "bonusRequiresQualified", "dailyIndividualLimit"]) if (!(standardsOnly && key === "dailyIndividualLimit" && rules[key] === null) && !integer(rules[key], key === "bonusLimit" ? 0 : 1)) fail(`invalid ${key}`);
  if (typeof rules.bonusNoTime !== "boolean" || typeof rules.closePercent !== "number" || !Number.isFinite(rules.closePercent) || rules.closePercent < 0 || rules.closePercent > 100) fail("invalid bonus/close rules");
  if (rules.qualificationMode !== undefined && !["maximum", "minimum"].includes(rules.qualificationMode as string)) fail("invalid qualification mode");
  const maximum = rules.qualificationMode === "maximum";
  if (standardsOnly && (maximum || rules.bonusLimit !== 0 || rules.bonusNoTime !== false)) fail("published standards cannot establish bonus or maximum-time eligibility");
  if (maximum && (rules.bonusLimit !== 0 || typeof rules.estimatedEntryTimes !== "boolean")) fail("maximum-time meets need explicit estimate rules and no bonuses");
  if (rules.bonusByQualifiedCount !== undefined) {
    if (standardsOnly || maximum || !record(rules.bonusByQualifiedCount)) fail("invalid tiered bonus rules");
    const tiers = Object.entries(rules.bonusByQualifiedCount as Record<string, unknown>);
    if (!tiers.length || tiers.some(([count, limit]) => !/^[1-9]\d*$/.test(count) || !Number.isSafeInteger(Number(count)) ||
      Number(count) < (rules.bonusRequiresQualified as number) || !integer(limit, 1) || limit > (rules.bonusLimit as number))) fail("invalid tiered bonus counts or limits");
    if (Math.min(...tiers.map(([count]) => Number(count))) !== rules.bonusRequiresQualified ||
      Math.max(...tiers.map(([, limit]) => limit as number)) !== rules.bonusLimit) fail("tiered bonus rules must match the minimum qualifiers and maximum bonus limit");
  }
  if (rules.meetIndividualLimit !== undefined && !integer(rules.meetIndividualLimit, 1)) fail("invalid individual meet limit");
  if (rules.dailyIndividualLimits !== undefined) {
    if (!record(rules.dailyIndividualLimits)) fail("invalid daily individual limits");
    for (const [day, limit] of Object.entries(rules.dailyIndividualLimits as Record<string, unknown>)) {
      if (!date(day) || day < (meet.startDate as string) || day > (meet.endDate as string) || !integer(limit, 1)) fail("invalid daily individual limit");
    }
  }
  if (meet.exclusion !== undefined) {
    if (!record(meet.exclusion)) fail("invalid meet exclusion");
    const exclusion = meet.exclusion as Record<string, unknown>;
    if (!text(exclusion.label) || !integer(exclusion.minAge, 1)) fail("exclusion label and minimum age are required");
    for (const key of ["qualificationStart", "qualificationEnd"]) if (exclusion[key] !== null && !date(exclusion[key])) fail(`invalid exclusion ${key}`);
    if (exclusion.qualificationStart && exclusion.qualificationEnd && (exclusion.qualificationStart as string) > (exclusion.qualificationEnd as string)) fail("exclusion window is reversed");
    if (!record(exclusion.source) || !text(exclusion.source.filename) || !text(exclusion.source.pages) || typeof exclusion.source.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(exclusion.source.sha256) || (exclusion.source.url !== undefined && (typeof exclusion.source.url !== "string" || !/^https:\/\//.test(exclusion.source.url)))) fail("exclusion source is required");
    if (!Array.isArray(exclusion.cuts) || !exclusion.cuts.length) fail("exclusion cuts are required");
    const keys = new Set<string>();
    for (const cut of exclusion.cuts as unknown[]) {
      if (!record(cut) || !["F", "M"].includes(cut.gender as string) || !eventCode(cut.eventCode) || !integer(cut.timeMs, 1) || cut.minAge !== undefined || cut.maxAge !== undefined) fail("invalid exclusion cut");
      const standard = cut as Record<string, unknown>;
      const key = `${standard.gender}:${standard.eventCode}`;
      if (keys.has(key)) fail("duplicate exclusion cut");
      keys.add(key);
    }
  }
  if (!Array.isArray(meet.events) || !meet.events.length) fail("events are required");
  const seen = new Set<string>();
  for (const event of meet.events as unknown[]) {
    if (!record(event) || !text(event.id) || !text(event.label) || (!(standardsOnly && event.day === null) && !date(event.day)) || !integer(event.distance, 1) || typeof event.bonusAllowed !== "boolean") fail("invalid event");
    const entry = event as Record<string, unknown>;
    if (seen.has(entry.id as string)) fail(`duplicate event ${entry.id}`);
    seen.add(entry.id as string);
    if (entry.day !== null && ((entry.day as string) < (meet.startDate as string) || (entry.day as string) > (meet.endDate as string))) fail(`event ${entry.id} is outside meet dates`);
    if (standardsOnly && entry.bonusAllowed) fail("published standards cannot establish event bonus eligibility");
    if (!validAgeRange(entry)) fail(`invalid event age range in ${entry.id}`);
    if ((maximum || entry.entryEventCodes !== undefined) && (!Array.isArray(entry.entryEventCodes) || !entry.entryEventCodes.length ||
      !entry.entryEventCodes.every(eventCode) || new Set(entry.entryEventCodes).size !== entry.entryEventCodes.length)) fail(`event ${entry.id} needs valid entry event codes`);
    if (!Array.isArray(entry.cuts) || (!maximum && !entry.cuts.length)) fail(`event ${entry.id} needs cuts`);
    const cutKeys = new Set<string>();
    for (const cut of entry.cuts as unknown[]) {
      if (!record(cut) || !["F", "M"].includes(cut.gender as string) || !eventCode(cut.eventCode) || !integer(cut.timeMs, 1)) fail(`invalid cut in ${entry.id}`);
      const standard = cut as Record<string, unknown>;
      if (!validAgeRange(standard)) fail(`invalid cut age range in ${entry.id}`);
      const key = [standard.gender, standard.eventCode, standard.minAge ?? "", standard.maxAge ?? ""].join(":");
      if (cutKeys.has(key)) fail(`duplicate cut in ${entry.id}`);
      cutKeys.add(key);
    }
  }
}

export function validateMeets(values: unknown): asserts values is CoachMeet[] {
  if (!Array.isArray(values)) throw new Error("Coach registry must be an array.");
  const ids = new Set<string>();
  for (const meet of values) {
    validateMeet(meet);
    if (ids.has(meet.id)) throw new Error(`Duplicate coach meet: ${meet.id}`);
    ids.add(meet.id);
  }
}
