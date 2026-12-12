import { describe, expect, it } from "vitest";
import { buildCoachMeetBreakdown } from "@/components/coach/meet-breakdown";
import { buildTeamMeet, type TeamMeetData, type TeamMember } from "@/components/collection/team-data";
import type { Race } from "@/components/collection/times-data";
import type { StandardSet } from "@/features/swim-resources/types/schema";

const meet = { id: "current", name: "Winter Meet", start: "2026-12-04", date: "2026-12-06" };
const roster: TeamMember[] = [
  { id: "a", athleteId: "a", name: "History Swimmer", group: "Seniors" },
  { id: "b", athleteId: "b", name: "Avery", group: "Age Groupers" },
  { id: "c", athleteId: "c", name: "Blake", group: "Juniors" },
];
function race(id: string, time: number, extra: Partial<Race> = {}): Race {
  return {
    id, time, athleteId: "a", athleteName: "History Swimmer", date: "2026-12-05", event: "50_FR", course: "SCY", status: "OK",
    round: "F", team: "velocity-swimming", gender: "M", ageAtSwim: 16, official: true, relay: false, meetId: meet.id, meet: meet.name, ...extra,
  };
}
const baseline = (id: string, time: number, extra: Partial<Race> = {}) => race(id, time, { date: "2026-11-01", meetId: "previous", meet: "Previous Meet", ...extra });
const build = (swims: Race[], before: Race[] = [], sets: StandardSet[] = []) => buildCoachMeetBreakdown({ meet, swims, before }, roster, sets);

const fixture: TeamMeetData = {
  meet,
  before: [
    baseline("a-50", 30000), baseline("a-100", 60000, { event: "100_FR" }),
    baseline("a-back", 75000, { event: "100_BK" }),
    baseline("b-50", 40000, { athleteId: "b", gender: "F", ageAtSwim: 11 }),
    baseline("b-100", 80000, { athleteId: "b", gender: "F", ageAtSwim: 11, event: "100_FR" }),
    baseline("c-200", 120000, { athleteId: "c", ageAtSwim: 13, event: "200_FR" }),
  ],
  swims: [
    race("a-prelim", 27000, { round: "P" }), race("a-final", 28500), race("a-add", 61000, { event: "100_FR" }),
    race("a-new", 145000, { event: "200_IM" }), race("a-dq", 0, { event: "100_BK", status: "DQ" }),
    race("b-50", 39000, { athleteId: "b", athleteName: "Avery", gender: "F", ageAtSwim: 11 }),
    race("b-100", 76000, { athleteId: "b", athleteName: "Avery", gender: "F", ageAtSwim: 11, event: "100_FR" }),
    race("c-200", 108000, { athleteId: "c", athleteName: "Blake", ageAtSwim: 13, event: "200_FR" }),
  ],
};

describe("Coach past-meet comparisons", () => {
  it("counts recorded starts and drops per race, without subtracting adds or calling new swims drops", () => {
    const result = buildCoachMeetBreakdown(fixture, roster, []);
    const history = result.athletes.find(athlete => athlete.athleteId === "a")!;
    expect(history).toMatchObject({ swimCount: 5, comparableCount: 3, droppedCount: 2, totalDroppedMs: 4500 });
    expect(history.results.map(result => result.race.id)).toEqual(["a-prelim", "a-final", "a-add", "a-dq", "a-new"]);
    expect(history.results[0]).toMatchObject({ before: { id: "a-50", time: 30000 }, deltaMs: -3000, deltaPercent: -10 });
    expect(history.results.find(result => result.race.id === "a-dq")).toMatchObject({ before: { id: "a-back" }, deltaMs: null, deltaPercent: null });
    expect(history.results.find(result => result.race.id === "a-new")).toMatchObject({ before: null, deltaMs: null, deltaPercent: null });
    expect(result).toMatchObject({ swimCount: 8, comparableCount: 6, droppedCount: 5, totalDroppedMs: 21500, firstCompletionCount: 1 });
  });

  it("ranks events by signed mean improvement using one best result per swimmer across rounds", () => {
    const result = buildCoachMeetBreakdown(fixture, roster, []);
    expect(result.events.slice(0, 3).map(event => event.id)).toEqual(["200_FR_SCY", "50_FR_SCY", "100_FR_SCY"]);
    const free = result.events.find(event => event.id === "50_FR_SCY")!;
    expect(free).toMatchObject({ swimmerCount: 2, swimCount: 3, droppedCount: 3, totalDroppedMs: 5500, comparableCount: 3, comparedSwimmerCount: 2, averageDeltaPercent: -6.25 });
    expect(free.results.map(result => result.race.id)).toEqual(["a-prelim", "a-final", "b-50"]);
    expect(result.events.find(event => event.id === "100_FR_SCY")?.averageDeltaPercent).toBeCloseTo(-5 / 3);
    expect(result.events.find(event => event.id === "200_IM_SCY")).toMatchObject({ comparedSwimmerCount: 0, averageDeltaPercent: null, droppedCount: 0 });
  });

  it("orders event results by recorded finish time while retaining drop order elsewhere", () => {
    const swims = [
      race("slow-drop", 40000),
      race("fast-add", 25000, { athleteId: "b", athleteName: "Avery" }),
      race("flagged-fastest", 22000, { athleteId: "c", moderationStatus: "flagged" }),
      race("no-history", 30000, { athleteId: "d" }),
      race("dq", 1000, { athleteId: "e", status: "DQ" }),
      race("zero", 0, { athleteId: "f" }), race("nan", NaN, { athleteId: "g" }),
      race("negative", -1, { athleteId: "h" }), race("infinite", Infinity, { athleteId: "i" }),
    ];
    const before = [baseline("old-a", 50000), baseline("old-b", 24000, { athleteId: "b" })];
    const result = build(swims, before);
    const event = result.events[0];
    expect(event.results.slice(0, 4).map(result => result.race.id)).toEqual(["flagged-fastest", "fast-add", "no-history", "slow-drop"]);
    expect(event.results.slice(4).map(result => result.race.id).sort()).toEqual(["dq", "infinite", "nan", "negative", "zero"]);
    expect(result.results.slice(0, 2).map(result => result.race.id)).toEqual(["slow-drop", "fast-add"]);
    expect(result.athletes.find(athlete => athlete.athleteId === "a")?.results[0].race.id).toBe("slow-drop");
    expect(event.averageDeltaPercent).toBeCloseTo((-20 + 1000 / 24000 * 100) / 2);
    expect(build([...swims].reverse(), before).events[0].results).toEqual(event.results);
    expect(swims[0].id).toBe("slow-drop");
  });

  it("counts first recorded event/course completions once across rounds, separately for each athlete", () => {
    const result = build([
      race("known-event", 29000),
      race("first-100-prelim", 65000, { event: "100_FR", round: "P" }),
      race("first-100-final", 64000, { event: "100_FR" }),
      race("first-lcm-prelim", 35000, { course: "LCM", round: "P" }),
      race("first-lcm-final", 34000, { course: "LCM" }),
      race("other-athlete", 38000, { athleteId: "b" }),
      race("first-scm", 68000, { event: "100_FR", course: "SCM" }),
    ], [baseline("known-before", 30000)]);
    expect(result).toMatchObject({ firstCompletionCount: 4, droppedCount: 1, comparableCount: 1, totalDroppedMs: 1000 });
    expect(result.results.filter(result => result.race.id !== "known-event").every(result => result.before === null && result.deltaMs === null)).toBe(true);
  });

  it("requires an eligible successful completion inside the meet and an eligible pre-meet baseline", () => {
    const invalid = [
      { status: "DQ" }, { status: "DNF" }, { status: "DNS" }, { status: "SCR" },
      { moderationStatus: "flagged" as const }, { calculationEligible: false }, { split: true }, { relay: true },
      { time: 0 }, { time: -1 }, { time: NaN }, { time: Infinity },
      { date: "2026-02-30" }, { date: "2026-12-03" }, { date: "2026-12-07" }, { course: "CONVERTED" },
    ];
    const result = build([
      race("opening-day", 30000, { date: meet.start }),
      race("closing-day", 30000, { athleteId: "b", date: meet.date }),
      race("known", 30000, { athleteId: "c" }),
      ...invalid.map((extra, index) => race(`invalid-${index}`, 20000, { athleteId: `invalid-${index}`, ...extra })),
    ], [
      baseline("old-dq", 29000, { status: "DQ" }),
      baseline("old-flagged", 29000, { athleteId: "b", moderationStatus: "flagged" }),
      baseline("future", 29000, { athleteId: "b", date: "2026-12-07" }),
      baseline("same-meet", 29000, { athleteId: "b", meetId: meet.id }),
      baseline("eligible", 29000, { athleteId: "c" }),
    ]);
    expect(result.firstCompletionCount).toBe(2);
    expect(build([]).firstCompletionCount).toBe(0);
  });

  it("compares exact athlete, event and course without separating event groups by age or gender", () => {
    const result = build([
      race("yards", 28000), race("meters", 35000, { course: "LCM" }), race("other", 25000, { athleteId: "b", gender: "F", ageAtSwim: 11 }),
    ], [baseline("pb-yards", 30000), baseline("pb-meters", 34000, { course: "LCM" }), baseline("pb-other-stroke", 50000, { athleteId: "b", event: "50_BK" })]);
    expect(result.events.map(event => event.id)).toEqual(["50_FR_SCY", "50_FR_LCM"]);
    expect(result.events[0]).toMatchObject({ swimmerCount: 2, comparedSwimmerCount: 1 });
    expect(result.results.find(item => item.race.id === "yards")).toMatchObject({ deltaMs: -2000, before: { id: "pb-yards" } });
    expect(result.results.find(item => item.race.id === "meters")).toMatchObject({ deltaMs: 1000, before: { id: "pb-meters" } });
    expect(result.results.find(item => item.race.id === "other")).toMatchObject({ before: null, deltaMs: null });
  });

  it("keeps every result while excluding nonstarts and unusable times from improvement math", () => {
    const swims = [
      race("ok", 29000), race("dq", 1000, { status: "DQ" }), race("dnf", 0, { status: "DNF" }),
      race("dns", 0, { status: "DNS" }), race("scr", 0, { status: "SCR" }), race("ns", 0, { status: "NS" }), race("dfs", 0, { status: "DFS" }),
      race("flagged", 1000, { moderationStatus: "flagged" }), race("split", 1000, { split: true }), race("relay", 1000, { relay: true }),
      race("ineligible", 1000, { calculationEligible: false }), race("zero", 0), race("negative", -1), race("nan", NaN),
      race("invalid-date", 1000, { date: "2026-02-30" }), race("invalid-course", 1000, { course: "CONVERTED" }),
    ];
    const result = build(swims, [baseline("old", 30000), baseline("bad-course", 5000, { course: "CONVERTED" })]);
    expect(result.results).toHaveLength(swims.length);
    expect(result).toMatchObject({ swimCount: 10, comparableCount: 1, droppedCount: 1, totalDroppedMs: 1000 });
    expect(result.results.filter(item => item.deltaMs !== null).map(item => item.race.id)).toEqual(["ok"]);
  });

  it("uses a valid best strictly before opening day and never a prelim or future baseline", () => {
    const result = build([race("final", 28000, { date: "2026-12-06" })], [
      baseline("older-slow", 32000), baseline("older-best", 30000), baseline("same-time-earlier", 30000, { date: "2026-10-01" }),
      baseline("opening-day", 27000, { date: meet.start }), baseline("prelim", 26000, { date: "2026-12-05", meetId: meet.id }),
      baseline("same-meet-wrong-date", 1000, { meetId: meet.id }), baseline("future", 1000, { date: "2027-01-01" }),
      baseline("invalid-date", 1000, { date: "2026-02-30" }), baseline("bad", 1000, { moderationStatus: "flagged" }),
      baseline("bad-time", 0), baseline("negative", -1),
    ]);
    expect(result.results[0]).toMatchObject({ before: { id: "older-best", time: 30000 }, deltaMs: -2000 });
    const outOfMeet = build([
      race("before-meet", 1000, { date: "2026-12-03" }),
      race("future-result", 1000, { date: "2027-01-01" }),
    ], [baseline("old", 30000)]);
    expect(outOfMeet.results.every(result => result.deltaMs === null)).toBe(true);
    expect(outOfMeet).toMatchObject({ droppedCount: 0, totalDroppedMs: 0, comparableCount: 0 });
  });

  it("keeps ties at zero and returns deterministic ordering without mutating inputs", () => {
    const swims = [race("z", 30000), race("a", 30000), race("new-z", 50000, { event: "100_FR" }), race("new-a", 50000, { event: "100_FR" })];
    const before = [baseline("old", 30000)];
    const result = build(swims, before);
    expect(result.results.map(item => item.race.id)).toEqual(["a", "z", "new-a", "new-z"]);
    expect(result).toMatchObject({ droppedCount: 0, totalDroppedMs: 0, comparableCount: 2 });
    expect(result.events[0].averageDeltaPercent).toBe(0);
    expect(build([...swims].reverse(), [...before].reverse()).results).toEqual(result.results);
    expect(swims.map(item => item.id)).toEqual(["z", "a", "new-z", "new-a"]);
  });

  it("retains existing rank gains and highlight calculations, including first ranks", () => {
    const sets: StandardSet[] = [{
      id: "motivational", name: "Motivational", governingBody: "USA_Swimming", category: "motivational", standardType: "age-group",
      seasonYears: "2025–2028", effectiveDate: "2025-01-01", expirationDate: "2028-12-31",
      cuts: { SCY: { M: { "15-16": { "50_FR_SCY": { cutsByTier: [
        { tierName: "B", timeMs: 30000, timeDisplay: "30.00" }, { tierName: "BB", timeMs: 28000, timeDisplay: "28.00" },
      ] } } } } },
    }];
    const data = { meet, before: [baseline("old", 30000)], swims: [race("p", 28000, { round: "P" }), race("f", 27000)] };
    const original = buildTeamMeet(data, roster, sets);
    const result = buildCoachMeetBreakdown(data, roster, sets);
    expect(result.changes).toEqual(original.changes);
    expect(result.meetHighlights).toEqual(original.meetHighlights);
    expect(result.athletes[0].changes).toEqual(original.athletes[0].changes);
    expect(result.events[0].changes).toEqual(original.changes);
    expect(result.events[0].additions).toHaveLength(1);
    const first = build([race("first", 27000)], [], sets);
    expect(first.events[0].changes.BB).toBe(1);
    expect(first.events[0].droppedCount).toBe(0);
  });

  it("summarizes participating athletes and features cumulative drops separately from percentage drops", () => {
    const result = buildCoachMeetBreakdown(fixture, roster, []);
    expect(result.athleteCount).toBe(3);
    expect(result.averageSwimsPerAthlete).toBeCloseTo(8 / 3);
    expect(result.averageBestsPerAthlete).toBeCloseTo(5 / 3);
    // History's slower 100 free does not cancel either 50 free improvement.
    expect(result.mostImprovedAthletes.map(athlete => [athlete.athleteId, athlete.totalDroppedMs])).toEqual([
      ["c", 12000], ["b", 5000], ["a", 4500],
    ]);
    expect(result.biggestTimeDrops.map(result => result.race.id)).toEqual(["c-200", "a-prelim", "b-100", "a-final", "b-50"]);
    // Both rounds remain separate; new events, adds and DQs are not improvements.
    expect(result.biggestTimeDrops).toHaveLength(5);
    const percent = build([
      race("short-drop", 24000), race("long-drop", 110000, { event: "200_FR" }),
    ], [baseline("short-before", 30000), baseline("long-before", 120000, { event: "200_FR" })]);
    expect(percent.biggestTimeDrops.map(result => result.race.id)).toEqual(["short-drop", "long-drop"]);
  });

  it("excludes athletes with only nonstarts from averages and avoids dividing empty meets by zero", () => {
    const result = build([
      race("swim", 29000), race("no-show", 0, { athleteId: "b", status: "NS" }),
      race("scratch", 0, { athleteId: "c", status: "SCR" }),
    ], [baseline("before", 30000)]);
    expect(result).toMatchObject({ athleteCount: 1, swimCount: 1, averageSwimsPerAthlete: 1, averageBestsPerAthlete: 1 });
    expect(build([])).toMatchObject({ athleteCount: 0, averageSwimsPerAthlete: 0, averageBestsPerAthlete: 0, mostImprovedAthletes: [], biggestTimeDrops: [], rankUps: [] });
    expect(build([race("first", 29000)])).toMatchObject({ athleteCount: 1, averageBestsPerAthlete: 0, biggestTimeDrops: [], mostImprovedAthletes: [] });
  });

  const rankSets: StandardSet[] = [{
    id: "rank-standards", name: "Motivational", governingBody: "USA_Swimming", category: "motivational", standardType: "age-group",
    seasonYears: "2025–2028", effectiveDate: "2025-01-01", expirationDate: "2028-12-31",
    cuts: { SCY: { M: {
      "15-16": { "50_FR_SCY": { cutsByTier: [
        { tierName: "B", timeMs: 50000, timeDisplay: "50.00" },
        { tierName: "BB", timeMs: 45000, timeDisplay: "45.00" },
        { tierName: "A", timeMs: 40000, timeDisplay: "40.00" },
        { tierName: "AA", timeMs: 35000, timeDisplay: "35.00" },
        { tierName: "AAA", timeMs: 30000, timeDisplay: "30.00" },
        { tierName: "AAAA", timeMs: 25000, timeDisplay: "25.00" },
      ] } },
      "13-14": { "50_FR_SCY": { cutsByTier: [{ tierName: "AAAA", timeMs: 35000, timeDisplay: "35.00" }] } },
    } } },
  }];

  it("features one rank-up per event and course, highest destination first, then biggest move", () => {
    const swims = [
      race("a-prelim", 29000, { round: "P" }), race("a-final", 25000),
      race("b-final", 24000, { athleteId: "b" }), race("c-final", 29000, { athleteId: "c" }),
      race("d-first", 34000, { athleteId: "d", athleteName: "First Rank" }),
    ];
    const before = [baseline("a-before", 30000), baseline("b-before", 40000, { athleteId: "b" }), baseline("c-before", 50000, { athleteId: "c" })];
    const result = build(swims, before, rankSets);
    expect(result.rankUps.map(item => [item.athleteId, item.beforeRank?.name ?? null, item.afterRank.name, item.ranksGained, item.comparison.race.id])).toEqual([
      ["b", "Gold", "Elite", 3, "b-final"],
      ["a", "Diamond", "Elite", 1, "a-final"],
      ["c", "Bronze", "Diamond", 4, "c-final"],
      ["d", null, "Platinum", 4, "d-first"],
    ]);
    expect(result.rankUps[3].comparison.before).toBeNull();
    expect(build([...swims].reverse(), [...before].reverse(), rankSets).rankUps).toEqual(result.rankUps);
  });

  it("uses the pre-meet best rank consistently with the time comparison and excludes ineligible results", () => {
    const before = [
      baseline("younger-elite", 34000, { ageAtSwim: 14 }),
      baseline("older-fastest", 30000, { ageAtSwim: 16 }),
      baseline("other-course", 20000, { athleteId: "b", course: "LCM" }),
      baseline("same-meet", 20000, { athleteId: "b", meetId: meet.id }),
      baseline("future", 20000, { athleteId: "b", date: "2027-01-01" }),
    ];
    const swims = [
      race("a-prelim", 26000, { round: "P" }), race("a-final", 25000), race("b-first", 39000, { athleteId: "b" }),
      race("dq", 20000, { athleteId: "c", status: "DQ" }),
      race("flagged", 20000, { athleteId: "c", moderationStatus: "flagged" }),
      race("split", 20000, { athleteId: "c", split: true }),
      race("outside-meet", 20000, { athleteId: "c", date: "2026-12-03" }),
    ];
    const result = build(swims, before, rankSets);
    expect(result.rankUps).toHaveLength(2);
    expect(result.rankUps[0]).toMatchObject({
      athleteId: "a", beforeRank: { name: "Diamond" }, afterRank: { name: "Elite" }, ranksGained: 1,
      comparison: { before: { id: "older-fastest", time: 30000 }, race: { id: "a-final", time: 25000 }, deltaMs: -5000 },
    });
    expect(result.rankUps[1]).toMatchObject({ athleteId: "b", beforeRank: null, afterRank: { name: "Gold" } });
  });
});
