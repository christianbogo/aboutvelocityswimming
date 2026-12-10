import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { formatAthleteEventReport, formatAthleteReport, formatEventReport, formatGroupReport, formatTeamReport } from "@/lib/coach/report-text";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.id === "wa-open-2027" && item.state !== "scheduled")!;
const options = { closePercent: 3, refreshedAt: "2026-12-01T20:00:00Z", latestSwimDate: "2026-11-14" };
const athlete: CoachAthlete = { id: "a", athleteId: "a", name: "Alice Example", group: "Seniors", gender: "F", age: 15 };
function swim(eventCode: string, timeMs: number, extra: Partial<CoachSwim> = {}): CoachSwim {
  return { id: "private-result-id", athleteId: "a", eventCode, timeMs, date: "2026-11-14", gender: "F", meetName: "Fall Meet", officialAssumed: false, sourceUrl: "https://private.example/admin", ...extra };
}
function rows(swims: CoachSwim[], definition = meet, people = [athlete]) {
  return buildMeetReport(definition, { athletes: people, swims, latestSwimDate: "2026-11-14" }, "2026-12-01").athletes;
}

describe("Coach report text", () => {
  it("exports an athlete's full qualification, close and bonus options in compact text", () => {
    const row = rows([swim("50_FR_SCY", 25000), swim("100_FR_SCY", 60000)])[0];
    const text = formatAthleteReport(meet, row, options);
    expect(text).toContain("Alice Example (Women) - athlete breakdown");
    expect(text).toContain("50 free: 25.00 SCY; cut 26.50 SCY");
    expect(text).toContain("Close to qualifying (within 3%)");
    expect(text).toContain("100 free: 1:00.00 SCY; cut 59.00 SCY; +1.00 (1.69%) to cut");
    expect(text).toContain("Bonus options (choose up to 3)");
    expect(text).toContain("NT (no time)");
    expect(text).toContain("Report as of Dec 1, 2026, 12:00 PM Pacific");
    expect(text).toContain("Latest recorded swim: Nov 14, 2026");
    expect(text).not.toContain("Fall Meet");
    expect(text).not.toContain("wa-open-27-announcement.pdf");
    expect(text).not.toContain("under cut");
    expect(text).not.toContain("in 50 free");
    expect(text).not.toContain("private-result-id");
    expect(text).not.toContain("private.example");
    expect(text).not.toContain("|");
  });
  it("preserves an alternate distance and course instead of relabeling a meter time", () => {
    const text = formatAthleteReport(meet, rows([swim("800_FR_LCM", 615250)])[0], options);
    expect(text).toContain("1000 free: 10:15.25 LCM (800m free); cut 10:20.00 LCM");
    expect(text).not.toContain("10:15.25 SCY");
  });
  it("includes exact-cut qualifiers and excludes them from bonus reports", () => {
    const result = rows([swim("50_FR_SCY", 26500)]);
    expect(formatGroupReport(meet, result, "qualified", options)).toContain("26.50 SCY; cut 26.50 SCY");
    const bonuses = formatGroupReport(meet, result, "bonuses", options);
    expect(bonuses).not.toContain("- 50 free:");
    expect(bonuses).toContain("choose up to 3 bonuses");
    expect(bonuses).toContain("Bonus options, not entries");
    expect(bonuses).toContain("3 individual events per day");
  });
  it("uses the current close threshold rather than the saved default status", () => {
    const result = rows([swim("50_FR_SCY", 27030)]);
    expect(formatGroupReport(meet, result, "close", options)).toContain("Alice Example");
    expect(formatGroupReport(meet, result, "close", { ...options, closePercent: 1 })).not.toContain("Alice Example");
    expect(formatGroupReport(meet, result, "close", { ...options, closePercent: 1 })).toContain("0 swimmers");
  });
  it("excludes swimmers already in by default and includes them when requested", () => {
    const people = [athlete, { ...athlete, id: "b", athleteId: "b", name: "Still Chasing" }];
    const result = rows([
      swim("50_FR_SCY", 25000), swim("100_FR_SCY", 60000),
      swim("100_FR_SCY", 60000, { athleteId: "b", id: "b-result" }),
    ], meet, people);
    const close = formatGroupReport(meet, result, "close", options);
    expect(close).toContain("Still Chasing");
    expect(close).not.toContain("Alice Example");
    const everyone = formatGroupReport(meet, result, "close", { ...options, includeAlreadyIn: true });
    expect(everyone).toContain("Still Chasing");
    expect(everyone).toContain("Alice Example");
    expect(formatAthleteReport(meet, result[0], options)).toContain("100 free: 1:00.00 SCY");
  });
  it("includes the other course's actual time, cut and signed gap in copied details", () => {
    const result = rows([swim("50_FR_SCY", 26500), swim("50_FR_LCM", 30600)]);
    const text = formatAthleteReport(meet, result[0], options);
    expect(text).toContain("26.50 SCY; cut 26.50 SCY; 30.60 LCM; cut 30.00 LCM; +0.60 (+2.00%)");
  });
  it("groups the full meet by athlete without empty athlete sections", () => {
    const people = [athlete, { ...athlete, id: "b", athleteId: "b", name: "Bob Example", gender: "M" as const }];
    const result = rows([swim("50_FR_SCY", 25000)], meet, people);
    const text = formatGroupReport(meet, result, "qualified", options);
    expect(text).toContain("1 swimmer");
    expect(text).toContain("Alice Example");
    expect(text).not.toContain("Bob Example");
  });
  it("produces an event breakdown without leaking unrelated events", () => {
    const result = rows([swim("50_FR_SCY", 25000), swim("800_FR_LCM", 615250)]);
    const text = formatEventReport(meet, result, "1000-free", options);
    expect(text).toContain("1000 free - event breakdown");
    expect(text).toContain("Alice Example (Women): 10:15.25 LCM (800m free)");
    expect(text).not.toContain("25.00 SCY");
    expect(() => formatEventReport(meet, result, "missing-event", options)).toThrow("Choose an event");
  });
  it("copies just one athlete's selected event with both actual course comparisons", () => {
    const result = rows([swim("50_FR_SCY", 26500), swim("50_FR_LCM", 30600), swim("100_FR_SCY", 60000)]);
    const text = formatAthleteEventReport(meet, result[0], "50-free", options);
    expect(text).toContain("Alice Example (Women) - 50 free breakdown");
    expect(text).toContain("26.50 SCY; cut 26.50 SCY; 30.60 LCM; cut 30.00 LCM; +0.60 (+2.00%)");
    expect(text).not.toContain("100 free");
    expect(text).not.toContain("1:00.00");
    expect(text).not.toContain("athlete breakdown");
    expect(text).not.toContain("private.example");
    expect(() => formatAthleteEventReport(meet, result[0], "missing-event", options)).toThrow("Choose an assessed event");
  });
  it("includes the selected time and cut even when it is outside every report category", () => {
    const row = rows([swim("50_FR_SCY", 30000)])[0];
    const text = formatAthleteEventReport(meet, row, "50-free", options);
    expect(text).toContain("Outside cut\n- 50 free: 30.00 SCY; cut 26.50 SCY; +3.50 (13.21%) to cut");
    expect(text).not.toContain("No qualifying events");
    expect(text).not.toContain("100 free");
  });
  it("reports missing times and uncertain identity for the selected event", () => {
    const missingTime = formatAthleteEventReport(meet, rows([])[0], "50-free", options);
    expect(missingTime).toContain("No recorded time\n- 50 free: no recorded time; cut 26.50 SCY");
    const unknown = rows([], meet, [{ ...athlete, athleteId: null }])[0];
    const text = formatAthleteEventReport(meet, unknown, "50-free", options);
    expect(text).toContain("Missing athlete details");
    expect(text).toContain("Not fully assessed: Alice Example.");
    expect(text).not.toContain("Outside cut");
  });
  it("preserves bonus entry distances and meet eligibility without other event breakdowns", () => {
    const boise = coachMeets.find((item): item is MeetDefinition => item.id === "wz-scy-seniors-boise-2027" && item.state !== "scheduled")!;
    const row = rows([
      swim("50_FR_SCY", 26090, { id: "qualifier" }),
      swim("100_FL_SCY", 62000, { id: "comparison" }),
      swim("50_FL_LCM", 40000, { id: "entry" }),
    ], boise)[0];
    const text = formatAthleteEventReport(boise, row, "50-fly", options);
    expect(text).toContain("50 fly: 1:02.00 SCY (100y fly); cut 1:01.09 SCY");
    expect(text).toContain("50 fly: 40.00 LCM");
    expect(text).not.toContain("50 free:");
    const excluded = { ...row, meetExclusion: { status: "excluded" as const, reason: "A meet-wide standard applies.", matches: [{ swim: swim("100_FR_SCY", 50000), cut: { gender: "F" as const, eventCode: "100_FR_SCY", timeMs: 51000 } }] } };
    const excludedText = formatAthleteEventReport(boise, excluded, "50-fly", options);
    expect(excludedText).toContain("Ineligible for this meet: A meet-wide standard applies.");
    expect(excludedText).toContain("50 fly:");
    expect(excludedText).not.toContain("100 free:");
    expect(excludedText).not.toContain("Qualified events");
  });
  it("does not describe missing-profile athletes as conclusively unqualified", () => {
    const unknown = { ...athlete, athleteId: null, name: "Unknown Athlete", gender: null };
    const result = rows([], meet, [unknown]);
    const text = formatGroupReport(meet, result, "qualified", options);
    expect(text).toContain("No qualifying events found in assessed records.");
    expect(text).toContain("Not fully assessed: Unknown Athlete.");
    expect(text).not.toContain("not qualified");
    expect(formatAthleteReport(meet, result[0], options)).toContain("No linked results profile");
  });
  it("trusts recorded times in copied event and group reports", () => {
    const result = rows([swim("50_FR_SCY", 25000, { officialAssumed: true })]);
    expect(formatEventReport(meet, result, "50-free", options)).not.toContain("verify time");
    expect(formatGroupReport(meet, result, "qualified", options)).not.toContain("verify time");
  });
  it("distinguishes maximum-time eligibility, close to dequalifying, and dequalified swimmers", () => {
    const definition: MeetDefinition = {
      ...meet, name: "Maximum-time meet", rules: { ...meet.rules, qualificationMode: "maximum", estimatedEntryTimes: true, bonusLimit: 0, meetIndividualLimit: 8 },
      events: [{ id: "50-free", label: "50 free", day: "2027-01-14", distance: 50, bonusAllowed: false, entryEventCodes: ["50_FR_SCY"], cuts: [{ gender: "F", eventCode: "50_FR_SCY", timeMs: 26500 }] }],
    };
    const close = rows([swim("50_FR_SCY", 27000)], definition);
    const text = formatAthleteReport(definition, close[0], options);
    expect(text).toContain("Eligible events");
    expect(text).toContain("entry 27.00 SCY");
    expect(text).toContain("Close to dequalifying (within 3%)");
    expect(text).toContain("Close swimmers remain eligible");
    expect(text).toContain("8 individual events total");
    expect(text).not.toContain("Bonus options");
    expect(formatGroupReport(definition, close, "close", options)).toContain("Alice Example");
    const tooFast = rows([swim("50_FR_SCY", 26000)], definition);
    expect(formatGroupReport(definition, tooFast, "qualified", options)).toContain("0 swimmers");
    expect(formatEventReport(definition, tooFast, "50-free", options)).toContain("Dequalified events\n- Alice");
    const firstTime = rows([], definition);
    expect(formatGroupReport(definition, firstTime, "qualified", options)).toContain("estimated entry time needed");
  });
  it("keeps entry times separate from corresponding-distance dequalifying times", () => {
    const definition: MeetDefinition = {
      ...meet, rules: { ...meet.rules, qualificationMode: "maximum", estimatedEntryTimes: true, bonusLimit: 0 },
      events: [{ id: "50-free", label: "50 free", day: "2027-01-14", distance: 50, bonusAllowed: false, entryEventCodes: ["50_FR_SCY"], cuts: [{ gender: "F", eventCode: "100_FR_SCY", timeMs: 59000 }] }],
    };
    const result = rows([swim("50_FR_SCY", 28000, { id: "entry" }), swim("100_FR_SCY", 60000, { id: "comparison" })], definition);
    const text = formatGroupReport(definition, result, "qualified", options);
    expect(text).toContain("50 free: entry 28.00 SCY; comparison 1:00.00 SCY (100y free); dequalifying cut 59.00 SCY");
    expect(formatGroupReport(definition, rows([], definition), "qualified", options))
      .toContain("estimated entry time needed; dequalifying cut 59.00 SCY (100y free)");
  });
  it("holds uncertain meet-day ages for review and excludes age-ineligible events", () => {
    const definition: MeetDefinition = { ...meet, events: [{ ...meet.events[0], minAge: 13 }] };
    const uncertain = { ...athlete, age: null, ageMin: 12, ageMax: 13 };
    const unassessed = formatEventReport(definition, rows([swim("50_FR_SCY", 25000)], definition, [uncertain]), definition.events[0].id, options);
    expect(unassessed).toContain("Not fully assessed: Alice Example.");
    expect(unassessed).not.toContain("- Alice Example");
    const tooYoung = formatGroupReport(definition, rows([swim("50_FR_SCY", 25000)], definition, [{ ...athlete, age: 12 }]), "qualified", options);
    expect(tooYoung).toContain("0 swimmers");
    expect(tooYoung).not.toContain("Alice Example");
  });
  it("copies the full team once, including athletes with no assessed qualifiers", () => {
    const people = [athlete, { ...athlete, id: "b", athleteId: null, name: "Unknown Athlete" }];
    const result = rows([swim("50_FR_SCY", 25000)], meet, people);
    const text = formatTeamReport(meet, result, options);
    expect(text).toContain("Full-team report - 2 swimmers");
    expect(text).toContain("Alice Example (Women)");
    expect(text).toContain("Unknown Athlete (Women)");
    expect(text).toContain("50 free: 25.00 SCY");
    expect(text).toContain("No linked results profile");
    expect(text.match(/Report as of/g)).toHaveLength(1);
    expect(text.match(/Bonus options, not entries/g)).toHaveLength(1);
    expect(formatGroupReport(meet, result, "all", options)).toEqual(text);
  });
  it("orders category copies by event count, then athlete name", () => {
    const people = [athlete, { ...athlete, id: "z", athleteId: "z", name: "Zoe Example" }];
    const result = rows([
      swim("50_FR_SCY", 25000),
      swim("50_FR_SCY", 25000, { athleteId: "z", id: "z1" }),
      swim("100_FR_SCY", 58000, { athleteId: "z", id: "z2" }),
    ], meet, people);
    const text = formatGroupReport(meet, result, "qualified", options);
    expect(text.indexOf("Zoe Example")).toBeLessThan(text.indexOf("Alice Example"));
  });
  it("copies the dequalified section without including still-eligible athletes", () => {
    const definition: MeetDefinition = {
      ...meet, rules: { ...meet.rules, qualificationMode: "maximum", estimatedEntryTimes: true, bonusLimit: 0 },
      events: [{ id: "50-free", label: "50 free", day: "2027-01-14", distance: 50, bonusAllowed: false, entryEventCodes: ["50_FR_SCY"], cuts: [{ gender: "F", eventCode: "50_FR_SCY", timeMs: 26500 }] }],
    };
    const people = [athlete, { ...athlete, id: "b", athleteId: "b", name: "Still Eligible" }];
    const result = rows([swim("50_FR_SCY", 26500), swim("50_FR_SCY", 28000, { athleteId: "b" })], definition, people);
    const text = formatGroupReport(definition, result, "dequalified", options);
    expect(text).toContain("All dequalified events - 1 swimmer");
    expect(text).toContain("Alice Example");
    expect(text).toContain("dequalifying cut 26.50 SCY");
    expect(text).not.toContain("Still Eligible");
  });
  it("copies the actual Boise bonus event time rather than its alternate-distance comparison", () => {
    const boise = coachMeets.find((item): item is MeetDefinition => item.id === "wz-scy-seniors-boise-2027" && item.state !== "scheduled")!;
    const result = rows([
      swim("50_FR_SCY", 26090, { id: "qualifier" }),
      swim("100_FL_SCY", 62000, { id: "comparison" }),
      swim("50_FL_LCM", 40000, { id: "entry", officialAssumed: true }),
    ], boise);
    const bonusText = formatGroupReport(boise, result, "bonuses", options);
    expect(bonusText).toContain("50 fly: 40.00 LCM");
    expect(bonusText).not.toContain("50 fly: 1:02.00");
    expect(formatGroupReport(boise, result, "close", { ...options, includeAlreadyIn: true })).toContain("50 fly: 1:02.00 SCY (100y fly); cut 1:01.09 SCY");
    for (const text of [bonusText, formatTeamReport(boise, result, options), formatEventReport(boise, result, "50-fly", options), formatAthleteReport(boise, result[0], options)]) {
      expect(text).toContain(boise.reportNotice);
    }
  });
});
