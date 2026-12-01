import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { getVerificationItems } from "@/lib/coach/verification";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const meet = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "wa-open-2027")!;
const athlete: CoachAthlete = { id: "roster", athleteId: "athlete", name: "Test Swimmer", group: "Seniors", gender: "F", age: 14 };
function swim(eventCode: string, extra: Partial<CoachSwim> = {}): CoachSwim {
  return { id: eventCode, athleteId: "athlete", eventCode, gender: "F", timeMs: 25000, date: "2026-11-14", meetName: "Test meet", officialAssumed: false, sourceUrl: null, ...extra };
}
function assess(swims: CoachSwim[], person = athlete, definition = meet) {
  return buildMeetReport(definition, { athletes: [person], swims, latestSwimDate: "2026-11-14" }, "2026-12-01").athletes[0];
}

describe("Coach verification explanations", () => {
  it("identifies the actual assumed race with evidence and a source check", () => {
    const recorded = swim("800_FR_LCM", { timeMs: 600000, officialAssumed: true, sourceUrl: "https://example.com/results.pdf" });
    const items = getVerificationItems(meet, assess([recorded]));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "official", label: "800 free LCM", eventIds: ["1000-free"], swims: [recorded] });
    expect(items[0].reason).toContain("included in this report");
    expect(items[0].action).toContain("Open Result source");
    expect(items[0].action).toContain("event, time, course and date");
  });

  it("includes separate comparison and entry races, deduping a race used for multiple events", () => {
    const juniors = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "ies-jr-champs-2027")!;
    const comparison = swim("100_BK_SCY", { timeMs: 70000, officialAssumed: true });
    const seed = swim("50_BK_SCY", { timeMs: 50000, officialAssumed: true });
    const items = getVerificationItems(juniors, assess([comparison, seed], athlete, juniors));
    expect(items).toHaveLength(2);
    expect(items.find(item => item.swims[0]?.id === comparison.id)?.eventIds).toEqual(expect.arrayContaining(["50-back-11-14", "100-back-11-14"]));
    expect(items.find(item => item.swims[0]?.id === seed.id)?.eventIds).toContain("50-back-11-14");
    expect(items.flatMap(item => item.swims).map(item => item.id).sort()).toEqual([comparison.id, seed.id].sort());
  });

  it("offers an official-results lookup when the stored URL is absent or unsafe", () => {
    for (const sourceUrl of [null, "javascript:alert(1)", "not a URL"]) {
      const [item] = getVerificationItems(meet, assess([swim("50_FR_SCY", { officialAssumed: true, sourceUrl })]));
      expect(item.action).toContain("Find the official results");
      expect(item.action).not.toContain("Open Result source");
    }
    expect(getVerificationItems(meet, assess([swim("50_FR_SCY")]))).toEqual([]);
  });

  it("keeps missing profile and category checks distinct from race verification", () => {
    const missing = assess([], { ...athlete, athleteId: null, gender: null, age: null });
    const items = getVerificationItems(meet, missing);
    expect(items.map(item => item.kind)).toEqual(["profile", "category"]);
    expect(items.every(item => item.swims.length === 0 && item.eventIds.length === meet.events.length)).toBe(true);
    expect(items[0].action).toContain("correct the roster link");
    expect(items[1].action).toContain("registration and official results");
  });

  it("lists only unresolved age events, while valid age intervals need no age check", () => {
    const juniors = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled" && item.id === "ies-jr-champs-2027")!;
    const uncertain = assess([swim("50_FR_SCY")], { ...athlete, age: null, ageMin: 12, ageMax: 13 }, juniors);
    const age = getVerificationItems(juniors, uncertain).find(item => item.kind === "age");
    expect(age?.reason).toContain("12–13");
    expect(age?.eventIds).toEqual(uncertain.events.filter(item => item.status === "unknown").map(item => item.eventId));
    expect(age?.action).toContain("private athlete record");
    const sameRules = assess([swim("50_FR_SCY")], { ...athlete, age: null, ageMin: 13, ageMax: 14 }, juniors);
    expect(getVerificationItems(juniors, sameRules).some(item => item.kind === "age")).toBe(false);
  });

  it("does not present missing qualifying-window results as a race failure", () => {
    const items = getVerificationItems(meet, assess([]));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "results", label: "Results missing", swims: [] });
    expect(items[0].action).toContain("linked results profile");
    expect(items[0].reason).toContain("qualifying window");
  });
});
