// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import PastMeetPerformance from "@/components/collection/PastMeetPerformance";
import {
  meetPerformance,
  pastMeetCatalog,
} from "@/components/collection/meet-performance";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import type { Race } from "@/features/swimming/domain/times";

afterEach(cleanup);

const race: Race = {
  id: "final",
  athleteId: "swimmer",
  time: 59400,
  meet: "Fall Classic",
  meetId: "fall",
  date: "2026-11-08",
  event: "100_FR",
  course: "SCY",
  round: "F",
  status: "OK",
  official: true,
  team: "velocity-swimming",
  gender: "F",
  ageAtSwim: 13,
  relay: false,
};
const prior: Race = {
  ...race,
  id: "previous",
  time: 60000,
  meet: "Opening Meet",
  meetId: "opening",
  date: "2026-10-01",
};

it("uses the full meet dates, falling back to the days swum for older meets", () => {
  const races = [
    { ...prior, id: "earlier", date: "2026-09-30" },
    prior,
    { ...race, meetStartDate: "2026-11-06", meetEndDate: "2026-11-09" },
    { ...race, id: "bad", meetId: "bad", date: "2026-02-30" },
    { ...race, id: "relay", meetId: "relay", relay: true },
    { ...race, id: "split", meetId: "split", split: true },
  ];
  expect(pastMeetCatalog(races)).toEqual([
    { id: "fall", name: race.meet, start: "2026-11-06", date: "2026-11-09" },
    {
      id: "opening",
      name: prior.meet,
      start: "2026-09-30",
      date: "2026-10-01",
    },
  ]);
});

it("keeps recurring meets distinct without IDs and selects all rounds at one meet", () => {
  const races = [
    { ...race, meetId: "", meetStartDate: "2026-11-07" },
    { ...race, id: "prelim", round: "P", meetId: "", date: "2026-11-07" },
    { ...race, id: "last-year", meetId: "", date: "2025-11-07" },
  ];
  const meets = pastMeetCatalog(races);
  expect(meets).toHaveLength(2);
  const report = meetPerformance(meets[0], races, []);
  expect(report.results.map((row) => row.race.id)).toEqual(["prelim", "final"]);
  expect(report.results.map((row) => row.before?.id)).toEqual([
    "last-year",
    "last-year",
  ]);
});

it("uses the same eligible exact-course pre-meet best for every round and sums only drops", () => {
  const races: Race[] = [
    { ...race, meetStartDate: "2026-11-06" },
    { ...race, id: "prelim", round: "P", time: 60750 },
    { ...race, id: "first", event: "50_FR", time: 29000 },
    prior,
    { ...prior, id: "too-late", date: "2026-11-06", time: 55300 },
    { ...prior, id: "flagged", moderationStatus: "flagged", time: 55000 },
    { ...prior, id: "other-course", course: "LCM", time: 57000 },
    { ...prior, id: "different-athlete", athleteId: "other", time: 54000 },
  ];
  const report = meetPerformance(pastMeetCatalog(races)[0], races, []);
  expect(report).toMatchObject({
    swimCount: 3,
    droppedCount: 1,
    totalDroppedMs: 600,
  });
  expect(report.results).toMatchObject([
    { race: { id: "first" }, before: null, deltaMs: null, deltaPercent: null },
    { race: { id: "prelim" }, before: prior, deltaMs: 750, deltaPercent: 1.25 },
    { race: { id: "final" }, before: prior, deltaMs: -600, deltaPercent: -1 },
  ]);
});

it("shows rank, result, round, date and signed changes without rewarding flagged times or DQs", () => {
  const sets: StandardSet[] = [
    {
      id: "standard",
      name: "Motivational",
      governingBody: "USA_Swimming",
      category: "motivational",
      standardType: "age-group",
      seasonYears: "2025–2028",
      effectiveDate: "2025-01-01",
      expirationDate: "2028-12-31",
      cuts: {
        SCY: {
          F: {
            "13-14": {
              "100_FR_SCY": {
                cutsByTier: [
                  { tierName: "A", timeMs: 60000, timeDisplay: "1:00.00" },
                ],
              },
            },
          },
        },
      },
    },
  ];
  const races: Race[] = [
    prior,
    { ...race, id: "lead", resultOrigin: "relay_leadoff", split: true },
    { ...race, id: "prelim", round: "P", time: 60750 },
    { ...race, id: "flagged", moderationStatus: "flagged", time: 58000 },
    {
      ...race,
      id: "dq",
      round: "TT",
      status: "DQ",
      time: 0,
      date: "2026-11-07",
      datePrecision: "meet",
    },
  ];
  render(
    createElement(PastMeetPerformance, {
      meet: pastMeetCatalog(races)[0],
      races,
      sets,
    }),
  );
  const table = within(
    screen.getByRole("table", { name: "Individual results" }),
  );
  expect(table.getAllByRole("row")).toHaveLength(5);
  const final = within(
    table.getByRole("row", {
      name: /100 Freestyle.*SCY.*Final.*Nov 8.*Relay leadoff/,
    }),
  );
  expect(final.getByText("59.40")).toBeTruthy();
  expect(final.getByText("1:00.00")).toBeTruthy();
  expect(final.getByText("−0.60s")).toBeTruthy();
  expect(final.getByText("−1.00%")).toBeTruthy();
  expect(table.getByRole("img", { name: /Gold rank/ })).toBeTruthy();
  expect(
    table.getByRole("row", { name: /Preliminary.*\+0.75s.*\+1.25%/ }),
  ).toBeTruthy();
  expect(table.getByRole("row", { name: /Flagged.*58.00.*—/ })).toBeTruthy();
  expect(
    table.getByRole("row", { name: /Time trial.*DQ.*—/ }).textContent,
  ).not.toContain("Nov 7");
  expect(screen.getByText("0.60s")).toBeTruthy();
});
