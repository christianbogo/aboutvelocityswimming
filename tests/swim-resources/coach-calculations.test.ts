import { describe, expect, it } from "vitest";
import { bestCourseGapPercent, buildMeetReport, isAlreadyIn } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { validateMeet, validateMeets } from "@/lib/coach/validate";
import type { CoachAthlete, CoachSnapshot, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "wa-open-2027")!;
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
    expect(event([swim("50_FR_SCY", 27300)]).status).toBe("close");
    expect(event([swim("50_FR_SCY", 27825)])).toMatchObject({ status: "close", gapPercent: 5 });
    expect(event([swim("50_FR_SCY", 27826)]).status).toBe("outside");
    expect(report([swim("50_FR_LCM", 31500)]).summary.close).toBe(1);
    expect(report([swim("50_FR_LCM", 31510)]).summary.close).toBe(0);
  });
  it("retains both course situations even when one has the closer cut", () => {
    const assessment = event([swim("50_FR_SCY", 27295), swim("50_FR_LCM", 30600)]);
    expect(assessment.courseComparisons).toMatchObject({
      SCY: { course: "SCY", swim: { timeMs: 27295 }, cut: { timeMs: 26500 }, gapMs: 795, gapPercent: 3 },
      LCM: { course: "LCM", swim: { timeMs: 30600 }, cut: { timeMs: 30000 }, gapMs: 600, gapPercent: 2 },
    });
    expect(event([swim("50_FR_LCM", 30000)]).courseComparisons?.SCY).toMatchObject({ swim: null, cut: { timeMs: 26500 }, gapMs: null, gapPercent: null });
  });
  it("sorts by the strongest signed percentage across SCY and LCM, with untimed events last", () => {
    const ahead = event([swim("50_FR_SCY", 26500), swim("50_FR_LCM", 27000)]);
    expect(ahead.swim?.eventCode).toBe("50_FR_SCY");
    expect(bestCourseGapPercent(ahead)).toBe(-10);
    const exact = event([swim("50_FR_SCY", 26500)]);
    const close = event([swim("50_FR_SCY", 27030), swim("50_FR_LCM", 30900)]);
    const outside = event([swim("50_FR_SCY", 30000)]);
    const missing = event([]);
    expect([missing, outside, close, exact, ahead].sort((a, b) => bestCourseGapPercent(a) - bestCourseGapPercent(b)))
      .toEqual([ahead, exact, close, outside, missing]);
    expect(isAlreadyIn(report([swim("50_FR_SCY", 26500)]).athletes[0])).toBe(true);
    expect(isAlreadyIn(report([swim("50_FR_SCY", 27030)]).athletes[0])).toBe(false);
  });
  it("keeps per-course counterparts and qualifying-window rules without making up missing standards", () => {
    const distance = event([swim("500_FR_SCY", 350000), swim("400_FR_LCM", 310000)], "500-free");
    expect(distance.courseComparisons?.SCY.swim?.eventCode).toBe("500_FR_SCY");
    expect(distance.courseComparisons?.LCM.swim?.eventCode).toBe("400_FR_LCM");
    expect(distance.courseComparisons?.LCM.cut?.eventCode).toBe("400_FR_LCM");
    const window = { ...meet, qualificationStart: "2026-10-01", qualificationEnd: "2026-11-30" };
    const assessment = event([swim("50_FR_SCY", 25000, { date: "2026-09-30" }), swim("50_FR_LCM", 29000)], "50-free", window);
    expect(assessment.courseComparisons?.SCY.swim).toBeNull();
    expect(assessment.courseComparisons?.LCM.swim?.timeMs).toBe(29000);
    const noMeters = { ...meet, events: meet.events.map(target => ({ ...target, cuts: target.cuts.filter(cut => cut.eventCode.endsWith("_SCY")) })) };
    expect(event([swim("50_FR_LCM", 25000)], "50-free", noMeters).courseComparisons?.LCM).toMatchObject({ swim: null, cut: null, gapPercent: null });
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
  it("trusts recorded times and keeps close nonqualifiers separate", () => {
    const qualified = report([swim("50_FR_SCY", 25000, { officialAssumed: true }), swim("100_FR_SCY", 60000)]);
    expect(qualified.summary).toMatchObject({ qualified: 1, close: 0, needsReview: 0 });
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
    expect(() => validateMeet({ ...meet, events: [{ ...meet.events[0], cuts: [{ gender: "F", eventCode: "800_FR_CONVERTED", timeMs: 620000 }] }] })).toThrow();
  });
});

describe("Coach maximum-time eligibility", () => {
  const target = {
    id: "50-back", label: "50 Back", day: meet.startDate, distance: 50, bonusAllowed: false,
    minAge: 0, maxAge: 14, entryEventCodes: ["50_BK_SCY", "50_BK_SCM", "50_BK_LCM"],
    cuts: [
      { gender: "F" as const, eventCode: "50_BK_SCY", timeMs: 37390, minAge: 13, maxAge: 14 },
      { gender: "F" as const, eventCode: "100_BK_LCM", timeMs: 84690, minAge: 13, maxAge: 14 },
    ],
  };
  const jr: MeetDefinition = { ...meet, rules: { ...meet.rules, qualificationMode: "maximum", estimatedEntryTimes: true, bonusLimit: 0 }, events: [target] };
  const teen = { ...athlete, age: 13 };
  const assess = (swims: CoachSwim[], person: CoachAthlete = teen) => event(swims, target.id, jr, person);

  it("uses either cut at equality and keeps the entry swim separate", () => {
    expect(assess([swim("50_BK_SCY", 37390)]).status).toBe("dequalified");
    const seed = swim("50_BK_SCY", 37400);
    expect(assess([seed, swim("100_BK_LCM", 84690)])).toMatchObject({
      status: "dequalified", swim: { eventCode: "100_BK_LCM" }, entrySwim: seed, bonusEligible: false,
    });
    expect(assess([seed, swim("100_BK_LCM", 84691)])).toMatchObject({ status: "close", gapMs: 10 });
    expect(assess([swim("100_BK_LCM", 84691)])).toMatchObject({ status: "eligible", entrySwim: null });
    expect(assess([swim("50_BK_SCY", 39250)]).status).toBe("close");
    expect(assess([swim("50_BK_SCY", 39260)]).status).toBe("eligible");
  });

  it("does not pair a seed with an alternate-distance cut when the comparison swim is missing", () => {
    const seed = swim("50_BK_LCM", 45000);
    expect(assess([seed])).toMatchObject({
      status: "eligible", entrySwim: seed,
      courseComparisons: { LCM: { swim: null, cut: { eventCode: "100_BK_LCM", timeMs: 84690 }, gapMs: null, gapPercent: null } },
    });
  });

  it("allows estimated first-time entries and open events without dequalifying cuts", () => {
    expect(assess([])).toMatchObject({ status: "eligible", entrySwim: null });
    expect(assess([swim("50_BK_SCY", 31000)], { ...athlete, age: 10 })).toMatchObject({
      status: "eligible", cut: null, entrySwim: { timeMs: 31000 },
    });
    const actualRequired = { ...jr, rules: { ...jr.rules, estimatedEntryTimes: false } };
    expect(event([], target.id, actualRequired, teen).status).toBe("no-time");
    const row = report([swim("50_BK_SCY", 37400)], jr, teen);
    expect(row.summary).toMatchObject({ qualified: 1, close: 1, dequalified: 0 });
    expect(report([swim("50_BK_SCY", 37390)], jr, teen).summary).toMatchObject({ qualified: 0, close: 0, dequalified: 1 });
  });

  it("accepts ages confined to one rule and requests verification across a boundary", () => {
    const possible = (ageMin: number, ageMax: number) => ({ ...athlete, age: null, ageMin, ageMax });
    expect(assess([], possible(13, 14)).status).toBe("eligible");
    expect(assess([], possible(12, 13)).status).toBe("unknown");
    expect(assess([], possible(14, 15)).status).toBe("unknown");
    expect(assess([], possible(15, 16)).status).toBe("age-ineligible");
    expect(assess([], { ...athlete, age: null }).status).toBe("unknown");
  });

  it("validates explicit entry events, age ranges and day limits", () => {
    expect(() => validateMeet(jr)).not.toThrow();
    expect(() => validateMeet({ ...jr, events: [{ ...target, cuts: [] }] })).not.toThrow();
    expect(() => validateMeet({ ...jr, events: [{ ...target, entryEventCodes: [] }] })).toThrow();
    expect(() => validateMeet({ ...jr, events: [{ ...target, minAge: 15 }] })).toThrow();
    expect(() => validateMeet({ ...jr, rules: { ...jr.rules, dailyIndividualLimits: { "2040-01-01": 2 } } })).toThrow();
  });
});

describe("scheduled Coach tabs", () => {
  it("accepts schedule and provenance while keeping unreviewed qualification rules out", () => {
    const { id, name, shortName, location, startDate, endDate, source } = meet;
    const scheduled = { id, name, shortName, location, startDate, endDate, source, state: "scheduled", notes: ["Standards pending."] };
    expect(() => validateMeet(scheduled)).not.toThrow();
    expect(() => validateMeet({ ...scheduled, events: [] })).toThrow();
    expect(() => validateMeet({ ...scheduled, entryDeadline: meet.entryDeadline })).toThrow();
  });
});

describe("2027 IES Junior Championships source review", () => {
  it("compares the girls' 11–12 200 back against the IES entry file cut", () => {
    const juniors = coachMeets.find(candidate => candidate.id === "ies-jr-champs-2027");
    if (!juniors || juniors.state === "scheduled") throw new Error("Missing reviewed IES Junior Champs meet");
    const swimmer = { ...athlete, age: 12 };
    expect(event([swim("200_BK_SCY", 166390)], "200-back-11-14", juniors, swimmer).status).toBe("dequalified");
    expect(event([swim("200_BK_SCY", 166400)], "200-back-11-14", juniors, swimmer)).toMatchObject({
      status: "close", gapMs: 10,
    });
  });
});

describe("2027 Boise Senior Zones source review", () => {
  const boise = coachMeets.find((candidate): candidate is MeetDefinition => candidate.state !== "scheduled" && candidate.id === "wz-scy-seniors-boise-2027")!;

  it("retains all published standards but uses only SCY and LCM for Velocity", () => {
    expect(boise.events).toHaveLength(16);
    expect(boise.events.some(item => item.id === "1000-free")).toBe(false);
    expect(boise.events.flatMap(item => item.cuts)).toHaveLength(120);
    expect(event([swim("200_IM_SCM", 150790)], "200-im", boise).status).toBe("no-time");
    expect(event([swim("200_IM_SCM", 150800)], "200-im", boise).status).toBe("no-time");
    expect(event([swim("200_IM_SCM", 136990, { gender: "M" })], "200-im", boise, { ...athlete, gender: "M" }).status).toBe("no-time");
    expect(event([swim("800_FR_LCM", 605990)], "1650-free", boise).status).toBe("qualified");
    expect(event([swim("1000_FR_SCY", 684190)], "1650-free", boise).status).toBe("qualified");
  });

  it("accepts corresponding 100-stroke qualifiers for the 50s", () => {
    for (const [id, stroke, time] of [["50-back", "BK", 61390], ["50-breast", "BR", 70590], ["50-fly", "FL", 61090]] as const) {
      expect(event([swim(`100_${stroke}_SCY`, time)], id, boise)).toMatchObject({ status: "qualified", entrySwim: null });
    }
  });

  it("requires an actual event time for a bonus and retains it separately from an alternate-distance comparison", () => {
    const swims = [swim("50_FR_SCY", 26090), swim("100_FL_SCY", 62000)];
    expect(event(swims, "50-fly", boise)).toMatchObject({ status: "close", bonusEligible: false, entrySwim: null });
    const entry = swim("50_FL_LCM", 40000, { officialAssumed: true });
    expect(event([...swims, entry], "50-fly", boise)).toMatchObject({
      status: "close", bonusEligible: true, swim: { eventCode: "100_FL_SCY" }, entrySwim: entry,
    });
    expect(report([...swims, entry], boise).athletes[0].issues).toEqual([]);
    expect(report(swims, boise).athletes[0].bonusLimit).toBe(2);
    expect(event(swims, "100-back", boise).bonusEligible).toBe(false);
    expect(event([...swims, swim("400_IM_SCY", 400000)], "400-im", boise).bonusEligible).toBe(false);
    expect(report([swim("50_FL_SCM", 40000)], boise).athletes[0].bonusLimit).toBe(0);
  });

  it("enforces age on opening day, including inferred ranges at the upper boundary", () => {
    const swims = [swim("50_FR_SCY", 26090)];
    expect(event(swims, "50-free", boise, { ...athlete, age: 19 }).status).toBe("qualified");
    expect(event(swims, "50-free", boise, { ...athlete, age: 20 }).status).toBe("age-ineligible");
    expect(event(swims, "50-free", boise, { ...athlete, age: null, ageMin: 18, ageMax: 19 }).status).toBe("qualified");
    expect(event(swims, "50-free", boise, { ...athlete, age: null, ageMin: 19, ageMax: 20 }).status).toBe("unknown");
    expect(event(swims, "50-free", boise, { ...athlete, age: null }).status).toBe("unknown");
  });

  it("uses the regular window and explicitly directs late first-time qualifiers to manual review", () => {
    const statusOn = (date: string) => buildMeetReport(boise, {
      athletes: [athlete], swims: [swim("50_FR_SCY", 26090, { date })], latestSwimDate: date,
    }, "2027-03-31").athletes[0].events.find(item => item.eventId === "50-free")?.status;
    for (const date of ["2025-10-01", "2027-03-22"]) expect(statusOn(date)).toBe("qualified");
    for (const date of ["2025-09-30", "2027-03-23"]) expect(statusOn(date)).toBe("no-time");
    expect(boise.notes[0]).toMatch(/First-time event qualifiers achieved March 23–28/);
    expect(boise.notes[0]).toMatch(/not included in this report/);
  });

  it("validates explicit bonus entry event codes in minimum-time meets", () => {
    const target = boise.events.find(item => item.id === "50-fly")!;
    expect(() => validateMeet({ ...boise, events: [{ ...target, entryEventCodes: [] }] })).toThrow();
    expect(() => validateMeet({ ...boise, events: [{ ...target, entryEventCodes: ["50_FL_CONVERTED"] }] })).toThrow();
  });
});
