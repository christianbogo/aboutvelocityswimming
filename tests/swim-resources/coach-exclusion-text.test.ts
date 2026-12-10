import { describe, expect, it } from "vitest";
import { coachMeets } from "@/lib/coach/meets";
import { formatAthleteReport, formatEventReport, formatGroupReport, formatTeamReport } from "@/lib/coach/report-text";
import { getVerificationItems } from "@/lib/coach/verification";
import type { AthleteAssessment, CoachSwim, MeetDefinition } from "@/lib/coach/types";

const base = coachMeets.find((meet): meet is MeetDefinition => meet.state !== "scheduled")!;
const cut = { gender: "F" as const, eventCode: "100_FR_LCM", timeMs: 59000 };
const meet: MeetDefinition = {
  ...base,
  exclusion: { label: "Senior Sectional standard", minAge: 15, qualificationStart: null, qualificationEnd: null, source: base.source, cuts: [cut] },
};
const swim: CoachSwim = { id: "exclusion-result", athleteId: "athlete", gender: "F", eventCode: "100_FR_LCM", timeMs: 59000, date: "2026-11-14", meetName: "Official fall meet", officialAssumed: true, sourceUrl: "https://example.com/results.pdf" };
const row: AthleteAssessment = {
  athlete: { id: "roster", athleteId: "athlete", name: "Excluded Swimmer", group: "Seniors", gender: "F", age: 15 },
  events: [{ eventId: base.events[0].id, status: "meet-ineligible", swim: null, cut: base.events[0].cuts[0], gapMs: 100, gapPercent: 1, bonusEligible: false }],
  qualifiedCount: 0, closeCount: 0, dequalifiedCount: 0, bonusLimit: 0, issues: [],
  meetExclusion: { status: "excluded", reason: "Age 15+ with a Senior Sectional standard.", matches: [{ swim, cut }] },
};
const options = { refreshedAt: "2026-12-08T20:00:00Z", latestSwimDate: "2026-11-14", closePercent: 3 };

describe("Coach meet-wide exclusion copies and verification", () => {
  it("keeps excluded swimmers out of qualifying, close and bonus sections despite numeric gaps", () => {
    for (const kind of ["qualified", "close", "bonuses"] as const) {
      expect(formatGroupReport(meet, [row], kind, options)).not.toContain("Excluded Swimmer");
    }
  });

  it("preserves the exclusion reason and actual triggering swim in complete and ineligible copies", () => {
    const copies = [
      formatAthleteReport(meet, row, options), formatTeamReport(meet, [row], options),
      formatGroupReport(meet, [row], "excluded", options), formatEventReport(meet, [row], base.events[0].id, options),
    ];
    for (const text of copies) {
      expect(text).toContain("Ineligible");
      expect(text).toContain(row.meetExclusion!.reason);
      expect(text).toContain("100 free: 59.00 LCM; exclusion cut 59.00 LCM");
      expect(text).toContain("Nov 14, 2026; Official fall meet");
      expect(text).not.toContain("verify official status");
      expect(text).toContain("https://example.com/results.pdf");
    }
  });

  it("holds uncertain exclusions for verification and finds assumed-official evidence outside the meet events", () => {
    const uncertain: AthleteAssessment = { ...row, events: row.events.map(event => ({ ...event, status: "unknown" })), meetExclusion: { ...row.meetExclusion!, status: "unknown", reason: "Age may be 14 or 15 on meet day." } };
    const text = formatAthleteReport(meet, uncertain, options);
    expect(text).toContain("Verify meet eligibility: Age may be 14 or 15 on meet day.");
    expect(text).not.toContain("Qualified events");
    expect(formatGroupReport(meet, [uncertain], "close", options)).not.toContain("+0.10");
    const checks = getVerificationItems(meet, uncertain);
    expect(checks.find(check => check.kind === "eligibility")?.reason).toBe(uncertain.meetExclusion!.reason);
    expect(checks.filter(check => check.id === "official:exclusion-result")).toHaveLength(1);
    expect(checks.find(check => check.kind === "official")?.swims).toEqual([swim]);
    expect(checks.find(check => check.kind === "official")?.eventIds).toEqual(meet.events.map(event => event.id));
  });
});
