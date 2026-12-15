import { describe, it, expect } from "vitest";
import {
  parseTimesQuery,
  timesUrl,
} from "@/features/swimming/domain/times-query";
import {
  clearTimesCache,
  timesCache,
  timesGeneration,
} from "@/components/collection/times-cache";
import { timesExpiry } from "@/features/swimming/domain/cache-policy";
import {
  groupedEvents,
  initialFilters,
  matches,
  type Race,
} from "@/features/swimming/domain/times";
describe("Velocity times requests", () => {
  it("accepts all courses and bounded meet searches for athlete history", () => {
    expect(parseTimesQuery(new URLSearchParams({
      view: "history", athleteId: "a", course: "ALL", meetSearch: "  Spring [A] %_*  ",
    })).input).toMatchObject({ course: "ALL", meetSearch: "Spring [A] %_*" });
    expect(() => parseTimesQuery(new URLSearchParams({
      view: "history", athleteId: "a", meetSearch: "a".repeat(101),
    }))).toThrow("Filter is too long");
    for (const view of ["my_times", "rankings", "records_board"])
      expect(() => parseTimesQuery(new URLSearchParams({ view, athleteId: "a", course: "ALL" }))).toThrow("Invalid course");
  });
  it("keeps meet analysis scoped to one athlete's entire published history", () => {
    const url = timesUrl("meet_analysis", {
      athleteId: "  swimmer-1  ", course: "ALL", sort: "oldest", offset: 100, limit: 100,
    });
    const params = new URL(url, "https://example.org").searchParams;
    params.set("team", "another-team");
    params.set("event", "100_FR");
    params.set("startDate", "2026-01-01");
    params.set("includeCollege", "true");
    expect(parseTimesQuery(params)).toEqual({
      kind: "meet_analysis",
      input: {
        team: "velocity-swimming", athleteId: "swimmer-1", course: "ALL",
        sort: "oldest", offset: 100, limit: 100,
      },
    });
    expect(parseTimesQuery(new URLSearchParams("view=meet_analysis&athleteId=a")).input)
      .toMatchObject({ course: "ALL", sort: "oldest", limit: 25, offset: 0 });
  });
  it("rejects invalid athlete IDs, partial course selections and unbounded meet analysis pages", () => {
    for (const query of [
      "", "athleteId=+", "athleteId=a%00b", "athleteId=" + "a".repeat(201),
      "athleteId=a&course=LCM", "athleteId=a&sort=newest",
      "athleteId=a&offset=-1", "athleteId=a&offset=1000001",
      "athleteId=a&limit=0", "athleteId=a&limit=101", "athleteId=a&limit=1.5",
    ])
      expect(() => parseTimesQuery(new URLSearchParams("view=meet_analysis&" + query))).toThrow();
  });
  it("accepts paged athlete history with combined filters and explicit date order", () => {
    expect(
      parseTimesQuery(new URLSearchParams({
        view: "history", athleteId: "a", course: "LCM", event: "100_FR",
        ageGroup: "11-12", startDate: "2025-01-01", endDate: "2026-12-31",
        status: "DFS", round: "P", official: "official", sort: "oldest",
        offset: "50", limit: "50", team: "another-team",
      })),
    ).toEqual({
      kind: "history",
      input: {
        team: "velocity-swimming", athleteId: "a", course: "LCM", event: "100_FR",
        ageGroup: "11-12", startDate: "2025-01-01", endDate: "2026-12-31",
        status: "DFS", round: "P", official: "official", sort: "oldest",
        offset: 50, limit: 50,
      },
    });
    expect(parseTimesQuery(new URLSearchParams("view=history&athleteId=a")).input)
      .toMatchObject({ course: "SCY", sort: "newest", limit: 25, offset: 0 });
    for (const suffix of [
      "", "&sort=fastest", "&status=unknown", "&ageGroup=unknown",
      "&event=100_FR-R", "&startDate=2026-02-30", "&offset=-1", "&limit=101",
    ]) {
      expect(() => parseTimesQuery(new URLSearchParams(
        suffix ? `view=history&athleteId=a${suffix}` : "view=history",
      ))).toThrow();
    }
  });
  it("rejects the retired performance-analysis endpoint", () => {
    expect(() =>
      parseTimesQuery(new URLSearchParams("view=analysis&raceId=a")),
    ).toThrow("Choose a valid times view.");
  });
  it("opts into all-time ranks while preserving legacy requests", () => {
    const legacy = parseTimesQuery(
      new URLSearchParams("view=my_times&athleteId=a"),
    );
    expect(legacy.input).not.toHaveProperty("rankPeriod");
    for (const rankPeriod of ["all", "season"]) {
      expect(
        parseTimesQuery(
          new URLSearchParams({ view: "my_times", athleteId: "a", rankPeriod }),
        ).input.rankPeriod,
      ).toBe(rankPeriod);
    }
    for (const rankPeriod of ["", "recent", "any"]) {
      expect(() =>
        parseTimesQuery(
          new URLSearchParams({ view: "my_times", athleteId: "a", rankPeriod }),
        ),
      ).toThrow("Invalid rankPeriod");
    }
    expect(
      timesUrl("my_times", { athleteId: "a", rankPeriod: "all" }),
    ).toContain("rankPeriod=all");
  });
  it("validates exact-age and inclusive calendar-year personal best filters", () => {
    expect(
      parseTimesQuery(
        new URLSearchParams("view=my_times&athleteId=a&ageAtSwim=12"),
      ).input,
    ).toMatchObject({ athleteId: "a", course: "SCY", ageAtSwim: 12 });
    expect(
      parseTimesQuery(
        new URLSearchParams(
          "view=my_times&athleteId=a&startYear=2024&endYear=2026",
        ),
      ).input,
    ).toMatchObject({ startYear: "2024", endYear: "2026" });
    for (const suffix of [
      "",
      "&ageAtSwim=-1",
      "&ageAtSwim=121",
      "&ageAtSwim=12.5",
      "&ageAtSwim=12&startYear=2024",
      "&startYear=2027&endYear=2026",
      "&startYear=20",
      "&endYear=0000",
    ]) {
      const query = suffix
        ? `view=my_times&athleteId=a${suffix}`
        : "view=my_times";
      expect(() => parseTimesQuery(new URLSearchParams(query))).toThrow();
    }
  });
  it("accepts record-board age ranges and rejects conflicting personal-best periods", () => {
    for (const ageGroup of [
      "8&U",
      "9-10",
      "11-12",
      "13-14",
      "15-16",
      "17-18",
      "19&O",
      "Open",
    ]) {
      expect(
        parseTimesQuery(
          new URLSearchParams({
            view: "my_times",
            athleteId: "a",
            rankPeriod: "all",
            ageGroup,
          }),
        ).input.ageGroup,
      ).toBe(ageGroup);
    }
    for (const suffix of [
      "ageGroup=unknown",
      "ageGroup=11-12&ageAtSwim=11",
      "ageGroup=11-12&startYear=2024",
      "ageGroup=11-12&endYear=2026",
    ]) {
      expect(() =>
        parseTimesQuery(
          new URLSearchParams(
            `view=my_times&athleteId=a&rankPeriod=all&${suffix}`,
          ),
        ),
      ).toThrow();
    }
  });
  it("does not silently apply age ranges to legacy ranking reads", () => {
    for (const view of ["my_times", "my_times_bests"]) {
      expect(() =>
        parseTimesQuery(
          new URLSearchParams({ view, athleteId: "a", ageGroup: "11-12" }),
        ),
      ).toThrow("Age ranges require all-time personal bests.");
    }
  });
  it("requires an athlete and one bounded personal-best filter", () => {
    const base = "view=my_times_bests&athleteId=a";
    expect(
      parseTimesQuery(new URLSearchParams(`${base}&ageAtSwim=0`)),
    ).toMatchObject({
      kind: "my_times_bests",
      input: { athleteId: "a", course: "SCY", ageAtSwim: 0 },
    });
    expect(
      parseTimesQuery(
        new URLSearchParams(`${base}&course=LCM&startYear=2026&endYear=2026`),
      ),
    ).toMatchObject({
      kind: "my_times_bests",
      input: {
        athleteId: "a",
        course: "LCM",
        startYear: "2026",
        endYear: "2026",
      },
    });
    for (const invalid of [
      base,
      `${base}&ageAtSwim=121`,
      `${base}&ageAtSwim=12&startYear=2024&endYear=2026`,
      `${base}&startYear=2024`,
      `${base}&endYear=2026`,
      `${base}&startYear=2026&endYear=2024`,
      `${base}&startYear=0001&endYear=2026`,
      "view=my_times_bests&ageAtSwim=12",
    ]) {
      expect(() => parseTimesQuery(new URLSearchParams(invalid))).toThrow();
    }
  });
  it("keeps season date bounds and rejects impossible or reversed dates", () => {
    const input = parseTimesQuery(
      new URLSearchParams(
        "view=rankings&startDate=2026-09-01&endDate=2027-08-31",
      ),
    ).input;
    expect(input).toMatchObject({
      startDate: "2026-09-01",
      endDate: "2027-08-31",
    });
    for (const suffix of [
      "startDate=2026-02-29",
      "endDate=2026-2-01",
      "startDate=2027-01-01&endDate=2026-01-01",
      "startDate=0000-01-01",
    ])
      expect(() =>
        parseTimesQuery(new URLSearchParams(`view=rankings&${suffix}`)),
      ).toThrow();
  });
  it("always scopes reads to Velocity and ignores legacy team selections", () => {
    for (const view of [
      "rankings",
      "ranking_years",
      "records",
      "records_board",
      "facets",
    ]) {
      for (const team of ["", "other-club", "velocity-swimming"]) {
        expect(
          parseTimesQuery(new URLSearchParams({ view, team })).input.team,
        ).toBe("velocity-swimming");
      }
    }
    expect(timesUrl("rankings", { team: "other-club" })).toBe(
      "/api/times?view=rankings",
    );
    expect(() =>
      parseTimesQuery(new URLSearchParams("view=record_teams")),
    ).toThrow();
  });
  it("defaults to female bests and canonicalizes multiple selections", () => {
    expect(
      parseTimesQuery(new URLSearchParams("view=rankings")).input,
    ).toMatchObject({ genders: ["F"], mode: "bests", offset: 0, limit: 25 });
    expect(
      parseTimesQuery(new URLSearchParams("view=rankings&genders=M,F,M")).input
        .genders,
    ).toEqual(["F", "M"]);
    expect(timesUrl("rankings", { genders: ["M", "F"], team: "a&b" })).toBe(
      timesUrl("rankings", { team: "a&b", genders: ["F", "M"] }),
    );
  });
  it("rejects the removed Meets and Athletes views", () => {
    for (const view of [
      "meets",
      "meet_results",
      "meet_events",
      "athletes",
      "profile",
      "athlete_history",
      "athlete_relays",
    ]) {
      expect(() =>
        parseTimesQuery(
          new URLSearchParams({
            view,
            meetId: "m",
            athleteId: "a",
            historyEvent: "100_FR_SCY",
          }),
        ),
      ).toThrow("Choose a valid times view.");
    }
  });
  it("rejects unsupported views, invalid filters and unbounded pages", () => {
    for (const query of [
      "view=private",
      "view=rankings&genders=",
      "view=rankings&genders=unknown",
      "view=rankings&offset=-1",
      "view=rankings&limit=101",
      "view=rankings&course=bad",
      "view=rankings&relay=1",
      "view=profile",
      "view=athlete_relays",
      "view=race",
    ])
      expect(() => parseTimesQuery(new URLSearchParams(query))).toThrow();
  });
  it("uses relative freshness and clears browser data after writes", () => {
    expect(timesExpiry(120001)).toBe(180001);
    expect(timesExpiry(179999)).toBe(239999);
    timesCache.set("fixture", { expiresAt: 180000 });
    const generation = timesGeneration;
    clearTimesCache();
    expect(timesCache.size).toBe(0);
    expect(timesGeneration).toBe(generation + 1);
  });
  it("groups strokes and sorts distances numerically", () => {
    const groups = groupedEvents([
      ["1000_FR", "1000"],
      ["100_BR", "100 breast"],
      ["50_FR", "50"],
      ["200_IM", "200 IM"],
      ["100_MED-R", "relay"],
      ["100_FR", "100"],
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Freestyle",
      "Breaststroke",
      "Individual Medley",
      "Medley Relays",
    ]);
    expect(groups[0].options.map(([id]) => id)).toEqual([
      "50_FR",
      "100_FR",
      "1000_FR",
    ]);
  });
  it("female is the default while both sexes exclude mixed and unknown genders", () => {
    const race = {
      relay: false,
      course: "SCY",
      event: "100_FR",
      date: "2026-01-01",
      gender: "M",
    } as Race;
    expect(matches(race, initialFilters)).toBe(false);
    expect(matches(race, { ...initialFilters, genders: ["F", "M"] })).toBe(
      true,
    );
    expect(
      matches(
        { ...race, gender: "X" },
        { ...initialFilters, genders: ["F", "M"] },
      ),
    ).toBe(false);
  });
});

describe("relay result requests", () => {
  it("supports individual race detail lookups and relay rankings", () => {
    expect(
      parseTimesQuery(new URLSearchParams("view=race&raceId=relay-a")).input,
    ).toMatchObject({ raceId: "relay-a" });
    expect(
      parseTimesQuery(
        new URLSearchParams(
          "view=rankings&relay=true&genders=X&mode=performances",
        ),
      ).input,
    ).toMatchObject({ relay: true, genders: ["X"], mode: "performances" });
  });
});
