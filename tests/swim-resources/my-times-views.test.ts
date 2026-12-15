// @vitest-environment jsdom

import { createElement } from "react";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MyTimes from "@/components/collection/MyTimes";
import type { MyTimesEvent } from "@/features/swimming/domain/times-query";
import type { AccountAthlete, AccountAthletePreferences } from "@/lib/account-athletes";

const mocks = vi.hoisted(() => ({
  times: vi.fn(),
  cachedAthletes: vi.fn(),
  loadAthletes: vi.fn(),
  loadAthlete: vi.fn(),
  searchAthletes: vi.fn(),
  saveAthletes: vi.fn(),
  onRankings: vi.fn(),
}));

vi.mock("@/components/collection/Nemeses", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/features/auth/context", () => ({
  useAuth: () => ({ user: { uid: "user" }, loading: false }),
}));
vi.mock("@/lib/supabase/client", () => ({
  hasBackendConfiguration: true,
}));
vi.mock("@/lib/account-athletes", () => ({
  cachedAccountAthletes: mocks.cachedAthletes,
  loadAccountAthletes: mocks.loadAthletes,
  loadAccountAthlete: mocks.loadAthlete,
  searchAccountAthletes: mocks.searchAthletes,
  saveAccountAthletes: mocks.saveAthletes,
  accountAthletesChangedEvent: "athletes-changed",
}));
vi.mock("@/components/collection/use-times", () => ({
  useTimes: mocks.times,
  useDebouncedSearch: (value: string) => value,
}));

const preferences: AccountAthletePreferences = {
  primaryAthlete: { id: "avery", name: "Avery Swimmer", teamName: "Velocity" },
  favoriteAthletes: [],
};
const eventCodes = [
  "100_FR",
  "200_FR",
  "50_FR",
  "100_BK",
  "200_BK",
  "100_BR",
  "200_BR",
  "100_FL",
  "200_IM",
];
const events: MyTimesEvent[] = eventCodes.map((event, index) => {
  const race = {
    id: `race-${event}`,
    athleteId: "avery",
    event,
    course: "SCY",
    time: 60000 + index * 1000,
    date: "2026-05-10",
    ageAtSwim: 14,
    gender: "F",
    status: "OK",
    round: "F",
    team: "velocity-swimming",
    official: true,
    relay: false,
    meetId: "meet",
    meet: "Spring Invitational",
  };
  return {
    event,
    race,
    rankRace: race,
    allTimeRank: index + 1,
    allTimeCount: 25,
    rankAgeGroup: "13-14",
    rankGender: "F",
  };
});
const standards = { sets: [], loading: false, error: "", retry: vi.fn() };
const page = () =>
  createElement(MyTimes, { standards, onRankings: mocks.onRankings });

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/tools/my-times");
  mocks.cachedAthletes.mockReturnValue(preferences);
  mocks.loadAthletes.mockResolvedValue(preferences);
  mocks.loadAthlete.mockReset().mockResolvedValue(null);
  mocks.searchAthletes.mockReset().mockResolvedValue([]);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    },
  });
  mocks.times.mockImplementation((url: string | null) => ({
    data: url
      ? {
          myTimes: {
            period: "all",
            athleteId: "avery",
            ages: [14],
            years: ["2026"],
            latestAge: 14,
            latestAgeGroup: "13-14",
            events: url.includes("course=SCY") ? events : [],
          },
        }
      : undefined,
    loading: false,
    error: "",
    retry: vi.fn(),
  }));
});
afterEach(cleanup);

it("opens Highlights by default and limits the ranked cards to three featured and five compact bests", async () => {
  const screen = render(page());
  await screen.findByRole("button", { name: "View: Highlights" });
  expect(screen.getByRole("button", { name: "Course: All" })).toBeTruthy();
  const cards = screen.getAllByRole("button", { name: /^View .* rankings$/ });
  expect(cards).toHaveLength(8);
  expect(cards[0].getAttribute("aria-label")).toBe(
    "View 100 Freestyle rankings",
  );
  for (const card of cards) {
    const description = document.getElementById(
      card.getAttribute("aria-describedby") ?? "",
    );
    expect(description?.textContent).toMatch(/Best time .* in SCY/);
    expect(description?.textContent).toContain("All-time team rank");
  }
  expect(
    document.getElementById(cards[0].getAttribute("aria-describedby")!)
      ?.textContent,
  ).toContain("Spring Invitational");
  expect(
    screen.container.querySelectorAll('[data-highlight-size="featured"]'),
  ).toHaveLength(3);
  expect(
    screen.container.querySelectorAll('[data-highlight-size="compact"]'),
  ).toHaveLength(5);
  expect(
    screen.getByRole("heading", { name: "Standards achieved" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "Your points profile" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", {
      name: "View 200 Individual Medley rankings",
    }),
  ).toBeNull();
});

it("keeps athlete and time filters when switching views, and restores the selected grid from the URL", async () => {
  const filters = {
    course: "SCY",
    mode: "years",
    age: "13-14",
    startYear: "2026",
    endYear: "2026",
  };
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({
      myAthlete: "avery",
      myFilters: JSON.stringify(filters),
    })}`,
  );
  const screen = render(page());
  fireEvent.click(
    await screen.findByRole("button", { name: "View: Highlights" }),
  );
  fireEvent.click(
    within(screen.getByRole("group", { name: "View options" })).getByRole(
      "button",
      { name: "Bests Grid" },
    ),
  );
  screen.rerender(page());
  const params = new URLSearchParams(window.location.search);
  expect(params.get("myView")).toBe("bests-grid");
  expect(params.get("myAthlete")).toBe("avery");
  expect(JSON.parse(params.get("myFilters")!)).toEqual(filters);
  expect(screen.getByRole("button", { name: "View: Bests Grid" })).toBeTruthy();
  expect(
    screen.getAllByRole("button", { name: /^View .* rankings$/ }),
  ).toHaveLength(9);

  screen.unmount();
  const restored = render(page());
  expect(
    await restored.findByRole("button", { name: "View: Bests Grid" }),
  ).toBeTruthy();
  fireEvent.click(restored.getByRole("button", { name: "View: Bests Grid" }));
  fireEvent.click(
    within(restored.getByRole("group", { name: "View options" })).getByRole(
      "button",
      { name: "Highlights" },
    ),
  );
  restored.rerender(page());
  expect(new URLSearchParams(window.location.search).has("myView")).toBe(false);
  expect(
    restored.getByRole("button", { name: "View: Highlights" }),
  ).toBeTruthy();
});

it("falls back to Highlights for an unknown shared view and preserves rankings navigation", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myView=unknown");
  const screen = render(page());
  expect(
    await screen.findByRole("button", { name: "View: Highlights" }),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "View 100 Freestyle rankings" }),
  );
  expect(mocks.onRankings).toHaveBeenCalledExactlyOnceWith({
    event: "100_FR",
    course: "SCY",
    gender: "F",
    ageGroup: "13-14",
  });
});

it("does not invent additional highlight cards when the athlete has fewer than eight bests", async () => {
  mocks.times.mockImplementation((url: string | null) => ({
    data: {
      myTimes: {
        period: "all",
        athleteId: "avery",
        ages: [14],
        years: ["2026"],
        latestAge: 14,
        latestAgeGroup: "13-14",
        events: url?.includes("course=SCY")
          ? [events[0], { ...events[1], race: null }]
          : [],
      },
    },
    loading: false,
    error: "",
    retry: vi.fn(),
  }));
  const screen = render(page());
  await screen.findByRole("button", { name: "View: Highlights" });
  expect(
    screen.getAllByRole("button", { name: /^View .* rankings$/ }),
  ).toHaveLength(1);
  expect(
    screen.getByRole("heading", { name: "Standards achieved" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "Your points profile" }),
  ).toBeTruthy();
});

it("always shows grid stats and dates, excludes 25s, and only offers the college switch", async () => {
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({ myView: "bests-grid", my25s: "true", myFilters: JSON.stringify({ course: "SCY", mode: "all", age: "", startYear: "", endYear: "" }) })}`,
  );
  const withShortEvent = [
    ...events,
    {
      ...events[0],
      event: "25_FR",
      race: { ...events[0].race!, event: "25_FR" },
    },
  ];
  mocks.times.mockImplementation((url: string | null) => ({
    data: url
      ? {
          myTimes: {
            period: "all",
            athleteId: "avery",
            ages: [14],
            years: ["2026"],
            events: withShortEvent,
          },
        }
      : undefined,
    loading: false,
    error: "",
    retry: vi.fn(),
  }));
  const screen = render(page());
  const card = await screen.findByRole("button", {
    name: "View 100 Freestyle rankings",
  });
  expect(card.textContent).toContain("Rank #1");
  expect(within(card).getByText("5/10/26")).toBeTruthy();
  expect(card.textContent).toContain("13–14");
  expect(
    screen.queryByRole("button", { name: "View 25 Freestyle rankings" }),
  ).toBeNull();
  expect(screen.getAllByRole("switch")).toHaveLength(1);
  expect(
    screen
      .getByRole("switch", { name: "Include College" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(
    screen.queryByText("Display preferences saved to profile."),
  ).toBeNull();
});

it("keeps the college selection across views and identifies school bests in both card layouts", async () => {
  const collegeEvent = {
    ...events[0],
    race: {
      ...events[0].race!,
      team: "college-example",
      teamName: "Example University",
      resultOrigin: "college",
      datePrecision: "meet",
      meetEndDate: "2026-05-12",
      ageAtSwim: 20,
    },
    rankAgeGroup: "19&O",
  };
  const screen = render(page());
  const toggle = await screen.findByRole("switch", { name: "Include College" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  mocks.times.mockImplementation((url: string | null) => ({
    data: url
      ? {
          myTimes: {
            period: "all",
            athleteId: "avery",
            ages: [20],
            years: ["2026"],
            events: url.includes("course=SCY") ? [collegeEvent] : [],
          },
        }
      : undefined,
    loading: false,
    error: "",
  }));
  fireEvent.click(toggle);
  screen.rerender(page());
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  const card = () =>
    screen.getByRole("button", { name: /^View 100 Freestyle(?: SCY)? rankings$/ });
  expect(within(card()).getByText("College · Example University")).toBeTruthy();
  expect(card().textContent).toMatch(/May 10.*12, 2026/);
  expect(card().textContent).toContain("19 & over women");
  for (const view of ["Bests Grid", "Swim History", "Race View"]) {
    fireEvent.click(screen.getByRole("button", { name: /^View: / }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "View options" })).getByRole(
        "button",
        { name: view },
      ),
    );
    screen.rerender(page());
    expect(
      screen
        .getByRole("switch", { name: "Include College" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    if (view === "Bests Grid") {
      expect(card().textContent).toMatch(/May 10.*12, 2026/);
      expect(
        within(card()).getByText("College · Example University"),
      ).toBeTruthy();
    }
  }
  fireEvent.click(toggle);
  screen.rerender(page());
  expect(toggle.getAttribute("aria-checked")).toBe("false");
});

it("opens Swim History without requesting bests and keeps the athlete and course on return", async () => {
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({
      myView: "history",
      myAthlete: "avery",
      myFilters: JSON.stringify({
        ...{ course: "LCM", mode: "all", age: "", startYear: "", endYear: "" },
      }),
    })}`,
  );
  const screen = render(page());
  await screen.findByRole("button", { name: "View: Swim History" });
  expect(
    mocks.times.mock.calls.some(([url]) => url?.includes("view=history")),
  ).toBe(true);
  expect(
    mocks.times.mock.calls.some(([url]) => url?.includes("view=my_times")),
  ).toBe(false);
  expect(screen.queryByRole("button", { name: /Best times from:/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View: Swim History" }));
  fireEvent.click(
    within(screen.getByRole("group", { name: "View options" })).getByRole(
      "button",
      { name: "Bests Grid" },
    ),
  );
  screen.rerender(page());
  expect(
    screen.getByRole("button", { name: "Course: Long Course Meters" }),
  ).toBeTruthy();
  expect(new URLSearchParams(window.location.search).get("myAthlete")).toBe(
    "avery",
  );
  expect(
    mocks.times.mock.calls.some(([url]) => url?.includes("view=my_times")),
  ).toBe(true);
});

it("resets history pagination when the college selection changes", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myView=history");
  mocks.times.mockReturnValue({
    data: { rows: [{ race: events[0].race }], total: 80 },
    loading: false,
    error: "",
  });
  const screen = render(page());
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  const toggle = screen.getByRole("switch", { name: "Include College" });
  fireEvent.click(toggle);
  screen.rerender(page());
  expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  fireEvent.click(toggle);
  screen.rerender(page());
  expect(screen.getByText("Page 1 of 2")).toBeTruthy();
});

function mockCourses(emptyCourse = "") {
  mocks.times.mockImplementation((url: string | null) => {
    const params = url
      ? new URL(url, "https://velocity.test").searchParams
      : null;
    const course = params?.get("course") || "SCY";
    return {
      data: url
        ? {
            myTimes: {
              period: "all",
              athleteId: "avery",
              ages: [12, 14],
              years: ["2025", "2026"],
              latestAge: 14,
              events:
                course === emptyCourse
                  ? []
                  : events.map((event) => ({
                      ...event,
                      race: event.race
                        ? {
                            ...event.race,
                            id: `${course}-${event.event}`,
                            course,
                            ageAtSwim: 12,
                          }
                        : null,
                    })),
            },
          }
        : undefined,
      loading: false,
      error: "",
      retry: vi.fn(),
    };
  });
}

it("defaults to all three course grids in order with distinct card descriptions and rankings destinations", async () => {
  mockCourses();
  window.history.replaceState(
    {},
    "",
    "/tools/my-times?myView=bests-grid",
  );
  const screen = render(page());
  await screen.findByRole("button", { name: "Course: All" });
  const headings = screen
    .getAllByRole("heading")
    .map((heading) => heading.textContent);
  const labels = [
    "Short Course Yards SCY",
    "Long Course Meters LCM",
    "Short Course Meters SCM",
  ];
  expect(headings.filter((heading) => labels.includes(heading!))).toEqual(
    labels,
  );
  const ids = [...screen.container.querySelectorAll("[id]")].map(
    (element) => element.id,
  );
  expect(new Set(ids).size).toBe(ids.length);
  fireEvent.click(
    screen.getByRole("button", { name: "View 100 Freestyle LCM rankings" }),
  );
  expect(mocks.onRankings).toHaveBeenLastCalledWith(
    expect.objectContaining({ course: "LCM", event: "100_FR" }),
  );
  expect(
    mocks.times.mock.calls
      .filter(([url]) => url)
      .map(([url]) =>
        new URL(url, "https://velocity.test").searchParams.get("course"),
      ),
  ).toEqual(expect.arrayContaining(["SCY", "LCM", "SCM"]));
});

it("retains an empty course section and uses latest-swim age rather than an older best's age", async () => {
  mockCourses("SCM");
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({ myView: "bests-grid", myFilters: JSON.stringify({ course: "ALL", mode: "age", age: "", startYear: "", endYear: "" }) })}`,
  );
  const screen = render(page());
  await screen.findByRole("button", { name: "Age Range: 13–14" });
  expect(
    screen.getByRole("region", { name: "Short Course Meters best times" })
      .textContent,
  ).toContain("No times in this course");
  const queries = mocks.times.mock.calls
    .filter(([url]) => url)
    .map(([url]) => new URL(url, "https://velocity.test").searchParams);
  expect(
    queries
      .filter((q) => q.has("ageGroup"))
      .map((q) => [q.get("course"), q.get("ageGroup")]),
  ).toEqual(
    expect.arrayContaining([
      ["SCY", "13-14"],
      ["LCM", "13-14"],
      ["SCM", "13-14"],
    ]),
  );
});

it("requires an event in Race View without requesting best times", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myView=race");
  const screen = render(page());
  await screen.findByRole("button", { name: "View: Race View" });
  expect(screen.queryByRole("button", { name: /Best times from:/ })).toBeNull();
  expect(
    mocks.times.mock.calls.some(([url]) => url?.includes("view=my_times")),
  ).toBe(false);
});

it("opens Meet Analysis for the selected athlete without applying best-time or course filters", async () => {
  const myFilters = JSON.stringify({
    course: "LCM", mode: "years", age: "", startYear: "2023", endYear: "2024",
  });
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({ myView: "race", myAthlete: "avery", myFilters })}`,
  );
  const screen = render(page());
  fireEvent.click(await screen.findByRole("button", { name: "View: Race View" }));
  fireEvent.click(screen.getByRole("button", { name: "Meet Analysis" }));
  screen.rerender(page());
  const params = new URLSearchParams(window.location.search);
  expect(params.get("myView")).toBe("meet-analysis");
  expect(params.get("myAthlete")).toBe("avery");
  expect(params.get("myFilters")).toBe(myFilters);
  expect(screen.getByRole("button", { name: "View: Meet Analysis" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Course:|^Best times from:/ })).toBeNull();
  expect(mocks.times.mock.calls.some(([url]) => url?.includes("view=my_times"))).toBe(false);
});

const foundAthlete: AccountAthlete = {
  id: "jordan",
  name: "Jordan Nearby",
  teamName: "Neighboring Swim Club",
  swimCount: 24,
};

async function openAthleteSearch(screen: ReturnType<typeof render>) {
  fireEvent.click(await screen.findByRole("button", { name: /^Athlete:/ }));
  fireEvent.click(screen.getByRole("button", { name: "Find athlete" }));
  const dialog = await screen.findByRole("dialog", { name: "Find athlete" });
  return {
    dialog,
    input: within(dialog).getByRole("searchbox", { name: "Search athletes by name" }),
  };
}

it("finds an athlete below Manage athletes, shows their times, and restores the selection after reload without following them", async () => {
  window.history.replaceState(
    {},
    "",
    `/tools/my-times?${new URLSearchParams({
      myView: "bests-grid",
      myFilters: JSON.stringify({ course: "SCY", mode: "years", age: "13-14", startYear: "2026", endYear: "2026" }),
    })}`,
  );
  mocks.searchAthletes.mockResolvedValue([foundAthlete]);
  mocks.loadAthlete.mockResolvedValue(foundAthlete);
  const screen = render(page());
  fireEvent.click(await screen.findByRole("button", { name: "Athlete: Avery Swimmer" }));
  const options = screen.getByRole("group", { name: "Athlete options" });
  const manage = within(options).getByRole("link", { name: /Manage athletes/ });
  const find = within(options).getByRole("button", { name: "Find athlete" });
  expect(manage.nextElementSibling).toBe(find);
  fireEvent.click(find);
  const dialog = await screen.findByRole("dialog", { name: "Find athlete" });
  const input = within(dialog).getByRole("searchbox", { name: "Search athletes by name" });
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole("group", { name: "Athlete options" })).toBeNull();
  fireEvent.change(input, { target: { value: "Jordan" } });
  fireEvent.click(await within(dialog).findByRole("button", { name: "Select Jordan Nearby" }));
  screen.rerender(page());
  expect(screen.queryByRole("dialog", { name: "Find athlete" })).toBeNull();
  expect(screen.getByRole("button", { name: "Athlete: Jordan Nearby" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Course: Short Course Yards" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Best times from: All-Time" })).toBeTruthy();
  const params = new URLSearchParams(window.location.search);
  expect(params.get("myAthlete")).toBe("jordan");
  expect(params.get("myView")).toBe("bests-grid");
  expect(JSON.parse(params.get("myFilters")!)).toEqual({
    course: "SCY", mode: "all", age: "", startYear: "", endYear: "",
  });
  expect(mocks.times.mock.calls.some(([url]) => url?.includes("athleteId=jordan"))).toBe(true);
  expect(mocks.saveAthletes).not.toHaveBeenCalled();
  screen.unmount();
  const restored = render(page());
  expect(await restored.findByRole("button", { name: "Athlete: Jordan Nearby" })).toBeTruthy();
  expect(mocks.loadAthlete).toHaveBeenCalledWith("jordan", expect.any(AbortSignal));
  expect(mocks.saveAthletes).not.toHaveBeenCalled();
});

it("waits for a usable athlete name and distinguishes an empty search from a retryable failure", async () => {
  const screen = render(page());
  const { dialog, input } = await openAthleteSearch(screen);
  fireEvent.change(input, { target: { value: "J" } });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
  expect(mocks.searchAthletes).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "Nobody" } });
  await within(dialog).findByText(/no athletes/i);
  expect(within(dialog).queryByRole("button", { name: "Retry search" })).toBeNull();
  mocks.searchAthletes.mockRejectedValueOnce(new Error("Offline"));
  fireEvent.change(input, { target: { value: "Jordan" } });
  const retry = await within(dialog).findByRole("button", { name: "Retry search" });
  mocks.searchAthletes.mockResolvedValue([foundAthlete]);
  fireEvent.click(retry);
  expect(await within(dialog).findByRole("button", { name: "Select Jordan Nearby" })).toBeTruthy();
});

it("keeps newer search results when a previous request finishes late and cancels pending work when dismissed", async () => {
  let resolveOld!: (athletes: AccountAthlete[]) => void;
  mocks.searchAthletes.mockImplementation((query: string) => query === "Older"
    ? new Promise<AccountAthlete[]>((resolve) => { resolveOld = resolve; })
    : Promise.resolve([foundAthlete]));
  const screen = render(page());
  const { dialog, input } = await openAthleteSearch(screen);
  fireEvent.change(input, { target: { value: "Older" } });
  await waitFor(() => expect(mocks.searchAthletes).toHaveBeenCalledWith("Older", expect.any(AbortSignal)));
  const oldSignal = mocks.searchAthletes.mock.calls[0][1] as AbortSignal;
  fireEvent.change(input, { target: { value: "Jordan" } });
  await within(dialog).findByRole("button", { name: "Select Jordan Nearby" });
  expect(oldSignal.aborted).toBe(true);
  await act(async () => resolveOld([{ ...foundAthlete, id: "old", name: "Older Result" }]));
  expect(within(dialog).queryByRole("button", { name: "Select Older Result" })).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Select Jordan Nearby" })).toBeTruthy();
  fireEvent.change(input, { target: { value: "Pending" } });
  await waitFor(() => expect(mocks.searchAthletes).toHaveBeenCalledWith("Pending", expect.any(AbortSignal)));
  const pendingSignal = mocks.searchAthletes.mock.calls.at(-1)![1] as AbortSignal;
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog", { name: "Find athlete" })).toBeNull();
  expect(pendingSignal.aborted).toBe(true);
  expect(new URLSearchParams(window.location.search).has("myAthlete")).toBe(false);
});
