import { describe, expect, it } from "vitest";
import { assessTimesMeet } from "@/components/collection/meet-qualification";
import type { Race } from "@/features/swimming/domain/times";
import { coachMeets } from "@/lib/coach/meets";
import type { MeetDefinition } from "@/lib/coach/types";

function definition(id: string) {
  return coachMeets.find(
    (meet): meet is MeetDefinition =>
      meet.state !== "scheduled" && meet.id === id,
  )!;
}
const open = definition("wa-open-2027");
const juniors = definition("ies-jr-champs-2027");
const athlete = { id: "1", name: "Test Swimmer" };
const today = "2026-12-14";

function race(extra: Partial<Race> = {}): Race {
  return {
    id: "swim",
    athleteId: athlete.id,
    date: "2026-11-01",
    meetId: "fall",
    meet: "Fall Invite",
    course: "SCY",
    event: "50_FR",
    time: 26500,
    gender: "F",
    team: "VS",
    round: "F",
    status: "OK",
    official: true,
    relay: false,
    ...extra,
  };
}

function assess(races: Race[], meet = open, age?: number) {
  return assessTimesMeet(meet, athlete, races, today, age);
}

describe("Times meet qualification", () => {
  it("uses actual course bests, the inclusive 5% margin and the meet's bonus rules", () => {
    const scy = race({ time: 27825 });
    const result = assess([
      scy,
      race({ id: "meters", course: "LCM", time: 30000 }),
    ]);
    expect(result).toMatchObject({
      qualifiedCount: 1,
      bonusLimit: 3,
      closeCount: 0,
    });
    expect(
      result.events.find((event) => event.eventId === "50-free"),
    ).toMatchObject({
      status: "qualified",
      courseComparisons: {
        SCY: {
          gapPercent: 5,
          swim: { eventCode: "50_FR_SCY", meetName: "Fall Invite" },
        },
        LCM: { gapMs: 0, swim: { id: "meters", timeMs: 30000 } },
      },
    });
    expect(assess([scy]).closeCount).toBe(1);
    expect(assess([race({ time: 27826 })]).closeCount).toBe(0);
    expect(assess([race({ course: "SCM" })]).qualifiedCount).toBe(0);
  });

  it("ignores other athletes and unusable swims, while counting verified individual lead-offs", () => {
    const invalid: Partial<Race>[] = [
      { athleteId: "other" },
      { official: false },
      { status: "DQ" },
      { split: true },
      { moderationStatus: "flagged" },
      { moderationInherited: true },
      { calculationEligible: false },
      { relay: true },
      { relayLeg: 2 },
      { date: "2026-11-31" },
      { date: "2026-12-15" },
      { time: 0 },
      { time: NaN },
    ];
    const result = assess([
      ...invalid.map((patch, i) =>
        race({ id: String(i), gender: "M", ...patch }),
      ),
      race({ resultOrigin: "relay_leadoff", calculationEligible: true }),
    ]);
    expect(result.athlete.gender).toBe("F");
    expect(result.qualifiedCount).toBe(1);
  });

  it("keeps conflicting and missing competition categories unresolved even with an explicit age", () => {
    for (const races of [
      [race(), race({ id: "other", gender: "M" })],
      [race({ gender: "X" })],
      [],
    ]) {
      const result = assess(races, open, 13);
      expect(result.athlete.gender).toBeNull();
      expect(result.events.every((event) => event.status === "unknown")).toBe(
        true,
      );
    }
  });

  it("uses the recorded calendar day for timestamps and rejects impossible dates", () => {
    const swim = race({ date: "2026-12-14T22:45:00-08:00" });
    const result = assess(
      [
        swim,
        race({ id: "bad-date", date: "2026-02-29T12:00:00Z", time: 23000 }),
        race({ id: "bad-time", date: "2026-12-14T27:61:00Z", time: 22000 }),
      ],
      { ...open, qualificationEnd: today },
    );
    expect(
      result.events.find((event) => event.eventId === "50-free")?.swim,
    ).toMatchObject({ id: "swim", date: today });
    expect(swim.date).toBe("2026-12-14T22:45:00-08:00");
  });

  it("requires an age for age-specific cuts without verified meet dates, and supports 25s", () => {
    const swims = [race({ event: "25_FR", ageAtSwim: 8, time: 17000 })];
    const event = (age?: number) =>
      assess(swims, juniors, age).events.find(
        (e) => e.eventId === "25-free-0-8",
      );
    expect(event()?.status).toBe("unknown");
    expect(event(8.5)?.status).toBe("unknown");
    expect(event(8)).toMatchObject({
      status: "eligible",
      entrySwim: { timeMs: 17000 },
    });
    expect(event(9)?.status).toBe("age-ineligible");
  });

  it("intersects meet-day age ranges conservatively and rejects inconsistent observations", () => {
    const swim = race({
      date: "2026-02-12T20:00:00Z",
      meetStartDate: "2026-02-11",
      meetEndDate: "2026-02-13",
      ageAtSwim: 11,
    });
    const uncertain = assess([swim], juniors);
    expect(uncertain.athlete).toMatchObject({
      age: null,
      ageMin: 12,
      ageMax: 13,
    });
    expect(
      uncertain.events.find((event) => event.eventId === "50-free-11-14")
        ?.status,
    ).toBe("unknown");
    const prior = race({
      id: "prior",
      date: "2025-02-12",
      meetStartDate: "2025-02-12",
      meetEndDate: "2025-02-13",
      ageAtSwim: 11,
    });
    expect(assess([swim, prior], juniors).athlete.age).toBe(13);
    expect(
      assess([swim, { ...prior, ageAtSwim: 9 }], juniors).athlete,
    ).toMatchObject({
      age: null,
      ageMin: null,
      ageMax: null,
    });
  });

  it("checks the separate exclusion window even if another swim is faster outside it", () => {
    const meet: MeetDefinition = {
      ...open,
      qualificationStart: "2026-11-01",
      qualificationEnd: "2026-11-30",
      exclusion: {
        label: "Senior cut",
        minAge: 15,
        source: open.source,
        qualificationStart: "2026-08-01",
        qualificationEnd: "2026-10-31",
        cuts: [{ gender: "F", eventCode: "50_FR_SCY", timeMs: 25000 }],
      },
    };
    const late = race({ id: "late", date: "2026-12-01", time: 23000 });
    const earlier = race({ id: "earlier", date: "2026-10-31", time: 25000 });
    expect(assess([late, earlier], meet, 14).qualifiedCount).toBe(0);
    const swims = [race(), earlier, late];
    expect(assess(swims, meet, 14).qualifiedCount).toBe(1);
    expect(assess(swims, meet).meetExclusion?.status).toBe("unknown");
    expect(assess(swims, meet, 15)).toMatchObject({
      qualifiedCount: 0,
      meetExclusion: {
        status: "excluded",
        matches: [{ swim: { id: "earlier" } }],
      },
    });
  });
});
