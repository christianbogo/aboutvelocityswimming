// @vitest-environment jsdom
import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TeamData } from "@/components/collection/team-data";
import { seasonSnapshot } from "@/features/swimming/domain/team";
import { AuthContext, type AuthContextValue } from "@/features/auth/context";
import HomeTeam from "@/components/collection/HomeTeam";
import Hero from "@/components/Hero";
import Overview from "@/components/Overview";
import TeamGoalDetails from "@/components/collection/TeamGoalDetails";
import TeamPage from "@/components/collection/TeamPage";
import { sets, swim } from "./team-fixtures";

const standards = vi.hoisted(() => ({
  sets: [] as typeof sets,
  loading: false,
  error: "",
  retry: vi.fn(),
}));
vi.mock("@/components/collection/use-standards", () => ({
  useStandards: () => standards,
}));
const meets = ["latest", "older", "oldest"].map((id) => ({
  id,
  name: id,
  start: "2026-11-01",
  date: "2026-11-01",
}));
const data: TeamData = {
  asOf: "2026-11-27",
  seasonStart: "2026-09-01",
  seasonSwims: [],
  roster: [
    { id: "member", name: "Taylor Swimmer", group: "Prep", athleteId: null },
  ],
  bests: [],
  meets,
  meet: meets[0],
  before: [],
  swims: [],
};
const fetchMock = vi.fn();
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function openTeam() {
  render(createElement(TeamPage));
  await screen.findByRole("heading", { name: "Rank Counts" });
}
beforeEach(() => {
  standards.sets = sets;
  standards.error = "";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(respond(data));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("opens the whole team into group standings in every rank view", async () => {
  standards.sets = structuredClone(sets);
  standards.sets[0].cuts.SCY!.F!["10&U"] = {
    "100_FR_SCY": {
      cutsByTier: [{ tierName: "A", timeMs: 95000, timeDisplay: "" }],
    },
  };
  fetchMock.mockResolvedValueOnce(
    respond({
      ...data,
      roster: [
        ...data.roster,
        { id: "a", name: "Alex", group: "Prep", athleteId: "one" },
        { id: "b", name: "Bailey", group: "Juniors", athleteId: "two" },
      ],
      seasonSwims: [swim("a", 95000), swim("b", 95000, { athleteId: "two" })],
      bests: [swim("a", 95000), swim("b-best", 85000, { athleteId: "two" })],
    } satisfies TeamData),
  );
  await openTeam();
  const progress = screen.getByRole("progressbar");
  expect(progress.getAttribute("aria-valuemax")).toBe("1500");
  expect(progress.getAttribute("aria-valuenow")).toBe("2");
  expect(screen.getByText("1,498 points to go")).toBeTruthy();

  for (const [view, counts] of [
    ["Season Progress", ["Bronze: 2"]],
    ["Career View", ["Bronze: 1", "Silver: 1"]],
    ["Competitive Profile", ["Gold: 1", "Silver: 1"]],
  ] as const) {
    fireEvent.click(screen.getByRole("button", { name: view }));
    const summary = screen.getByText("Whole Team").closest("summary")!;
    const team = summary.closest("details")!;
    expect(team.open).toBe(false);
    expect(within(summary).getByText("3 athletes")).toBeTruthy();
    for (const count of counts)
      expect(within(summary).getByLabelText(count)).toBeTruthy();
    expect(progress.getAttribute("aria-valuenow")).toBe("2");
    fireEvent.click(summary);
    expect(team.open).toBe(true);
    const groups = [...team.querySelectorAll(":scope > details")];
    expect(
      groups.map((group) => group.querySelector("summary strong")?.textContent),
    ).toEqual(["Prep", "Age Groupers", "Juniors", "Seniors"]);
    expect(groups.every((group) => !group.hasAttribute("open"))).toBe(true);
    const prep = groups[0] as HTMLDetailsElement;
    fireEvent.click(prep.querySelector("summary")!);
    expect(prep.open).toBe(true);
    expect(within(prep).getByLabelText("Place 1")).toBeTruthy();
    expect(within(prep).getByLabelText("Place 2")).toBeTruthy();
    expect(within(prep).getByText("Not linked to Times")).toBeTruthy();
    expect(
      within(prep).getByRole("link", { name: "Alex" }).getAttribute("href"),
    ).toBe("/tools/my-times?myAthlete=one");
    expect(within(prep).queryByText("Bailey")).toBeNull();
    if (view === "Competitive Profile")
      expect(
        within(prep).getByRole("img", { name: /Prep rank distribution/ }),
      ).toBeTruthy();
  }
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("switches rank views and focuses the window without fetching again", async () => {
  await openTeam();
  fireEvent.click(screen.getByRole("button", { name: "Competitive Profile" }));
  expect(screen.getByText("10&U")).toBeTruthy();
  expect(screen.getByText("15&O")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Season Progress" }));
  expect(screen.getByText(/since September 1, 2026/)).toBeTruthy();
  fireEvent(window, new Event("focus"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("steps through and filters season standings without replay, athlete controls, or refetching", async () => {
  standards.sets = sets;
  fetchMock.mockResolvedValueOnce(
    respond({
      ...data,
      roster: [
        { id: "a", name: "Alex", group: "Prep", athleteId: "one" },
        { id: "b", name: "Bailey", group: "Juniors", athleteId: "two" },
      ],
      seasonSwims: [
        swim("bronze", 95000, { date: "2026-09-17" }),
        swim("silver", 85000),
        swim("gold", 75000, { athleteId: "two" }),
      ],
    } satisfies TeamData),
  );
  await openTeam();
  const section = screen.getByRole("region", { name: /Season Trends/ });
  const trends = within(section);
  const slider = trends.getByRole("slider", { name: "Season date" });
  const readout = () => slider.getAttribute("aria-valuetext");
  const click = (name: string) =>
    fireEvent.click(trends.getByRole("button", { name }));
  expect(section.previousElementSibling?.getAttribute("aria-labelledby")).toBe(
    "team-ranks",
  );
  expect(section.nextElementSibling?.getAttribute("aria-labelledby")).toBe(
    "team-highlights",
  );
  expect(readout()).toBe("Nov 27, 2026, 7 points, 2 ranked events");
  expect(
    trends.getByRole("img", { name: /Whole team rank points/ }),
  ).toBeTruthy();
  click("2 ranked events");
  expect(
    trends.getByRole("img", { name: /Whole team ranked events/ }),
  ).toBeTruthy();
  expect(trends.queryByRole("button", { name: /play|pause/i })).toBeNull();
  expect(trends.queryByLabelText("Athlete")).toBeNull();
  expect(trends.getByText(/the team earns the difference/)).toBeTruthy();
  click("Previous date");
  expect(readout()).toBe("Nov 1, 2026, 7 points, 2 ranked events");
  fireEvent.change(slider, { target: { value: "1" } });
  expect(readout()).toBe("Sep 17, 2026, 1 point, 1 ranked event");
  expect(trends.getByRole("figure", { name: /Sep 17, 2026/ })).toBeTruthy();
  click("Next date");
  expect(readout()).toBe("Nov 1, 2026, 7 points, 2 ranked events");
  const group = trends.getByLabelText("Training group");
  fireEvent.change(group, { target: { value: "Prep" } });
  expect(trends.queryByRole("option", { name: "Bailey" })).toBeNull();
  expect(trends.getByRole("button", { name: "2 points" })).toBeTruthy();
  fireEvent.change(group, { target: { value: "Seniors" } });
  expect(trends.getByText("No ranked swims this season.")).toBeTruthy();
  expect(trends.queryByRole("slider")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("keeps meet breakdowns off Team while preserving rank views", async () => {
  await openTeam();
  expect(screen.queryByRole("combobox", { name: "Meet" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Meet Breakdown" })).toBeNull();
  expect(
    screen.getByRole("heading", { name: "Athlete Highlights" }),
  ).toBeTruthy();
});

it("preserves data and expanded roster on failed background refresh", async () => {
  await openTeam();
  const prep = () =>
    screen
      .getByText("Prep", { selector: "summary strong" })
      .closest("details")!;
  fireEvent.click(screen.getByText("Whole Team"));
  const group = prep();
  group.open = true;
  const pending = deferred();
  fetchMock.mockReturnValueOnce(pending.promise);
  fireEvent(window, new Event("ies-times-changed"));
  fireEvent(window, new Event("ies-times-changed"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(group.open).toBe(true);
  await act(async () =>
    pending.resolve(respond({ error: "Refresh unavailable" }, 503)),
  );
  expect(screen.getByRole("heading", { name: "Rank Counts" })).toBeTruthy();
  expect(group.open).toBe(true);
  fetchMock.mockResolvedValueOnce(respond(data));
  fireEvent.click(
    within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }),
  );
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(prep()).toBe(group);
});

it("does not present zero ranks when standards failed to load without a cached copy", async () => {
  standards.sets = [];
  standards.error = "Standards unavailable";
  render(createElement(TeamPage));
  await screen.findByText("Standards unavailable");
  expect(screen.queryByRole("heading", { name: "Rank Counts" })).toBeNull();
});

it("links the home goal to the rank breakdown below the mission and shows only whole-team trends", async () => {
  fetchMock.mockResolvedValueOnce(
    respond({
      ...data,
      roster: [
        { id: "a", name: "Alex", group: "Prep", athleteId: "one" },
        { id: "b", name: "Bailey", group: "Juniors", athleteId: "two" },
      ],
      seasonSwims: [
        swim("bronze", 95000),
        swim("silver", 85000),
        swim("gold", 75000, { athleteId: "two" }),
      ],
    } satisfies TeamData),
  );
  const progress = {
    asOf: data.asOf,
    seasonStart: data.seasonStart,
    counts: { AAAA: 15 },
    timeline: [
      seasonSnapshot(data.seasonStart, {}),
      seasonSnapshot(data.asOf, { AAAA: 15 }),
    ],
  };
  const home = (user: AuthContextValue["user"]) =>
    createElement(
      AuthContext.Provider,
      { value: { user, loading: false, logout: vi.fn(), isAdmin: false } },
      createElement(
        "main",
        null,
        createElement(HomeTeam, { progress }, createElement(Overview)),
      ),
    );
  const { rerender } = render(home(null));
  const checkMission = () => {
    const photo = screen.getByAltText("Velocity Swimming Practice");
    const mission = screen.getByRole("heading", {
      name: "Promoting the development of life skills through the sport of swimming in the greater Wenatchee Valley.",
    });
    const section = mission.closest<HTMLElement>("#overview")!;
    expect(photo.closest("header")?.contains(section)).toBe(true);
    expect(
      within(section).getByText(
        "Fostering excellence, resilience, and community since 1975",
      ),
    ).toBeTruthy();
    return mission;
  };
  checkMission();
  expect(screen.getByText("50%")).toBeTruthy();
  const summary = () =>
    screen.getByRole("group", { name: "Whole Team season ranks" });
  const checkBars = (score: string) => {
    const link = screen.getByRole("link", { name: /View team points by rank/ });
    const details = screen.getByRole("region", { name: "Team progress" });
    expect(link.getAttribute("href")).toBe(`#${details.id}`);
    expect(link.closest("header")?.nextElementSibling).toBe(details);
    const top = within(link).getByRole("progressbar");
    const lower = within(details).getByRole("progressbar", {
      name: "Team points by rank",
    });
    for (const bar of [top, lower]) {
      expect(bar.getAttribute("aria-valuenow")).toBe(score);
      expect(bar.getAttribute("aria-valuemax")).toBe("1500");
    }
    expect(lower.nextElementSibling).toBe(summary());
    expect(screen.queryByText(/^As of /)).toBeNull();
    return lower;
  };
  const guestBar = checkBars("750");
  const segments = guestBar.querySelectorAll("span");
  expect(segments).toHaveLength(1);
  expect(segments[0].title).toBe("Elite · 750 points");
  expect(segments[0].style.width).toBe("50%");
  expect(screen.queryByText(/2026–2027 Team Goal/i)).toBeNull();
  const heading = screen.getByRole("heading", { name: "Race to 1,500 points" });
  expect(heading.closest("a")?.getAttribute("href")).toBe("#team-progress");
  expect(heading.previousElementSibling?.textContent).toBe("50%");
  expect(heading.nextElementSibling?.textContent).toBe("750 points to go");
  expect(screen.queryByText(/Every swimmer’s best ranks count/)).toBeNull();
  const terms = within(summary()).getAllByRole("term");
  expect(terms.map((term) => term.textContent)).toEqual([
    "Total",
    "Bronze",
    "Silver",
    "Gold",
    "Platinum",
    "Diamond",
    "Elite",
  ]);
  expect(
    within(terms[0]).getByRole("img", { name: "VS" }).getAttribute("src"),
  ).toContain("Initials%20White.svg");
  const total = () =>
    within(within(summary()).getByText("Total").parentElement!);
  expect(total().getByText("750")).toBeTruthy();
  expect(total().getByText("Points")).toBeTruthy();
  expect(within(summary()).getByText("750 pts")).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: /Sign in for athlete/ })
      .getAttribute("href"),
  ).toBe("/login?team=1");
  const learnMore = () => screen.getByRole("button", { name: "Learn More" });
  expect(learnMore().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("region", { name: /Season Trends/ })).toBeNull();
  fireEvent.click(learnMore());
  expect(
    screen.getByRole("heading", { name: "Why we count points" }),
  ).toBeTruthy();
  expect(screen.getByText("3 more points")).toBeTruthy();
  const guestTrends = await screen.findByRole("region", {
    name: /Season Trends/,
  });
  expect(
    within(guestTrends).getByRole("button", { name: "750 points" }),
  ).toBeTruthy();
  fireEvent.mouseEnter(guestTrends.querySelector("[data-meet-gain]")!);
  expect(within(guestTrends).getByRole("tooltip").textContent).toBe(
    "Nov 27, 2026 · +750 points",
  );
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Athlete Highlights" }),
  ).toBeNull();
  const collapse = screen.getByRole("button", { name: "Show Less" });
  expect(collapse.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(collapse);
  expect(screen.queryByRole("region", { name: /Season Trends/ })).toBeNull();
  const user = {
    uid: "member",
    email: "member@example.test",
    emailVerified: false,
    staff: false,
    getIdToken: vi.fn(),
  };
  rerender(home(user));
  expect(fetchMock).not.toHaveBeenCalled();
  rerender(home({ ...user, emailVerified: true }));
  await screen.findByRole("heading", { name: "Athlete Highlights" });
  expect(screen.queryByRole("region", { name: /Season Trends/ })).toBeNull();
  fireEvent.click(learnMore());
  const trends = await screen.findByRole("region", { name: /Season Trends/ });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  const liveBar = checkBars("7");
  const [silver, gold] = liveBar.querySelectorAll("span");
  expect(silver.style.backgroundColor).not.toEqual(gold.style.backgroundColor);
  expect(parseFloat(silver.style.width)).toBeCloseTo(200 / 1500);
  expect(parseFloat(gold.style.width)).toBeCloseTo(500 / 1500);
  expect(within(summary()).queryByText("Whole Team")).toBeNull();
  expect(total().getByText("7")).toBeTruthy();
  const overview = checkMission();
  const highlights = screen.getByRole("heading", {
    name: "Athlete Highlights",
  });
  expect(
    overview.compareDocumentPosition(trends) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    trends.compareDocumentPosition(highlights) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  for (const [rank, points] of [
    ["Silver", "2 pts"],
    ["Gold", "5 pts"],
  ]) {
    const row = within(summary()).getByText(rank).parentElement!;
    expect(within(row).getByText("1")).toBeTruthy();
    expect(within(row).getByText(points)).toBeTruthy();
  }
  expect(
    screen.queryByRole("button", {
      name: /Season Progress|Competitive Profile|Career View/,
    }),
  ).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(within(trends).getByRole("button", { name: "7 points" })).toBeTruthy();
  fireEvent.mouseEnter(trends.querySelector("[data-meet-gain]")!);
  expect(within(trends).getByRole("tooltip").textContent).toContain("Meet");
  expect(
    within(trends).getByRole("img", { name: /Whole team rank points/ }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "Athlete Highlights" }),
  ).toBeTruthy();
  rerender(home(null));
  expect(screen.queryByRole("heading", { name: /Season Trends/ })).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Athlete Highlights" }),
  ).toBeNull();
  expect(within(summary()).getByText("750 pts")).toBeTruthy();
  expect(screen.getByText("50%")).toBeTruthy();
});

it("starts the ranks bar empty and keeps every rank proportional when the goal is exceeded", () => {
  const details = (
    counts: Record<string, number>,
    seasonStart = data.seasonStart,
  ) =>
    createElement(TeamGoalDetails, {
      progress: { counts, seasonStart, asOf: data.asOf },
    });
  const { rerender } = render(details({}));
  const bar = screen.getByRole("progressbar", { name: "Team points by rank" });
  expect(bar.getAttribute("aria-valuenow")).toBe("0");
  expect(bar.querySelectorAll("span")).toHaveLength(0);
  rerender(details({ B: 100, AAAA: 30 }));
  expect(bar.getAttribute("aria-valuenow")).toBe("1500");
  expect(bar.getAttribute("aria-valuetext")).toBe("1,600 of 1,500 points");
  const segments = Array.from(bar.querySelectorAll("span"));
  expect(segments.map((segment) => segment.style.width)).toEqual([
    "6.25%",
    "93.75%",
  ]);
  rerender(details({ B: 1 }, "2027-09-01"));
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByText("1 pt")).toBeTruthy();
});

it("caps the bar without losing points past the target and keeps the goal specific to 2026–27", () => {
  const progress = {
    asOf: data.asOf,
    seasonStart: data.seasonStart,
    counts: { AAAA: 30, AA: 1 },
  };
  const { rerender } = render(createElement(Hero, { progress }));
  const bar = screen.getByRole("progressbar");
  expect(bar.getAttribute("aria-valuenow")).toBe("1500");
  expect(bar.getAttribute("aria-valuetext")).toBe("1,510 of 1,500 points");
  expect(screen.getByText("10 points past our goal!")).toBeTruthy();
  rerender(
    createElement(Hero, { progress: { ...progress, counts: { AAAA: 30 } } }),
  );
  expect(screen.getByText("Goal reached!")).toBeTruthy();
  rerender(
    createElement(Hero, {
      progress: {
        seasonStart: "2027-09-01",
        asOf: "2027-10-01",
        counts: { A: 3 },
      },
    }),
  );
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByText(/2027–2028 Team Progress/)).toBeTruthy();
});
