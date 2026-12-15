import { expect, it, vi } from "vitest";
import { parseTimesQuery } from "@/features/swimming/domain/times-query";
import { validTime, type Race } from "@/features/swimming/domain/times";
import { matchesCollegeRace } from "@/lib/college/matches";
import { collegeRankingPage } from "@/lib/college/rankings";
import { getCollegeRaces } from "@/lib/college/results";

vi.mock("server-only", () => ({}));

it("keeps individual college race facts tied to a public athlete, source and school", () => {
  const races = getCollegeRaces();
  expect(races.length).toBeGreaterThan(0);
  expect(new Set(races.map((r) => r.id)).size).toBe(races.length);
  const seen = new Set<string>();
  for (const r of races) {
    expect(r.athleteId).toBeTruthy();
    expect(r.athleteName).toBeTruthy();
    expect(r.team).toMatch(/^college-/);
    expect(r.teamName).toBeTruthy();
    expect(new URL(r.collegeSource!).protocol).toBe("https:");
    expect(r.meet).toBeTruthy();
    expect(r.resultOrigin).toBe("college");
    expect(r.course).toBe("SCY");
    expect(r.event).toMatch(
      /^(50|100|200|400|500|1000|1650)_(FR|BK|BR|FL|IM)$/,
    );
    expect(r.round).toMatch(/^(F|P|TT|S)?$/);
    expect(r.gender).toMatch(/^[FM]$/);
    expect(validTime(r)).toBe(true);
    expect(r.time % 10).toBe(0);
    expect(
      r.ageAtSwim == null ||
        (Number.isInteger(r.ageAtSwim) && r.ageAtSwim >= 16),
    ).toBe(true);
    expect(new Date(r.date).toISOString().slice(0, 10)).toBe(r.date);
    if (r.datePrecision === "meet") {
      expect(r.meetStartDate).toBe(r.date);
      expect(Date.parse(r.meetEndDate!)).toBeGreaterThan(Date.parse(r.date));
    }
    const key = [r.athleteId, r.date, r.event, r.round, r.time].join("/");
    expect(seen.has(key), key).toBe(false);
    seen.add(key);
  }
});

it("preserves transfers and identical times from distinct rounds", () => {
  const gyde = getCollegeRaces().filter(
    (r) => r.athleteName === "Kathryn Gyde",
  );
  expect(new Set(gyde.map((r) => r.team))).toEqual(
    new Set(["college-nmsu", "college-wsu"]),
  );
  expect(new Set(gyde.map((r) => r.athleteId)).size).toBe(1);
  expect(
    gyde
      .filter(
        (r) =>
          r.date === "2024-02-29" && r.event === "50_FR" && r.time === 23370,
      )
      .map((r) => r.round)
      .sort(),
  ).toEqual(["F", "P"]);
});

it("requires explicit opt-in and validates its value", () => {
  const query = (extra: string) =>
    parseTimesQuery(new URLSearchParams("view=rankings&event=100_FR" + extra));
  expect(query("&includeCollege=false")).toEqual(query(""));
  expect(query("&includeCollege=true").input.includeCollege).toBe(true);
  expect(() => query("&includeCollege=yes")).toThrow(/college/i);
  expect(() => parseTimesQuery(new URLSearchParams("view=college"))).toThrow(
    /athleteId/,
  );
});

const swim: Race = {
  ...getCollegeRaces()[0],
  id: "college-y",
  athleteId: "y",
  athleteName: "Yun West",
  event: "100_FR",
  gender: "F",
  ageAtSwim: 19,
  time: 50500,
  date: "2025-12-15",
  round: "F",
  meet: "Championships (A)",
};

it("applies race filters without treating class years as ages", () => {
  expect(
    matchesCollegeRace(swim, {
      ageGroups: ["13-14", "19&O"],
      course: "SCY",
      event: "100_FR",
      genders: ["F"],
      round: "F",
      meetSearch: "(a)",
      year: "2025",
      startDate: "2025-12-15",
      endDate: "2025-12-15",
    }),
  ).toBe(true);
  for (const filters of [
    { ageGroups: ["17-18"] },
    { ageAtSwim: 18 },
    { startYear: 2026 },
    { endYear: 2024 },
    { round: "P" },
    { genders: ["M"] },
    { status: "DQ" },
    { event: "50_FR" },
    { course: "LCM" },
    { meetSearch: "(.*)" },
    { official: "unofficial" },
    { relay: true },
  ]) {
    expect(matchesCollegeRace(swim, filters)).toBe(false);
  }
  const unknown = { ...swim, ageAtSwim: null };
  expect(matchesCollegeRace(unknown, { ageGroups: ["Open"] })).toBe(true);
  expect(matchesCollegeRace(unknown, { ageGroup: "19&O" })).toBe(false);
});

const club = ["x", "y", "z"].map((id, index) => ({
  id,
  athlete_id: id,
  search_name: id === "y" ? "Yun West" : "Other",
  date: "2024-01-01",
  event: "100_FR",
  course: "SCY",
  time: [50500, 51400, 50800][index],
}));
it("selects one best across teams and ranks ties before name search and pagination", () => {
  expect(collegeRankingPage(club, [swim], {})).toEqual({
    total: 3,
    rows: [
      { id: "x", rank: 1 },
      { id: "college-y", rank: 1 },
      { id: "z", rank: 3 },
    ],
  });
  expect(
    collegeRankingPage(club, [swim], { search: "other", offset: 1, limit: 1 }),
  ).toEqual({ total: 2, rows: [{ id: "z", rank: 3 }] });
  expect(
    collegeRankingPage(club, [{ ...swim, time: 52000 }], { search: "west" })
      .rows,
  ).toEqual([{ id: "y", rank: 3 }]);
  expect(
    collegeRankingPage(club, [{ ...swim, time: 51400 }], { search: "west" })
      .rows,
  ).toEqual([{ id: "college-y", rank: 3 }]);
  expect(
    collegeRankingPage(club, [swim], { mode: "performances", search: "west" }),
  ).toEqual({
    total: 2,
    rows: [
      { id: "college-y", rank: 1 },
      { id: "y", rank: 4 },
    ],
  });
  expect(
    collegeRankingPage(club, [swim], { mode: "recent", limit: 1 }),
  ).toEqual({ total: 4, rows: [{ id: "college-y" }] });
});
