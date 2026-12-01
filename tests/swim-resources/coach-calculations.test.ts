import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { validateMeet, validateMeets } from "@/lib/coach/validate";
import type { CoachAthlete, CoachSnapshot, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets[0];
const athlete: CoachAthlete = { id: "roster-1", athleteId: "athlete-1", name: "Test Swimmer", group: "Seniors", gender: "F", age: 15 };
function swim(eventCode: string, timeMs: number, extra: Partial<CoachSwim> = {}): CoachSwim {
  return { id: `result-${eventCode}-${timeMs}`, athleteId: "athlete-1", eventCode, gender: "F", timeMs, date: "2026-11-14", meetName: "Test meet", officialAssumed: false, sourceUrl: null, ...extra };
}
function report(swims: CoachSwim[], definition: MeetDefinition = meet, person: CoachAthlete = athlete) {
  const snapshot: CoachSnapshot = { athletes: [person], swims, latestSwimDate: "2026-11-14" };
  return buildMeetReport(definition, snapshot, "2026-12-01");
}
function event(swims: CoachSwim[], id = "50-free", definition: MeetDefinition = meet, person = athlete) {
  return report(swims, definition, person).athletes[0].events.find(item => item.eventId === id)!;
}

describe("Coach live qualification", () => {
  it("has all 68 course/category cuts and accepts exact cuts", () => {
    expect(meet.events).toHaveLength(17);
    expect(meet.events.flatMap(item => item.cuts)).toHaveLength(68);
    for (const target of meet.events) for (const cut of target.cuts) {
      expect(event([swim(cut.eventCode, cut.timeMs, { gender: cut.gender })], target.id, meet, { ...athlete, gender: cut.gender }).status).toBe("qualified");
    }
  });
  it("compares actual SCY and LCM independently, preferring qualifying SCY", () => {
    expect(event([swim("50_FR_SCY", 26510), swim("50_FR_LCM", 29990)]).swim?.eventCode).toBe("50_FR_LCM");
    expect(event([swim("50_FR_SCY", 26500), swim("50_FR_LCM", 28000)]).swim?.eventCode).toBe("50_FR_SCY");
    expect(event([swim("50_FR_SCM", 25000)]).status).toBe("no-time");
  });
  it("uses the distance counterpart without converting times", () => {
    expect(event([swim("800_FR_LCM", 615250)], "1000-free").status).toBe("qualified");
    expect(event([swim("800_FR_LCM", 615250)], "1000-free").swim?.timeMs).toBe(615250);
    expect(event([swim("1000_FR_LCM", 615250)], "1000-free").status).toBe("no-time");
  });
  it("shows the closest percentage across courses and distinguishes outside", () => {
    const assessment = event([swim("50_FR_SCY", 27295), swim("50_FR_LCM", 30600)]);
    expect(assessment.status).toBe("close");
    expect(assessment.swim?.eventCode).toBe("50_FR_LCM");
    expect(assessment.gapPercent).toBe(2);
    expect(event([swim("50_FR_SCY", 27295)]).status).toBe("close");
    expect(event([swim("50_FR_SCY", 27300)]).status).toBe("outside");
  });
  it("recalculates qualified and bonus eligibility when live times change", () => {
    const before = report([swim("50_FR_SCY", 26600)]).athletes[0];
    expect(before.bonusLimit).toBe(0);
    expect(before.events.some(item => item.bonusEligible)).toBe(false);
    const after = report([swim("50_FR_SCY", 26500)]).athletes[0];
    expect(after.bonusLimit).toBe(3);
    expect(after.events.find(item => item.eventId === "100-fly")?.bonusEligible).toBe(true);
    expect(after.events.find(item => item.eventId === "50-free")?.bonusEligible).toBe(false);
    for (const id of ["400-im", "500-free", "1000-free", "1650-free"]) expect(after.events.find(item => item.eventId === id)?.bonusEligible).toBe(false);
  });
  it("does not permit no-time bonuses when another announcement prohibits them", () => {
    const changed = { ...meet, rules: { ...meet.rules, bonusNoTime: false } };
    expect(event([swim("50_FR_SCY", 26000)], "100-fly", changed).bonusEligible).toBe(false);
    expect(event([swim("50_FR_SCY", 26000), swim("100_FL_SCY", 70000)], "100-fly", changed).bonusEligible).toBe(true);
  });
  it("treats missing identities/categories as unknown, not bonus or unqualified", () => {
    for (const person of [{ ...athlete, athleteId: null }, { ...athlete, gender: null }]) {
      const result = report([swim("50_FR_SCY", 25000)], meet, person);
      expect(result.athletes[0].events.every(item => item.status === "unknown" && !item.bonusEligible)).toBe(true);
      expect(result.summary.needsReview).toBe(1);
    }
    expect(report([swim("50_FR_SCY", 25000)], meet, { ...athlete, age: null }).athletes[0].issues).toHaveLength(0);
  });
  it("applies age/category restrictions without guessing", () => {
    const changed = { ...meet, events: [ { ...meet.events[4], cuts: [{ gender: "F" as const, eventCode: "50_FR_SCY", timeMs: 26500, minAge: 13, maxAge: 14 }] }] };
    expect(event([swim("50_FR_SCY", 25000)], "50-free", changed, { ...athlete, age: null }).status).toBe("unknown");
    expect(event([swim("50_FR_SCY", 25000)], "50-free", changed, { ...athlete, age: 14 }).status).toBe("qualified");
    expect(event([swim("50_FR_SCY", 25000)], "50-free", changed, { ...athlete, age: 15 }).status).toBe("outside");
    expect(event([swim("50_FR_SCY", 25000, { gender: "M" })]).status).toBe("no-time");
  });
  it("enforces inclusive dates and rejects future, malformed and nonpositive results", () => {
    const window = { ...meet, qualificationStart: "2026-01-01", qualificationEnd: "2026-11-30" };
    for (const date of ["2026-01-01", "2026-11-30"]) expect(event([swim("50_FR_SCY", 25000, { date })], "50-free", window).status).toBe("qualified");
    for (const date of ["2025-12-31", "2026-12-01", "2027-01-01", "unknown"]) expect(event([swim("50_FR_SCY", 25000, { date })], "50-free", window).status).toBe("no-time");
    expect(event([swim("50_FR_SCY", 25000, { date: "2026-12-02" })]).status).toBe("no-time");
    for (const value of [0, -1, NaN]) expect(event([swim("50_FR_SCY", value)]).status).toBe("no-time");
  });
  it("flags provenance uncertainty and keeps close nonqualifiers separate", () => {
    const qualified = report([swim("50_FR_SCY", 25000, { officialAssumed: true }), swim("100_FR_SCY", 60000)]);
    expect(qualified.summary).toMatchObject({ qualified: 1, close: 0, needsReview: 1 });
    expect(report([swim("50_FR_SCY", 26600)]).summary).toMatchObject({ qualified: 0, close: 1 });
  });
});

describe("Coach manifest validation", () => {
  it("validates the published registry and rejects duplicate meet IDs", () => {
    expect(() => validateMeets(coachMeets)).not.toThrow();
    expect(() => validateMeets([meet, meet])).toThrow(/Duplicate/);
  });
  it("rejects incomplete sources, converted courses, reversed dates and out-of-meet events", () => {
    expect(() => validateMeet({ ...meet, source: { ...meet.source, sha256: "" } })).toThrow();
    expect(() => validateMeet({ ...meet, qualificationStart: "2026-11-30", qualificationEnd: "2026-01-01" })).toThrow();
    expect(() => validateMeet({ ...meet, events: [{ ...meet.events[0], day: "2027-01-18" }] })).toThrow();
    expect(() => validateMeet({ ...meet, events: [{ ...meet.events[0], cuts: [{ gender: "F", eventCode: "800_FR_SCM", timeMs: 620000 }] }] })).toThrow();
  });
});
