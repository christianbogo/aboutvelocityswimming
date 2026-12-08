import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "mountain-west-age-group-2027")!;
const athlete: CoachAthlete = { id: "roster", athleteId: "swimmer", name: "Test Swimmer", group: "Juniors", gender: "F", age: 11 };
const swim = (eventCode: string, timeMs: number, date = "2026-11-14"): CoachSwim => ({
  id: eventCode, athleteId: "swimmer", eventCode, timeMs, date, gender: "F", meetName: "Test meet", officialAssumed: false, sourceUrl: null,
});
function assess(eventId: string, swims: CoachSwim[], person = athlete) {
  return buildMeetReport(meet, { athletes: [person], swims, latestSwimDate: null }, "2027-03-25").athletes[0].events.find(event => event.eventId === eventId)!;
}

describe("2027 Mountain West source rules", () => {
  it("retains all published individual standards and scheduled event days", () => {
    expect(meet.events).toHaveLength(17);
    const cuts = meet.events.flatMap(event => event.cuts);
    expect(cuts.filter(cut => cut.eventCode.endsWith("SCY"))).toHaveLength(132);
    expect(cuts.filter(cut => cut.eventCode.endsWith("LCM"))).toHaveLength(126);
    expect(cuts.some(cut => cut.eventCode.endsWith("SCM"))).toBe(false);
    expect(meet.events.filter(event => event.day === "2027-03-25").map(event => event.id)).toEqual(["500-free"]);
    expect(meet.entryDeadline).toBe("2027-03-16T23:59:00-06:00");
  });

  it("uses the merged 10-and-under/11 distance cut but the separate age-12 cut", () => {
    for (const age of [10, 11]) expect(assess("500-free", [swim("500_FR_SCY", 391790)], { ...athlete, age }).status).toBe("qualified");
    expect(assess("500-free", [swim("500_FR_SCY", 391790)], { ...athlete, age: 12 }).status).toBe("outside");
    expect(assess("500-free", [swim("500_FR_SCY", 391790)], { ...athlete, age: null, ageMin: 11, ageMax: 12 }).status).toBe("unknown");
  });

  it("uses actual meter counterparts without inventing SCM or alternate-distance cuts", () => {
    expect(assess("500-free", [swim("400_FR_LCM", 339790)]).status).toBe("qualified");
    expect(assess("1650-free", [swim("1500_FR_LCM", 1324990)]).status).toBe("qualified");
    expect(assess("1650-free", [swim("800_FR_LCM", 500000)]).status).toBe("no-time");
    expect(assess("50-free", [swim("50_FR_SCM", 20000)]).status).toBe("no-time");
  });

  it("enforces age-specific offered events and requests unknown age verification", () => {
    expect(assess("200-fly", [swim("200_FL_SCY", 160000)], { ...athlete, age: 10 }).status).toBe("age-ineligible");
    expect(assess("50-fly", [swim("50_FL_SCY", 30000)], { ...athlete, age: 13 }).status).toBe("age-ineligible");
    expect(assess("100-im", [swim("100_IM_SCY", 60000)], { ...athlete, age: 13 }).status).toBe("age-ineligible");
    expect(assess("50-free", [swim("50_FR_SCY", 20000)], { ...athlete, age: 15 }).status).toBe("age-ineligible");
    expect(assess("50-free", [], { ...athlete, age: null }).status).toBe("unknown");
  });

  it("uses the host 11–12 fly values and keeps the conflicting source visible", () => {
    expect(assess("200-fly", [swim("200_FL_SCY", 170290)]).status).toBe("qualified");
    expect(assess("200-fly", [swim("200_FL_SCY", 170300)])).toMatchObject({ status: "close", gapMs: 10 });
    expect(assess("200-fly", [swim("200_FL_LCM", 195990)]).status).toBe("qualified");
    expect(meet.reportNotice).toMatch(/11–12 200 fly.*conflict/);
  });

  it("includes both qualifying-window endpoints and rejects swims outside them", () => {
    for (const date of ["2025-12-01", "2027-03-16"]) expect(assess("50-free", [swim("50_FR_SCY", 29890, date)]).status).toBe("qualified");
    for (const date of ["2025-11-30", "2027-03-17"]) expect(assess("50-free", [swim("50_FR_SCY", 29890, date)]).status).toBe("no-time");
    expect(assess("500-free", [swim("50_FR_SCY", 29890), swim("500_FR_SCY", 400000)]).bonusEligible).toBe(false);
    expect(assess("100-free", [swim("50_FR_SCY", 29890)]).bonusEligible).toBe(false);
  });
});
