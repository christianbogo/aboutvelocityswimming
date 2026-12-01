// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GemFamilyChart } from "@/components/collection/GemFamilyChart";
vi.mock("@/components/collection/SimilarAthletes", () => ({ default: () => null }));
import TimesHighlights from "@/components/collection/TimesHighlights";
import type { MyTimesEvent } from "@/features/swimming/domain/times-query";
import type { StandardSet } from "@/features/swim-resources/types/schema";

afterEach(cleanup);

it("describes all six point totals on one common scale, including empty families", () => {
  const screen = render(
    createElement(GemFamilyChart, {
      points: { IM: 2, FR: 7, DST: 3 },
    }),
  );
  const chart = screen.getByRole("img", {
    name: "Rank points by event family",
  });
  const description = document.getElementById(
    chart.getAttribute("aria-describedby")!,
  )!.textContent;
  expect(description).toContain(
    "IM: 2 points; Fly: 0 points; Back: 0 points; Breast: 0 points; Free: 7 points; Distance: 3 points",
  );
  expect(description).toContain("to 8 points at the outer ring");
  expect(screen.getByText("12")).toBeTruthy();
});

it("renders a readable empty hexagon when no points have been achieved", () => {
  const screen = render(createElement(GemFamilyChart, { points: {} }));
  expect(
    screen.getByRole("img", { name: "Rank points by event family" }),
  ).toBeTruthy();
  expect(
    screen.getByText("No rank points in this selection yet."),
  ).toBeTruthy();
});

it("weights all matched bests once and separates distance from freestyle above highlights", () => {
  const codes = [
    "50_FR",
    "100_FR",
    "200_FR",
    "400_FR",
    "500_FR",
    "100_BK",
    "100_BR",
    "100_FL",
    "200_IM",
  ];
  const events: MyTimesEvent[] = codes.map((event) => ({
    event,
    race: {
      id: event,
      athleteId: "athlete",
      event,
      course: "SCY",
      time:
        (
          {
            "100_BK": 120000,
            "50_FR": 45000,
            "100_FR": 55000,
            "200_FR": 85000,
            "100_BR": 95000,
            "200_IM": 65000,
          } as Record<string, number>
        )[event] ?? 75000,
      date: "2026-06-01",
      ageAtSwim: 14,
      gender: "F",
      status: "OK",
      round: "F",
      team: "velocity-swimming",
      official: true,
      relay: false,
      meetId: "meet",
      meet: "Meet",
    },
    rankRace: null,
    allTimeRank: 1,
    allTimeCount: 1,
    rankAgeGroup: "13-14",
    rankGender: "F",
  }));
  const standard: StandardSet = {
    id: "motivational",
    name: "USA Swimming Motivational",
    governingBody: "USA_Swimming",
    category: "motivational",
    standardType: "age-group",
    seasonYears: "2025–2028",
    effectiveDate: "2025-01-01",
    expirationDate: "2028-12-31",
    cuts: {
      SCY: {
        F: {
          "13-14": Object.fromEntries(
            codes
              .filter((event) => event !== "100_FL")
              .map((event) => [
                `${event}_SCY`,
                {
                  cutsByTier: [
                    { tierName: "B", timeMs: 100000, timeDisplay: "" },
                    { tierName: "BB", timeMs: 90000, timeDisplay: "" },
                    { tierName: "A", timeMs: 80000, timeDisplay: "" },
                    { tierName: "AA", timeMs: 70000, timeDisplay: "" },
                    { tierName: "AAA", timeMs: 60000, timeDisplay: "" },
                    { tierName: "AAAA", timeMs: 50000, timeDisplay: "" },
                  ],
                },
              ]),
          ),
        },
      },
    },
  };
  const screen = render(
    createElement(TimesHighlights, {
      athleteId: "a",
      course: "ALL",
      events,
      sets: [standard],
      onRankings: vi.fn(),
      onBestsGrid: vi.fn(),
    }),
  );
  const chart = screen.getByRole("img", {
    name: "Your rank points by event family",
  });
  expect(
    document.getElementById(chart.getAttribute("aria-describedby")!)!
      .textContent,
  ).toContain(
    "IM: 10 points; Fly: 0 points; Back: 0 points; Breast: 1 point; Free: 77 points; Distance: 10 points",
  );
  const achieved = screen.getByRole("region", { name: "Standards achieved" });
  const profile = screen.getByRole("region", { name: "Your points profile" });
  expect(within(profile).getByText("98")).toBeTruthy();
  for (const [name, tier, count, points] of [
    ["Bronze", "B", 1, 1],
    ["Silver", "BB", 1, 2],
    ["Gold", "A", 2, 5],
    ["Platinum", "AA", 1, 10],
    ["Diamond", "AAA", 1, 25],
    ["Elite", "AAAA", 1, 50],
  ]) {
    expect(
      within(achieved).getByLabelText(
        `${name}, ${tier}: ${count} bests, ${points} ${points === 1 ? "point" : "points"} each`,
      ),
    ).toBeTruthy();
    expect(within(achieved).getByText(`${tier} standard`)).toBeTruthy();
  }
  expect(within(achieved).queryByText(/events|Each best earns/)).toBeNull();
  expect(screen.queryByText("The best of your bests")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Highlights" })).toBeNull();
  expect(screen.queryByText(/standout swims/)).toBeNull();
  expect(screen.queryByText("Beyond the bests")).toBeNull();
  expect(screen.queryByRole("region", { name: "Stroke coverage" })).toBeNull();
  expect(within(profile).queryByText(/Each axis shows|Each best contributes/)).toBeNull();
  expect(
    achieved.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    chart.compareDocumentPosition(
      screen.getByRole("list", { name: "Top highlights" }),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("keeps same-event bests distinct across courses and includes each in the profile", () => {
  const events: MyTimesEvent[] = ["SCY", "LCM", "SCM"].map((course) => ({
    event: "100_FR",
    race: {
      id: `100_FR_${course}`,
      athleteId: "athlete",
      event: "100_FR",
      course,
      time: 55000,
      date: "2026-06-01",
      ageAtSwim: 14,
      gender: "F",
      status: "OK",
      round: "F",
      team: "velocity-swimming",
      official: true,
      relay: false,
      meetId: "meet",
      meet: "Meet",
    },
    rankRace: null,
    allTimeRank: 1,
    allTimeCount: 1,
    rankAgeGroup: "13-14",
    rankGender: "F",
  }));
  const standard: StandardSet = {
    id: "motivational",
    name: "USA Swimming Motivational",
    governingBody: "USA_Swimming",
    category: "motivational",
    standardType: "age-group",
    seasonYears: "2025–2028",
    effectiveDate: "2025-01-01",
    expirationDate: "2028-12-31",
    cuts: Object.fromEntries(
      ["SCY", "LCM", "SCM"].map((course) => [
        course,
        {
          F: {
            "13-14": {
              [`100_FR_${course}`]: {
                cutsByTier: [
                  { tierName: "B", timeMs: 60000, timeDisplay: "1:00.00" },
                ],
              },
            },
          },
        },
      ]),
    ),
  };
  const onRankings = vi.fn();
  const screen = render(
    createElement(TimesHighlights, {
      athleteId: "a",
      course: "ALL",
      events,
      sets: [standard],
      onRankings,
      onBestsGrid: vi.fn(),
    }),
  );
  const descriptionIds = new Set<string>();
  for (const event of events) {
    const course = event.race!.course;
    const card = screen.getByRole("button", {
      name: `View 100 Freestyle ${course} rankings`,
    });
    const descriptionId = card.getAttribute("aria-describedby")!;
    expect(descriptionId).toContain(course);
    expect(document.getElementById(descriptionId)?.textContent).toContain(
      `in ${course}`,
    );
    descriptionIds.add(descriptionId);
    fireEvent.click(card);
    expect(onRankings).toHaveBeenLastCalledWith(event);
  }
  expect(descriptionIds.size).toBe(3);
  expect(
    within(screen.getByRole("region", { name: "Your points profile" }))
      .getByText("3", { selector: "strong" }),
  ).toBeTruthy();
  expect(
    screen.getByLabelText("Bronze, B: 3 bests, 1 point each"),
  ).toBeTruthy();
});
