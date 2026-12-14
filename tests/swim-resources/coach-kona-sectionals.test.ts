import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { formatAthleteReport, formatTeamReport } from "@/lib/coach/report-text";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "nw-speedo-sectionals-kona-2027")!;
const athlete: CoachAthlete = { id: "roster", athleteId: "swimmer", name: "Test Swimmer", group: "Seniors", gender: "F", age: 17 };
const swim = (eventCode: string, timeMs: number, date = "2026-12-05", gender: "F" | "M" = "F"): CoachSwim => ({
  id: eventCode, athleteId: "swimmer", eventCode, timeMs, date, gender, meetName: "Test meet", officialAssumed: false, sourceUrl: null,
});
function report(swims: CoachSwim[], person = athlete) {
  return buildMeetReport(meet, { athletes: [person], swims, latestSwimDate: null }, "2027-03-18").athletes[0];
}
function assess(eventId: string, swims: CoachSwim[], person = athlete) {
  return report(swims, person).events.find(event => event.eventId === eventId)!;
}

describe("2027 Northwest Speedo Sectionals Kona source rules", () => {
  it("imports 14 scheduled events and all 84 distinct individual standards", () => {
    expect(meet.state).toBe("reviewed");
    expect(meet.events).toHaveLength(14);
    const cuts = meet.events.flatMap(event => event.cuts);
    expect(cuts).toHaveLength(96);
    const unique = new Set(cuts.map(cut => JSON.stringify(cut)));
    expect(unique.size).toBe(84);
    for (const course of ["SCY", "SCM", "LCM"]) expect(cuts.filter(cut => cut.eventCode.endsWith(course))).toHaveLength(32);
    expect(meet.events.filter(event => event.day === "2027-03-18").map(event => event.id)).toEqual(["100-free", "1000-free", "200-breast", "200-back"]);
    expect(meet.events.filter(event => event.day === "2027-03-19").map(event => event.id)).toEqual(["200-free", "100-back", "400-im"]);
    expect(meet.events.filter(event => event.day === "2027-03-20").map(event => event.id)).toEqual(["100-fly", "500-free", "100-breast"]);
    expect(meet.events.filter(event => event.day === "2027-03-21").map(event => event.id)).toEqual(["200-fly", "50-free", "1650-free", "200-im"]);
    expect(meet.entryDeadline).toBe("2027-03-10T23:59:00-08:00");
    expect(meet.rules).toMatchObject({ bonusLimit: 2, bonusRequiresQualified: 1, bonusNoTime: false, dailyIndividualLimit: 3, meetIndividualLimit: 6 });
  });

  it("uses the exact sex/course cuts, inclusive equality, and a coaching close threshold", () => {
    for (const [code, time] of [["50_FR_SCY", 24990], ["50_FR_LCM", 28440]] as const) {
      expect(assess("50-free", [swim(code, time)]).status).toBe("qualified");
      expect(assess("50-free", [swim(code, time + 10)])).toMatchObject({ status: "close", gapMs: 10 });
    }
    expect(assess("50-free", [swim("50_FR_SCY", 22410, undefined, "M")], { ...athlete, gender: "M" }).status).toBe("qualified");
    expect(assess("50-free", [swim("50_FR_SCY", 28000)]).status).toBe("outside");
    expect(assess("50-free", []).status).toBe("no-time");
    expect(assess("50-free", [swim("50_FR_SCY", 24990)], { ...athlete, athleteId: null }).status).toBe("unknown");
    expect(assess("50-free", [], { ...athlete, gender: null }).status).toBe("unknown");
  });

  it("includes both regular window endpoints and excludes the separately reviewed late-qualifier period", () => {
    for (const date of ["2025-12-01", "2027-03-10"]) expect(assess("50-free", [swim("50_FR_SCY", 24990, date)]).status).toBe("qualified");
    for (const date of ["2025-11-30", "2027-03-11", "2027-03-14"]) expect(assess("50-free", [swim("50_FR_SCY", 24990, date)]).status).toBe("no-time");
    expect(meet.reportNotice).toMatch(/March 11–14 first-time qualifiers, late entries and bonus-to-qualified changes require manual review/);
    expect(meet.reportNotice).toMatch(/March 14 at 11:59 p.m. Pacific/);
  });

  it("allows either distance standard to open both distance events without converting times", () => {
    for (const [code, time] of [["1000_FR_SCY", 652090], ["800_FR_LCM", 588190], ["1650_FR_SCY", 1099780], ["1500_FR_LCM", 1134490]] as const) {
      for (const id of ["1000-free", "1650-free"]) expect(assess(id, [swim(code, time)])).toMatchObject({ status: "qualified", swim: { eventCode: code } });
    }
    expect(assess("500-free", [swim("400_FR_LCM", 283210)]).status).toBe("qualified");
    expect(assess("500-free", [swim("500_FR_LCM", 200000)]).status).toBe("no-time");
    expect(assess("1650-free", [swim("500_FR_SCY", 300000)]).status).toBe("no-time");
  });

  it("requires one qualifier and an in-window time for bonuses, including accepted distance alternatives", () => {
    const qualifier = swim("50_FR_SCY", 24990);
    expect(report([swim("100_FR_SCY", 60000)]).bonusLimit).toBe(0);
    const row = report([qualifier, swim("100_FR_SCY", 60000), swim("800_FR_LCM", 620000), swim("100_BK_SCY", 70000, "2025-11-30")]);
    expect(row.bonusLimit).toBe(2);
    expect(row.events.find(event => event.eventId === "50-free")?.bonusEligible).toBe(false);
    for (const id of ["100-free", "1000-free", "1650-free"]) expect(row.events.find(event => event.eventId === id)?.bonusEligible).toBe(true);
    for (const id of ["100-back", "200-free"]) expect(row.events.find(event => event.eventId === id)?.bonusEligible).toBe(false);
    expect(meet.reportNotice).toContain("Bonus times must be in SWIMS");
  });

  it("does not turn the age-18-and-under D final into an entry-age restriction", () => {
    for (const age of [12, 18, 19, 25, null]) expect(assess("50-free", [swim("50_FR_SCY", 24990)], { ...athlete, age }).status).toBe("qualified");
    expect(meet.reportNotice).toContain("Para standards require separate classification review");
  });

  it("preserves actual alternate distances, bonus limits and late exceptions in copied reports", () => {
    const row = report([swim("800_FR_LCM", 588190), swim("100_FR_SCY", 60000)]);
    const options = { closePercent: 3, refreshedAt: "2026-12-09T20:00:00Z", latestSwimDate: "2026-12-05" };
    const individual = formatAthleteReport(meet, row, options);
    expect(individual).toMatch(/1650 Free\n[^\n]+\n✓ LCM \(800m free\): 9:48.19/);
    expect(individual).toContain("Choose up to 2");
    const team = formatTeamReport(meet, [row], options);
    expect(team).toMatch(/1650 free: 9:48.19 LCM \(800m free\)/);
    expect(team).toContain("up to 2 per swimmer with 1 qualifying event");
    for (const text of [individual, team]) {
      expect(text).toContain("3 individual events per day; 6 individual events total");
      expect(text).toContain(meet.reportNotice);
    }
    expect(meet.notes.join(" ")).toMatch(/cover prints OME opening October 26, 2027/);
    expect(meet.notes.join(" ")).toMatch(/page 6 twice states October 26, 2026/);
  });
});
