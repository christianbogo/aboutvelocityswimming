import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { validateMeet } from "@/lib/coach/validate";
import type { CoachAthlete, CoachSnapshot, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const base = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "pn-age-group-regionals-2027")!;
const meet: MeetDefinition = { ...base, exclusion: {
  label: "Test Sectional standard", minAge: 15, qualificationStart: null, qualificationEnd: null, source: base.source,
  cuts: [{ gender: "F", eventCode: "1000_FR_SCY", timeMs: 610000 }, { gender: "F", eventCode: "400_FR_LCM", timeMs: 270000 }],
} };
const athlete: CoachAthlete = { id: "roster-test", athleteId: "athlete-test", name: "Test Swimmer", group: "Seniors", gender: "F", age: 15 };
const swim = (eventCode: string, timeMs: number, extra: Partial<CoachSwim> = {}): CoachSwim => ({
  id: `test-${eventCode}`, athleteId: "athlete-test", eventCode, timeMs, date: "2026-11-01", gender: "F", meetName: "Test Meet", officialAssumed: false, sourceUrl: "https://example.com/results", ...extra,
});
function report(swims: CoachSwim[], person = athlete, definition = meet, extra: Partial<CoachSnapshot> = {}) {
  return buildMeetReport(definition, { athletes: [person], swims, latestSwimDate: "2026-11-01", ...extra }, "2026-12-08");
}

describe("Meet-wide time exclusions", () => {
  it("excludes every event at exact cut, including a distance absent from the Regional program", () => {
    const evidence = swim("1000_FR_SCY", 610000);
    const result = report([swim("50_FR_SCY", 25000), swim("100_FR_SCY", 56000), evidence]);
    const row = result.athletes[0];
    expect(base.events.some(event => event.id === "1000-free")).toBe(false);
    expect(row.meetExclusion).toMatchObject({ status: "excluded", matches: [{ swim: evidence, cut: { timeMs: 610000 } }] });
    expect(row.qualifiedCount).toBe(0);
    expect(row.closeCount).toBe(0);
    expect(row.bonusLimit).toBe(0);
    expect(row.events.every(event => event.status === "meet-ineligible" || event.status === "age-ineligible")).toBe(true);
    expect(row.events.some(event => event.bonusEligible)).toBe(false);
    expect(result.summary.qualified).toBe(0);
    expect(result.summary.close).toBe(0);
  });

  it("applies age 15 inclusively and holds ambiguous ages for verification", () => {
    const swims = [swim("50_FR_SCY", 25000), swim("1000_FR_SCY", 610000)];
    expect(report(swims, { ...athlete, age: 14 }).athletes[0].qualifiedCount).toBeGreaterThan(0);
    expect(report(swims, { ...athlete, age: null, ageMin: 15, ageMax: 16 }).athletes[0].meetExclusion?.status).toBe("excluded");
    for (const person of [{ ...athlete, age: null, ageMin: 14, ageMax: 15 }, { ...athlete, age: null }]) {
      const row = report(swims, person).athletes[0];
      expect(row.meetExclusion?.status).toBe("unknown");
      expect(row.qualifiedCount).toBe(0);
      expect(row.closeCount).toBe(0);
    }
  });

  it("uses actual matching courses/categories and rejects invalid or future swims", () => {
    const regional = swim("50_FR_SCY", 25000);
    for (const evidence of [swim("1000_FR_SCY", 610010), swim("1000_FR_SCM", 600000), swim("400_FR_LCM", 269000, { gender: "M" }), swim("1000_FR_SCY", 600000, { date: "2026-12-09" }), swim("1000_FR_SCY", 0), swim("1000_FR_SCY", NaN)]) {
      expect(report([regional, evidence]).athletes[0].meetExclusion).toBeUndefined();
    }
    expect(report([regional, swim("400_FR_LCM", 270000)]).athletes[0].meetExclusion?.status).toBe("excluded");
    for (const person of [{ ...athlete, gender: null }, { ...athlete, athleteId: null }]) {
      expect(report([regional], person).athletes[0].meetExclusion?.status).toBe("unknown");
    }
  });

  it("keeps exclusion and Regional windows independent and fails closed without the separate data", () => {
    const definition: MeetDefinition = { ...meet, qualificationStart: "2026-10-01", exclusion: { ...meet.exclusion!, qualificationStart: "2025-01-01", qualificationEnd: "2026-09-30" } };
    const regional = swim("50_FR_SCY", 25000);
    const evidence = swim("1000_FR_SCY", 610000, { date: "2026-09-30" });
    expect(report([regional], athlete, definition, { exclusionSwims: [evidence] }).athletes[0].meetExclusion?.status).toBe("excluded");
    expect(report([regional], athlete, definition, { exclusionSwims: [{ ...evidence, date: "2024-12-31" }] }).athletes[0].qualifiedCount).toBeGreaterThan(0);
    expect(report([regional], athlete, definition, { exclusionSwims: [{ ...evidence, date: "2026-10-01" }] }).athletes[0].qualifiedCount).toBeGreaterThan(0);
    expect(report([regional], athlete, definition).athletes[0].meetExclusion?.status).toBe("unknown");
    expect(report([regional], athlete, definition, { exclusionSwims: [{ ...evidence, date: "2025-01-01" }] }).athletes[0].meetExclusion?.status).toBe("excluded");
  });

  it("retains assumed-official evidence for verification and leaves other meets unaffected", () => {
    const swims = [swim("50_FR_SCY", 25000), swim("1000_FR_SCY", 600000, { officialAssumed: true })];
    expect(report(swims).athletes[0].issues.some(issue => issue.includes("assumed official status"))).toBe(true);
    expect(report(swims, athlete, { ...meet, exclusion: undefined }).athletes[0].qualifiedCount).toBeGreaterThan(0);
  });

  it("requires sourced, explicit, nonduplicated exclusion rules", () => {
    expect(() => validateMeet(meet)).not.toThrow();
    for (const exclusion of [
      { ...meet.exclusion, source: {} }, { ...meet.exclusion, minAge: -1 }, { ...meet.exclusion, qualificationStart: undefined },
      { ...meet.exclusion, qualificationStart: "2027-01-01", qualificationEnd: "2026-12-01" },
      { ...meet.exclusion, cuts: [meet.exclusion!.cuts[0], meet.exclusion!.cuts[0]] },
      { ...meet.exclusion, cuts: [{ ...meet.exclusion!.cuts[0], minAge: 16 }] },
    ]) expect(() => validateMeet({ ...meet, exclusion })).toThrow(/exclusion/);
  });
});
