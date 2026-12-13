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
  standards.sets = [];
  standards.error = "";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(respond(data));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("opens the whole team and ranks athletes across groups for each view", async () => {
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
  const summary = screen.getByText("Whole Team").closest("summary")!;
  const team = summary.closest("details")!;
  const names = () =>
    within(team)
      .getAllByRole("link")
      .map((link) => link.textContent);
  expect(team.open).toBe(false);
  expect(within(summary).getByText("3 athletes")).toBeTruthy();
  expect(within(summary).getByLabelText("Bronze: 2")).toBeTruthy();
  fireEvent.click(summary);
  expect(team.open).toBe(true);
  expect(names()).toEqual(["Alex", "Bailey"]);
  expect(within(team).getAllByLabelText("Place 1")).toHaveLength(2);
  expect(within(team).getByLabelText("Place 3")).toBeTruthy();
  expect(within(team).getByText("Not linked to Times")).toBeTruthy();
  expect(within(team).getByText("Juniors")).toBeTruthy();
  expect(
    within(team).getByRole("link", { name: "Alex" }).getAttribute("href"),
  ).toBe("/tools/my-times?myAthlete=one");

  fireEvent.click(screen.getByRole("button", { name: "Career View" }));
  expect(within(summary).getByLabelText("Bronze: 1")).toBeTruthy();
  expect(within(summary).getByLabelText("Silver: 1")).toBeTruthy();
  expect(names()).toEqual(["Bailey", "Alex"]);
  fireEvent.click(screen.getByRole("button", { name: "Competitive Profile" }));
  expect(within(summary).getByLabelText("Gold: 1")).toBeTruthy();
  expect(within(summary).getByLabelText("Silver: 1")).toBeTruthy();
  expect(names()).toEqual(["Alex", "Bailey"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.click(summary);
  expect(team.open).toBe(false);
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

it("replays and filters season standings without fetching more swims", async () => {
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
  vi.useFakeTimers();
  try {
    click("Replay season");
    expect(readout()).toBe("Sep 1, 2026, 0 points, 0 ranked events");
    act(() => vi.advanceTimersToNextTimer());
    click("Pause season");
    act(() => vi.advanceTimersByTime(5000));
    expect(readout()).toBe("Sep 17, 2026, 1 point, 1 ranked event");
    click("Next date");
    expect(readout()).toBe("Nov 1, 2026, 7 points, 2 ranked events");
    click("Play season");
    act(() => vi.advanceTimersToNextTimer());
    expect(trends.getByRole("button", { name: "Replay season" })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
  fireEvent.change(slider, { target: { value: "1" } });
  expect(trends.getByRole("figure", { name: /Sep 17, 2026/ })).toBeTruthy();
  const athlete = trends.getByLabelText("Athlete");
  fireEvent.change(athlete, { target: { value: "two" } });
  expect(
    trends.getByRole("img", { name: /Bailey ranked events/ }),
  ).toBeTruthy();
  expect(trends.getByRole("button", { name: "5 points" })).toBeTruthy();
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
  standards.error = "Standards unavailable";
  render(createElement(TeamPage));
  await screen.findByText("Standards unavailable");
  expect(screen.queryByRole("heading", { name: "Rank Counts" })).toBeNull();
});
