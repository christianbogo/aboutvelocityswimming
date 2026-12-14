import { describe, expect, it } from "vitest";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";
import { bonusPolicy, formatAthleteReport } from "@/lib/coach/report-text";
import { validateMeet } from "@/lib/coach/validate";
import type { CoachAthlete, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const original = coachMeets.find((meet): meet is MeetDefinition => meet.id === "wa-open-2027" && meet.state !== "scheduled")!;
const eventIds = ["50-free", "100-free", "200-free", "500-free", "100-back", "200-back"];
const meet: MeetDefinition = {
  ...original,
  rules: { ...original.rules, bonusLimit: 3, bonusRequiresQualified: 1, bonusNoTime: false, bonusByQualifiedCount: { "1": 3, "2": 2, "3": 1 } },
  events: eventIds.map(id => ({ ...original.events.find(event => event.id === id)!, bonusAllowed: id !== "500-free" })),
};
const athlete: CoachAthlete = { id: "test", athleteId: "test", name: "Test Swimmer", gender: "F", group: "Test", age: 14 };
function swim(index: number, gapMs = 0): CoachSwim {
  const cut = meet.events[index].cuts.find(cut => cut.gender === "F" && cut.eventCode.endsWith("_SCY"))!;
  return { id: `test-${index}`, athleteId: "test", eventCode: cut.eventCode, gender: "F", timeMs: cut.timeMs + gapMs,
    date: "2026-11-14", meetName: "Test meet", officialAssumed: false, sourceUrl: null };
}
function assess(count: number, target = meet) {
  const swims = [...Array.from({ length: count }, (_, index) => swim(index)), swim(5, 1000)];
  return buildMeetReport(target, { athletes: [athlete], swims, latestSwimDate: "2026-11-14" }, "2026-12-08").athletes[0];
}

describe("tiered meet bonuses", () => {
  it("reduces bonuses as qualifying events increase and grants none outside the published tiers", () => {
    for (const [count, limit] of [[0, 0], [1, 3], [2, 2], [3, 1], [4, 0], [5, 0]]) {
      const result = assess(count);
      expect(result.qualifiedCount).toBe(count);
      expect(result.bonusLimit).toBe(limit);
      expect(result.events.at(-1)?.bonusEligible).toBe(limit > 0);
      expect(result.events.filter(event => event.status === "qualified").every(event => !event.bonusEligible)).toBe(true);
    }
  });

  it("continues to require a recorded entry time and respect excluded bonus events", () => {
    const swims = [swim(0), swim(3, 1000)];
    const result = buildMeetReport(meet, { athletes: [athlete], swims, latestSwimDate: "2026-11-14" }, "2026-12-08").athletes[0];
    expect(result.bonusLimit).toBe(3);
    expect(result.events[3]).toMatchObject({ status: "close", bonusEligible: false });
    expect(result.events[5]).toMatchObject({ status: "no-time", bonusEligible: false });
  });

  it("preserves a fixed bonus policy when the optional tier map is absent", () => {
    const fixed: MeetDefinition = { ...meet, rules: { ...meet.rules, bonusByQualifiedCount: undefined } };
    expect(assess(0, fixed).bonusLimit).toBe(0);
    expect(assess(4, fixed).bonusLimit).toBe(3);
  });

  it("rejects malformed and contradictory tier maps", () => {
    expect(() => validateMeet(meet)).not.toThrow();
    for (const bonusByQualifiedCount of [{}, null, { "0": 3 }, { "01": 3 }, { "1": 0 }, { "1": 4 }, { "1": 1.5 }, { "2": 3 }, { "1": 2 }]) {
      expect(() => validateMeet({ ...meet, rules: { ...meet.rules, bonusByQualifiedCount } })).toThrow(/tiered bonus/);
    }
  });

  it("shares the complete tier policy with the UI and copied athlete reports", () => {
    const policy = bonusPolicy(meet);
    expect(policy).toContain("1 qualifying event: up to 3 bonuses; 2 qualifying events: up to 2 bonuses; 3 qualifying events: up to 1 bonus");
    expect(policy).toContain("No bonuses for other qualifying-event counts");
    expect(policy).toContain("Counts use recorded qualifying events; entry selections are not tracked");
    const text = formatAthleteReport(meet, assess(2), { refreshedAt: "2026-12-08T20:00:00Z", latestSwimDate: "2026-11-14", closePercent: 3 });
    expect(text).toContain(policy);
    expect(text).toContain("BONUS OPTIONS (1)\nChoose up to 2");
    expect(text).not.toContain("Choose up to 3");
  });
});
