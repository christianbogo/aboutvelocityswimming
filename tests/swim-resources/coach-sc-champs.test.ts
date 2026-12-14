import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { formatAthleteReport } from "@/lib/coach/report-text";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "ies-sc-champs-2027")!;
const athlete: CoachAthlete = { id: "roster", athleteId: "swimmer", name: "Test Swimmer", group: "Juniors", gender: "F", age: 13 };
const swim = (eventCode: string, timeMs: number, date = "2026-12-05", gender: "F" | "M" = "F"): CoachSwim => ({
  id: eventCode, athleteId: "swimmer", eventCode, timeMs, date, gender, meetName: "Test meet", officialAssumed: false, sourceUrl: null,
});
function report(swims: CoachSwim[], person = athlete) {
  return buildMeetReport(meet, { athletes: [person], swims, latestSwimDate: null }, "2027-02-26").athletes[0];
}
function assess(eventId: string, swims: CoachSwim[], person = athlete) {
  return report(swims, person).events.find(event => event.eventId === eventId)!;
}

describe("2027 IES SC Champs announcement", () => {
  it("replaces the placeholder with all 292 source cuts and 36 alternate-distance references", () => {
    expect(meet.state).toBe("reviewed");
    expect(meet.events).toHaveLength(17);
    const cuts = meet.events.flatMap(event => event.cuts);
    expect(cuts).toHaveLength(328);
    expect(cuts.filter(cut => cut.eventCode.endsWith("SCY"))).toHaveLength(110);
    expect(cuts.filter(cut => cut.eventCode.endsWith("SCM"))).toHaveLength(110);
    expect(cuts.filter(cut => cut.eventCode.endsWith("LCM"))).toHaveLength(108);
    expect(meet.events.filter(event => event.day === "2027-02-26").map(event => event.id)).toEqual(["200-im", "50-back", "200-fly", "100-breast", "50-free", "500-free"]);
    expect(meet.events.filter(event => event.day === "2027-02-27").map(event => event.id)).toEqual(["200-breast", "100-back", "200-free", "100-fly", "50-breast", "400-im"]);
    expect(meet.events.filter(event => event.day === "2027-02-28").map(event => event.id)).toEqual(["100-im", "200-back", "50-fly", "100-free", "1650-free"]);
    expect(meet.entryDeadline).toBe("2027-02-17T22:00:00-08:00");
    expect(meet.rules).toMatchObject({ bonusLimit: 0, bonusNoTime: false, dailyIndividualLimit: 3, meetIndividualLimit: 8 });
  });

  it("accepts the exact published cut and distinguishes close, outside and no-time", () => {
    expect(assess("50-free", [swim("50_FR_SCY", 32490)]).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 32500)])).toMatchObject({ status: "close", gapMs: 10 });
    expect(assess("50-free", [swim("50_FR_SCY", 35000)]).status).toBe("outside");
    expect(assess("50-free", []).status).toBe("no-time");
    expect(assess("50-free", [swim("50_FR_SCY", 29890, undefined, "M")], { ...athlete, gender: "M" }).status).toBe("qualified");
  });

  it("uses the published ages, including younger swimmers and the 15–19 table", () => {
    for (const age of [8, 10, 11, 12]) expect(assess("50-free", [swim("50_FR_SCY", 33990)], { ...athlete, age }).status).toBe("qualified");
    for (const age of [15, 16, 17, 18, 19]) expect(assess("100-free", [swim("100_FR_SCY", 68790)], { ...athlete, age }).status).toBe("qualified");
    expect(assess("100-free", [swim("100_FR_SCY", 68790)], { ...athlete, age: 20 }).status).toBe("age-ineligible");
    expect(meet.reportNotice).toMatch(/NCAA\/NAIA and disability age-limit exceptions require manual review/);
    for (const id of ["200-back", "200-breast", "200-fly", "500-free", "1650-free", "400-im"]) {
      expect(assess(id, [], { ...athlete, age: 10 }).status).toBe("age-ineligible");
      expect(assess(id, [], { ...athlete, age: 11 }).status).toBe("no-time");
    }
    expect(assess("100-im", [], { ...athlete, age: 12 }).status).toBe("no-time");
    expect(assess("100-im", []).status).toBe("age-ineligible");
    expect(assess("50-free", [], { ...athlete, age: null }).status).toBe("unknown");
    expect(assess("50-free", [], { ...athlete, athleteId: null }).status).toBe("unknown");
    expect(assess("50-free", [], { ...athlete, age: null, ageMin: 12, ageMax: 13 }).status).toBe("unknown");
  });

  it("allows corresponding 100 qualifiers for stroke 50s only from age 13", () => {
    for (const [id, code, cut] of [["50-back", "100_BK_SCY", 76890], ["50-fly", "100_FL_LCM", 87190]] as const) {
      expect(assess(id, [swim(code, cut)]).status).toBe("qualified");
      expect(assess(id, [swim(code, cut + 10)]).status).toBe("close");
      expect(assess(id, [swim(code, cut)], { ...athlete, age: 12 }).status).toBe("no-time");
    }
    expect(assess("50-fly", [swim("100_FL_SCY", 74390)], { ...athlete, age: 19 }).status).toBe("qualified");
    const text = formatAthleteReport(meet, report([swim("100_BK_SCY", 76890)]), { closePercent: 3, refreshedAt: "2026-12-09T18:00:00Z", latestSwimDate: "2026-12-05" });
    expect(text).toContain("50 Back\n✓ SCY (100y back): 1:16.89");
    expect(text).toContain("This meet has no bonus events.");
    expect(text).not.toContain("BONUS OPTIONS");
    expect(text).toContain("3 individual events per day; 8 individual events total.");
    expect(text).toContain(meet.reportNotice);
  });

  it("uses real LCM distances and preserves unused SCM source values", () => {
    expect(assess("500-free", [swim("400_FR_LCM", 368090)]).status).toBe("qualified");
    expect(meet.events.find(event => event.id === "1650-free")?.cuts).toContainEqual(expect.objectContaining({ gender: "F", eventCode: "1500_FR_SCM", timeMs: 1391290 }));
    expect(assess("1650-free", [swim("1500_FR_SCM", 1391290)], { ...athlete, age: 12 }).status).toBe("no-time");
    expect(meet.events.find(event => event.id === "1650-free")?.cuts).toContainEqual(expect.objectContaining({ gender: "F", eventCode: "1500_FR_SCM", timeMs: 1288390 }));
    expect(assess("1650-free", [swim("1500_FR_SCM", 1288390)], { ...athlete, age: 19 }).status).toBe("no-time");
    expect(assess("500-free", [swim("500_FR_LCM", 300000)]).status).toBe("no-time");
    expect(assess("100-im", [swim("100_IM_LCM", 60000)], { ...athlete, age: 12 }).status).toBe("no-time");
  });

  it("has no achievement window or bonus entries, but rejects future swims", () => {
    expect(meet.qualificationStart).toBeNull();
    expect(meet.qualificationEnd).toBeNull();
    expect(assess("50-free", [swim("50_FR_SCY", 30000, "2020-01-01")]).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 30000, "2027-02-27")]).status).toBe("no-time");
    const row = report([swim("50_FR_SCY", 30000), swim("100_FR_SCY", 80000)]);
    expect(row.bonusLimit).toBe(0);
    expect(row.events.some(event => event.bonusEligible)).toBe(false);
  });
});
