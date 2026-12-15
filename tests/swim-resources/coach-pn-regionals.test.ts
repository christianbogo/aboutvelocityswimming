import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { validateMeet } from "@/lib/coach/validate";
import { formatAthleteReport, formatEventReport, formatGroupReport, formatTeamReport } from "@/lib/coach/report-text";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "pn-age-group-regionals-2027")!;
const athlete: CoachAthlete = { id: "test-roster", athleteId: "test-athlete", name: "Test Swimmer", group: "Age Groupers", gender: "F", age: 12 };
function swim(eventCode: string, timeMs: number, extra: Partial<CoachSwim> = {}): CoachSwim {
  return { id: `test-${eventCode}`, athleteId: "test-athlete", eventCode, timeMs, gender: "F", date: "2026-11-14", meetName: "Test meet", officialAssumed: false, sourceUrl: null, ...extra };
}
function assess(id: string, swims: CoachSwim[], person: CoachAthlete = athlete) {
  return buildMeetReport(meet, { athletes: [person], swims, latestSwimDate: "2026-11-14" }, "2026-12-08").athletes[0].events.find(event => event.eventId === id)!;
}

describe("2027 PN Age Group Regionals published standards", () => {
  it("retains all individual cuts and leaves unpublished entry rules pending", () => {
    expect(meet.state).toBe("standards-published");
    expect(meet.events).toHaveLength(17);
    expect(meet.events.flatMap(event => event.cuts)).toHaveLength(528);
    expect(meet.entryDeadline).toBeNull();
    expect(meet.qualificationStart).toBeNull();
    expect(meet.qualificationEnd).toBeNull();
    expect(meet.rules.dailyIndividualLimit).toBeNull();
    expect(meet.events.every(event => event.day === null && !event.bonusAllowed)).toBe(true);
  });

  it("requires explicit pending-rule notices and keeps reviewed meets strict", () => {
    expect(() => validateMeet(meet)).not.toThrow();
    expect(() => validateMeet({ ...meet, reportNotice: undefined })).toThrow(/notice/);
    expect(() => validateMeet({ ...meet, rules: { ...meet.rules, bonusLimit: 1 } })).toThrow(/bonus/);
    expect(() => validateMeet({ ...meet, events: [{ ...meet.events[0], bonusAllowed: true }] })).toThrow(/bonus/);
    const reviewed = coachMeets.find((item): item is MeetDefinition => item.id === "wa-open-2027" && item.state !== "scheduled")!;
    expect(() => validateMeet({ ...reviewed, entryDeadline: null })).toThrow(/entryDeadline/);
    expect(() => validateMeet({ ...reviewed, rules: { ...reviewed.rules, dailyIndividualLimit: null } })).toThrow(/dailyIndividualLimit/);
    expect(() => validateMeet({ ...reviewed, events: [{ ...reviewed.events[0], day: null }] })).toThrow(/event/);
  });

  it("uses all 84 Spring Sectional individual cuts without Summer-only stroke 50s", () => {
    expect(meet.exclusion?.minAge).toBe(15);
    const cuts = meet.exclusion!.cuts;
    expect(cuts).toHaveLength(84);
    for (const course of ["SCY", "SCM", "LCM"]) expect(cuts.filter(cut => cut.eventCode.endsWith(`_${course}`))).toHaveLength(28);
    expect(cuts.some(cut => /^(50_(BK|BR|FL)|100_IM)_/.test(cut.eventCode))).toBe(false);
    expect(cuts.filter(cut => cut.eventCode === "50_FR_SCY")).toEqual([
      { gender: "F", eventCode: "50_FR_SCY", timeMs: 24990 },
      { gender: "M", eventCode: "50_FR_SCY", timeMs: 22410 },
    ]);
    expect(cuts.find(cut => cut.gender === "M" && cut.eventCode === "100_FR_LCM")?.timeMs).toBe(55890);
  });

  it("excludes an age-15 swimmer at an actual Sectional cut but not one hundredth slower", () => {
    for (const [gender, code, cutoff, eventId] of [["F", "50_FR_SCY", 24990, "50-free"], ["M", "100_FR_LCM", 55890, "100-free"]] as const) {
      const person: CoachAthlete = { ...athlete, gender, age: 15 };
      const result = (timeMs: number) => buildMeetReport(meet, {
        athletes: [person], swims: [swim(code, timeMs, { gender })], latestSwimDate: "2026-11-14",
      }, "2026-12-08").athletes[0];
      const exact = result(cutoff);
      expect(exact.meetExclusion).toMatchObject({ status: "excluded", matches: [{ swim: { eventCode: code, timeMs: cutoff }, cut: { eventCode: code, timeMs: cutoff } }] });
      expect(exact.qualifiedCount).toBe(0);
      expect(exact.events.every(event => ["meet-ineligible", "age-ineligible"].includes(event.status))).toBe(true);
      const slower = result(cutoff + 10);
      expect(slower.meetExclusion).toBeUndefined();
      expect(slower.events.find(event => event.eventId === eventId)?.status).toBe("qualified");
    }
  });

  it("keeps provisional eligibility in every copied scope without inventing entry rules", () => {
    const rows = buildMeetReport(meet, { athletes: [athlete], swims: [swim("50_FR_SCY", 25000)], latestSwimDate: "2026-11-14" }, "2026-12-08").athletes;
    const options = { refreshedAt: "2026-12-08T20:00:00Z", latestSwimDate: "2026-11-14" };
    for (const text of [
      formatAthleteReport(meet, rows[0]), formatEventReport(meet, rows, "50-free", options),
      formatGroupReport(meet, rows, "qualified", options), formatTeamReport(meet, rows, options),
    ]) {
      expect(text).toContain(meet.reportNotice);
      expect(text.toLowerCase()).toContain("meets standard");
      expect(text).toContain("Entry limits pending");
      expect(text).not.toContain("null");
      expect(text).not.toContain("This meet has no bonus events");
      expect(text).not.toContain("Qualified events");
      expect(text).not.toContain("Bonus options");
    }
  });

  it("uses single-year age cuts and the correct girls/boys column order", () => {
    expect(assess("50-free", [swim("50_FR_SCY", 27090)]).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 27100)]).status).toBe("close");
    expect(assess("50-free", [swim("50_FR_SCY", 27090)], { ...athlete, age: 13 })).toMatchObject({ status: "close", cut: { timeMs: 26290 } });
    expect(assess("50-free", [swim("50_FR_SCY", 27090)], { ...athlete, age: 14 }).status).toBe("outside");
    expect(assess("50-free", [swim("50_FR_SCY", 26390, { gender: "M" })], { ...athlete, gender: "M" }).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 26400, { gender: "M" })], { ...athlete, gender: "M" }).status).toBe("close");
    expect(assess("50-free", [swim("50_FR_SCY", 20000)], { ...athlete, age: 19 }).status).toBe("age-ineligible");
  });

  it("uses merged 11–12 cuts but requests verification across single-year boundaries", () => {
    const inferred = { ...athlete, age: null, ageMin: 11, ageMax: 12 };
    expect(assess("200-back", [swim("200_BK_SCY", 145490)], inferred).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 25000)], inferred).status).toBe("unknown");
    expect(assess("200-back", [swim("200_BK_SCY", 140000)], { ...athlete, age: 10 }).status).toBe("age-ineligible");
    expect(assess("100-im", [swim("100_IM_SCY", 60000)], { ...athlete, age: 13 }).status).toBe("age-ineligible");
  });

  it("compares actual meter distances and does not invent an LCM 100 IM cut", () => {
    expect(assess("500-free", [swim("400_FR_LCM", 315890)])).toMatchObject({ status: "qualified", cut: { eventCode: "400_FR_LCM", timeMs: 315890 } });
    expect(assess("500-free", [swim("400_FR_SCM", 309690)]).status).toBe("no-time");
    expect(assess("1650-free", [swim("1500_FR_LCM", 1297190)]).status).toBe("qualified");
    expect(assess("500-free", [swim("500_FR_LCM", 300000)]).status).toBe("no-time");
    expect(assess("100-im", [swim("100_IM_LCM", 60000)]).status).toBe("no-time");
    expect(assess("100-im", [swim("100_IM_SCM", 76190)]).status).toBe("no-time");
  });

  it("keeps unusual published values and distinguishes missing data from no match", () => {
    expect(meet.events.find(event => event.id === "50-fly")?.cuts).toContainEqual(expect.objectContaining({ gender: "F", eventCode: "50_FL_SCM", timeMs: 30190 }));
    expect(assess("50-fly", [swim("50_FL_SCM", 30190)], { ...athlete, age: 15 }).status).toBe("no-time");
    expect(assess("100-breast", [swim("100_BR_SCY", 72190)], { ...athlete, age: 15 }).status).toBe("qualified");
    expect(assess("100-breast", [swim("100_BR_SCY", 72190)], { ...athlete, age: 14 }).status).toBe("close");
    expect(assess("50-free", []).status).toBe("no-time");
    expect(assess("50-free", [], { ...athlete, athleteId: null }).status).toBe("unknown");
    expect(assess("50-free", [swim("50_FR_SCY", 25000, { date: "2027-01-01" })]).status).toBe("no-time");
    const report = buildMeetReport(meet, { athletes: [athlete], swims: [swim("50_FR_SCY", 25000)], latestSwimDate: "2026-11-14" }, "2026-12-08");
    expect(report.athletes[0].events.some(event => event.bonusEligible)).toBe(false);
  });
});
