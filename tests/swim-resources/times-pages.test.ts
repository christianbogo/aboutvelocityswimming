// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialFilters, type Race } from "@/features/swimming/domain/times";
import RankingsPage from "@/components/collection/RankingsPage";
import RecordsPage from "@/components/collection/RecordsPage";
import MyTimesPage from "@/components/collection/MyTimesPage";
import StandardsPage from "@/components/collection/StandardsPage";

const mocks = vi.hoisted(() => ({
  times: vi.fn(),
  standards: vi.fn(),
  standardSelection: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/supabase/client", () => ({
  hasBackendConfiguration: true,
  browserClient: vi.fn(),
}));
vi.mock("@/components/collection/use-times", () => ({
  useTimes: mocks.times,
  useDebouncedSearch: (value: string) => value,
}));
vi.mock("@/components/collection/use-standards", () => ({
  useStandards: mocks.standards,
}));
vi.mock("@/components/collection/MyTimes", () => ({
  default: ({ onRankings }: { onRankings: (selection: object) => void }) =>
    createElement(
      "button",
      {
        onClick: () =>
          onRankings({
            event: "200_IM",
            course: "LCM",
            gender: "M",
            ageGroup: "15-16",
          }),
      },
      "Athlete rankings",
    ),
}));
vi.mock("@/components/collection/TeamRecords", () => ({
  TeamRecordsSkeleton: () => createElement("p", null, "Loading records"),
  default: ({ onRecord }: { onRecord: (selection: object) => void }) =>
    createElement(
      "button",
      {
        onClick: () =>
          onRecord({
            event: "200_FR-R",
            course: "SCY",
            gender: "F",
            ageGroup: "13-14",
            relay: true,
          }),
      },
      "Record rankings",
    ),
}));
vi.mock("@/components/collection/TimeStandards", () => ({
  useTimeStandardsSelection: mocks.standardSelection,
  TimeStandardsSummary: () => createElement("p", null, "Selected standards"),
  TimeStandardsSummarySkeleton: () => null,
  TimeStandardsSkeleton: () => null,
  default: () => createElement("p", null, "Standard cuts"),
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/tools/rankings");
  mocks.times.mockReturnValue({
    data: { rows: [], total: 0, years: ["2026"], races: [], records: {} },
    loading: false,
    error: "",
    retry: vi.fn(),
  });
  mocks.standards.mockReturnValue({ sets: [], loading: false, error: "" });
  mocks.standardSelection.mockReturnValue({ set: { id: "selected" } });
});
afterEach(cleanup);

const rankingRace: Race = {
  id: "avery-100-free",
  athleteId: "avery",
  athleteName: "Avery Swimmer",
  date: "2026-11-21",
  event: "100_FR",
  course: "SCY",
  time: 61230,
  status: "OK",
  round: "F",
  team: "VS",
  official: true,
  relay: false,
  meetId: "fall-meet",
  meet: "Fall Meet",
};

it("rankings keeps athlete links, row navigation, and result details", () => {
  mocks.times.mockReturnValue({
    data: { rows: [{ race: rankingRace, rank: 1 }], total: 1 },
    loading: false,
    error: "",
  });
  const screen = render(createElement(RankingsPage));
  const table = screen.getByRole("table", {
    name: "Rankings, one best swim per athlete in the selected age groups",
  });
  expect(table.getAttribute("aria-busy")).toBe("false");
  expect(screen.getByRole("columnheader", { name: "Rank" })).toBeTruthy();
  expect(screen.getByText("Nov 21, 2026")).toBeTruthy();
  const profile = screen.getByRole("link", {
    name: "View Times profile for Avery Swimmer",
  });
  expect(profile.textContent).toBe("1:01.23");
  const href = profile.getAttribute("href");
  const url = new URL(href!, window.location.origin);
  expect(url.pathname).toBe("/tools/my-times");
  expect(url.searchParams.get("myAthlete")).toBe("avery");
  fireEvent.click(screen.getByText("Fall Meet"));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(href);

  mocks.push.mockClear();
  profile.addEventListener("click", (event) => event.preventDefault(), {
    once: true,
  });
  fireEvent.click(profile);
  expect(mocks.push).not.toHaveBeenCalled();
});

it("switches college rankings from the first page while keeping the search and filters", () => {
  mocks.times.mockReturnValue({
    data: { rows: [{ race: rankingRace, rank: 1 }], total: 70 },
    loading: false,
    error: "",
  });
  const filters = JSON.stringify({ ...initialFilters, year: "2026" });
  window.history.replaceState(
    {},
    "",
    `/tools/rankings?${new URLSearchParams({ filters, page: "2", search: "Avery" })}`,
  );
  const screen = render(createElement(RankingsPage));
  const toggle = screen.getByRole("switch", { name: "Include College" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  for (const checked of ["true", "false"]) {
    fireEvent.click(toggle);
    screen.rerender(createElement(RankingsPage));
    expect(toggle.getAttribute("aria-checked")).toBe(checked);
    const params = new URLSearchParams(window.location.search);
    expect(params.has("page")).toBe(false);
    expect(params.get("search")).toBe("Avery");
    expect(params.get("filters")).toBe(filters);
    const url = new URL(
      mocks.times.mock.calls.at(-1)![0],
      window.location.origin,
    );
    expect(url.searchParams.get("offset")).toBe("0");
    expect(url.searchParams.get("limit")).toBe("25");
    if (checked === "true") {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(new URLSearchParams(window.location.search).get("page")).toBe("1");
    }
  }
});

it("links the school in the athlete cell separately from the profile and omits college moderation", () => {
  const race: Race = {
    ...rankingRace,
    resultOrigin: "college",
    team: "college-example",
    teamName: "Example University",
    collegeSource: "https://example.edu/swimming/results",
    datePrecision: "meet",
    meetEndDate: "2026-11-23",
    moderationStatus: "flagged",
  };
  mocks.times.mockReturnValue({
    data: { rows: [{ race, rank: 1 }], total: 1 },
    loading: false,
    error: "",
  });
  const screen = render(createElement(RankingsPage));
  const source = screen.getByRole("link", {
    name: /College · Example University.*View result source/,
  });
  expect(source.closest("td")?.textContent).toContain("Avery Swimmer");
  expect(source.getAttribute("href")).toBe(race.collegeSource);
  expect(source.getAttribute("target")).toBe("_blank");
  expect(screen.getByText(/Nov 21.*23, 2026/)).toBeTruthy();
  expect(screen.queryByText("Nov 21, 2026")).toBeNull();
  expect(screen.queryByText(/Under review/)).toBeNull();
  source.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(source);
  expect(mocks.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Avery Swimmer"));
  expect(mocks.push).toHaveBeenCalledWith(
    expect.stringContaining("myAthlete=avery"),
  );
});

it("recent relay results omit ranks and retain individual lineup links", () => {
  window.history.replaceState(
    {},
    "",
    `/tools/rankings?${new URLSearchParams({
      filters: JSON.stringify({
        ...initialFilters,
        event: "200_FR-R",
        mode: "recent",
        relay: true,
      }),
    })}`,
  );
  mocks.times.mockReturnValue({
    data: {
      rows: [
        {
          race: {
            ...rankingRace,
            relay: true,
            event: "200_FR-R",
            status: "DQ",
            members: [{ leg: 1, athleteId: "avery", name: "Avery Swimmer" }],
          },
          rank: 1,
        },
      ],
      total: 1,
    },
    loading: false,
    error: "",
  });
  const screen = render(createElement(RankingsPage));
  expect(screen.queryByRole("switch", { name: "Include College" })).toBeNull();
  expect(
    screen.getByRole("table", {
      name: "Recent event results, newest first",
    }),
  ).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Rank" })).toBeNull();
  expect(screen.getByRole("columnheader", { name: "Relay team" })).toBeTruthy();
  expect(
    screen.getByRole("list", { name: "Relay swimmers" }).children,
  ).toHaveLength(4);
  expect(
    screen
      .getByRole("link", {
        name: "View Times profile for Avery Swimmer",
      })
      .getAttribute("href"),
  ).toContain("myAthlete=avery");
  fireEvent.click(screen.getByText("DQ"));
  expect(mocks.push).not.toHaveBeenCalled();
});

it("loading rankings preserve the previous page shape without exposing stale results", () => {
  const placeholderRows = [0, 1, 2].map((index) => ({
    race: { ...rankingRace, id: `race-${index}` },
    rank: 25 + index,
  }));
  mocks.times.mockReturnValue({
    loading: true,
    placeholderData: { rows: placeholderRows, total: 27 },
    placeholderUrl: "/api/times?view=rankings&offset=24&limit=26",
    error: "",
  });
  const screen = render(createElement(RankingsPage));
  const table = screen.getByRole("table");
  expect(table.getAttribute("aria-busy")).toBe("true");
  expect(table.querySelector("tbody")?.getAttribute("aria-hidden")).toBe(
    "true",
  );
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(screen.queryByText("Avery Swimmer")).toBeNull();
  expect(screen.queryByText("No matching results")).toBeNull();
  expect(
    (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

it("rankings loads only its queries and retains bookmarked filters", () => {
  const filters = {
    ...initialFilters,
    course: "LCM",
    event: "200_IM",
    genders: ["M"],
    ageGroups: ["15-16"],
  };
  window.history.replaceState(
    {},
    "",
    `/tools/rankings?${new URLSearchParams({
      filters: JSON.stringify(filters),
      page: "2",
      search: "Avery",
    })}`,
  );
  render(createElement(RankingsPage));
  const queries = mocks.times.mock.calls.map(
    ([href]) => new URL(href, window.location.origin).searchParams,
  );
  expect(queries.map((query) => query.get("view"))).toEqual([
    "ranking_years",
    "rankings",
  ]);
  expect(Object.fromEntries(queries[1])).toMatchObject({
    course: "LCM",
    event: "200_IM",
    genders: "M",
    ageGroups: "15-16",
    offset: "49",
    limit: "26",
    search: "Avery",
  });
  expect(mocks.standards).toHaveBeenCalledTimes(1);
  expect(mocks.standardSelection).not.toHaveBeenCalled();
});

it("rankings restores one gender and keeps exactly one selected when changing it", () => {
  window.history.replaceState(
    {},
    "",
    `/tools/rankings?${new URLSearchParams({
      filters: JSON.stringify({
        ...initialFilters,
        genders: ["X", "M", "F"],
        relay: true,
      }),
      page: "2",
    })}`,
  );
  const screen = render(createElement(RankingsPage));
  const rankingQuery = mocks.times.mock.calls.find(([href]) =>
    href.includes("view=rankings&"),
  )?.[0];
  expect(
    new URL(rankingQuery, window.location.origin).searchParams.get("genders"),
  ).toBe("M");
  fireEvent.click(screen.getByRole("button", { name: "Gender: Male" }));
  expect(
    screen.getByRole("button", { name: "Male" }).getAttribute("aria-pressed"),
  ).toBe("true");
  expect(screen.queryByRole("button", { name: "Mixed" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Female" }));
  screen.rerender(createElement(RankingsPage));
  expect(new URLSearchParams(window.location.search).has("page")).toBe(false);

  for (let index = 0; index < 2; index += 1) {
    fireEvent.click(screen.getByRole("button", { name: "Gender: Female" }));
    expect(
      screen
        .getByRole("button", { name: "Female" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "Male" }).getAttribute("aria-pressed"),
    ).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Female" }));
    screen.rerender(createElement(RankingsPage));
    expect(
      JSON.parse(new URLSearchParams(window.location.search).get("filters")!)
        .genders,
    ).toEqual(["F"]);
  }
});

it("records skips standards and opens relay performance rankings", () => {
  window.history.replaceState({}, "", "/tools/records?page=7&search=old");
  const screen = render(createElement(RecordsPage));
  expect(mocks.times).toHaveBeenCalledExactlyOnceWith(
    "/api/times?view=records_board",
  );
  expect(mocks.standards).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Record rankings" }));
  const url = new URL(mocks.push.mock.calls[0][0], window.location.origin);
  expect(url.pathname).toBe("/tools/rankings");
  expect(url.hash).toBe("#times-rankings");
  expect(JSON.parse(url.searchParams.get("filters")!)).toMatchObject({
    event: "200_FR-R",
    genders: ["F"],
    ageGroups: ["13-14"],
    mode: "performances",
    relay: true,
  });
  expect(url.searchParams.has("page")).toBe(false);
  expect(url.searchParams.has("search")).toBe(false);
});

it("My Times owns its page and keeps the athlete context when opening rankings", () => {
  window.history.replaceState({}, "", "/tools/my-times?myAthlete=avery");
  const screen = render(createElement(MyTimesPage));
  expect(mocks.times).not.toHaveBeenCalled();
  expect(mocks.standards).toHaveBeenCalledTimes(1);
  expect(mocks.standardSelection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Athlete rankings" }));
  const url = new URL(mocks.push.mock.calls[0][0], window.location.origin);
  expect(url.pathname).toBe("/tools/rankings");
  expect(url.searchParams.get("myAthlete")).toBe("avery");
  expect(JSON.parse(url.searchParams.get("filters")!)).toMatchObject({
    event: "200_IM",
    course: "LCM",
    genders: ["M"],
    ageGroups: ["15-16"],
    mode: "bests",
    relay: false,
  });
});

it("standards owns its selection and does not start results queries", () => {
  const screen = render(createElement(StandardsPage));
  expect(screen.getByText("Standard cuts")).toBeTruthy();
  expect(mocks.standards).toHaveBeenCalledTimes(1);
  expect(mocks.standardSelection).toHaveBeenCalledExactlyOnceWith([]);
  expect(mocks.times).not.toHaveBeenCalled();
});
