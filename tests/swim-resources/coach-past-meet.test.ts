// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PastMeetBreakdown from "@/components/coach/PastMeetBreakdown";
import type { TeamData } from "@/components/collection/team-data";
import type { Race } from "@/components/collection/times-data";
import type { StandardSet } from "@/features/swim-resources/types/schema";

const standards = vi.hoisted(() => ({ sets: [] as StandardSet[], loading: false, error: "", retry: vi.fn() }));
vi.mock("@/components/collection/use-standards", () => ({ useStandards: () => standards }));
const meets = ["latest", "older", "oldest"].map((id) => ({ id, name: id, start: "2026-11-01", date: "2026-11-01" }));
const race: Race = {
  id: "race", time: 65000, athleteId: "athlete", athleteName: "Taylor Swimmer", date: "2026-11-01",
  event: "100_FR", course: "SCY", status: "OK", round: "F", team: "velocity-swimming", gender: "F",
  ageAtSwim: 14, official: true, relay: false, meetId: "latest", meet: "latest",
};
const data: TeamData = {
  asOf: "2026-11-27", seasonStart: "2026-09-01", seasonSwims: [],
  roster: [{ id: "member", name: "Taylor Swimmer", group: "Juniors", athleteId: "athlete" }],
  bests: [], meets, meet: meets[0], before: [], swims: [race],
};
const fetchMock = vi.fn();
const onExpandedChange = vi.fn();
const props = {
  initial: data, meetId: "latest", expanded: null as string | null, onExpandedChange,
  view: "athletes" as const, onViewChange: vi.fn(), search: "", onSearchChange: vi.fn(),
  athleteSort: "name" as const, onAthleteSortChange: vi.fn(), expandedEvent: null as string | null, onExpandedEventChange: vi.fn(),
};
function respond(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  standards.error = "";
  standards.loading = false;
  standards.sets = [{
    id: "standard", name: "Motivational", governingBody: "USA_Swimming", category: "motivational",
    standardType: "age-group", seasonYears: "2025–2028", effectiveDate: "2025-01-01", expirationDate: "2028-12-31",
    cuts: { SCY: { F: { "13-14": { "100_FR_SCY": { cutsByTier: [{ tierName: "A", timeMs: 70000, timeDisplay: "1:10.00" }] } } } } },
  }];
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("keeps rank gains, highlighted swims and URL-controlled athlete expansion", () => {
  const { rerender } = render(createElement(PastMeetBreakdown, props));
  expect(screen.getByRole("heading", { name: "Ranks added" })).toBeTruthy();
  expect(screen.getByText(/1 swimmer earned a first rank/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Taylor Swimmer" })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Meet" })).toBeNull();
  const summary = screen.getByText("Taylor Swimmer", { selector: "strong" }).closest("summary")!;
  const detail = summary.closest("details")!;
  expect(detail.open).toBe(false);
  fireEvent.click(summary);
  expect(onExpandedChange).toHaveBeenLastCalledWith("athlete");
  rerender(createElement(PastMeetBreakdown, { ...props, expanded: "athlete" }));
  expect(detail.open).toBe(true);
  expect(screen.getByRole("link", { name: "View Times" }).getAttribute("href")).toContain("myAthlete=athlete");
  fireEvent.click(summary);
  expect(onExpandedChange).toHaveBeenLastCalledWith(null);
  rerender(createElement(PastMeetBreakdown, props));
  expect(detail.open).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("loads selected history and reuses visited meet snapshots", async () => {
  const { rerender } = render(createElement(PastMeetBreakdown, props));
  const pending = deferred();
  fetchMock.mockReturnValueOnce(pending.promise);
  rerender(createElement(PastMeetBreakdown, { ...props, meetId: "older" }));
  expect(screen.getByText("Loading meet breakdown…")).toBeTruthy();
  expect(fetchMock.mock.calls[0][0]).toContain("scope=meet&meet=older");
  await act(async () => pending.resolve(respond({ meet: meets[1], before: [], swims: [] })));
  expect(screen.getByRole("heading", { name: "older" })).toBeTruthy();
  rerender(createElement(PastMeetBreakdown, props));
  rerender(createElement(PastMeetBreakdown, { ...props, meetId: "older" }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Loading meet breakdown…")).toBeNull();
});

it("ignores late responses when browser selection changes quickly", async () => {
  const { rerender } = render(createElement(PastMeetBreakdown, props));
  const pending = deferred();
  fetchMock.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(respond({ meet: meets[2], before: [], swims: [] }));
  rerender(createElement(PastMeetBreakdown, { ...props, meetId: "older" }));
  rerender(createElement(PastMeetBreakdown, { ...props, meetId: "oldest" }));
  await waitFor(() => expect(screen.queryByText("Loading meet breakdown…")).toBeNull());
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => pending.resolve(respond({ meet: null, before: [], swims: [] })));
  expect(screen.getByRole("heading", { name: "oldest" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Ranks added" })).toBeTruthy();
});

it("retries failed meet loads and invalidates cached history after refreshed team data", async () => {
  fetchMock.mockResolvedValueOnce(respond({ error: "Meet unavailable" }, 503));
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, meetId: "older" }));
  await screen.findByRole("button", { name: "Retry meet" });
  fetchMock.mockResolvedValueOnce(respond({ meet: meets[1], before: [], swims: [] }));
  fireEvent.click(screen.getByRole("button", { name: "Retry meet" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByRole("heading", { name: "Ranks added" })).toBeTruthy();
  fetchMock.mockResolvedValueOnce(respond({ meet: meets[1], before: [], swims: [race] }));
  rerender(createElement(PastMeetBreakdown, { ...props, initial: { ...data }, meetId: "older" }));
  await waitFor(() => expect(screen.getByText(/1 swimmer earned a first rank/)).toBeTruthy());
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("does not turn missing standards into zero rank gains", () => {
  standards.sets = [];
  standards.error = "Standards unavailable";
  render(createElement(PastMeetBreakdown, { ...props, expanded: "athlete" }));
  expect(screen.getByRole("alert").textContent).toContain("Standards unavailable");
  expect(screen.queryByRole("heading", { name: "Ranks added" })).toBeNull();
  expect(screen.getByRole("table", { name: "Taylor Swimmer races" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Pre-meet best" })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Rank" })).toBeNull();
  expect(screen.getByText("No prior time")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry meet" }));
  expect(standards.retry).toHaveBeenCalledTimes(1);
});


function performanceFixture(): TeamData {
  const before = (id: string, time: number, event: string, athleteId = "athlete") => ({ ...race, id, time, event, athleteId, date: "2026-10-10", meetId: "previous", meet: "Previous meet" });
  return {
    ...data,
    roster: [...data.roster, { id: "other-member", athleteId: "other", name: "Avery Younger", group: "Age Groupers" }],
    before: [before("old-free", 70000, "100_FR"), before("old-fly", 30000, "50_FL"), before("old-back", 80000, "100_BK"), before("other-before", 80000, "100_FR", "other")],
    swims: [
      { ...race, id: "prelim", time: 65000, round: "P" },
      { ...race, id: "final", time: 67000, round: "F" },
      { ...race, id: "add", time: 32000, event: "50_FL" },
      { ...race, id: "first", time: 145000, event: "200_IM" },
      { ...race, id: "dq", time: 70000, event: "100_BK", status: "DQ" },
      { ...race, id: "other-free", time: 76000, athleteId: "other", athleteName: "Avery Younger", ageAtSwim: 11, gender: "M" },
    ],
  };
}

it("shows positive-only drop totals and compact comparisons against the pre-meet best for every round", () => {
  const { container } = render(createElement(PastMeetBreakdown, { ...props, initial: performanceFixture(), expanded: "athlete" }));
  const item = container.querySelector('[data-athlete-id="athlete"]')!;
  const summary = item.querySelector("summary")!;
  expect(summary.textContent).toContain("5Swims");
  expect(summary.textContent).toContain("2Dropped");
  expect(summary.textContent).toContain("8.00sTime dropped");
  const table = screen.getByRole("table", { name: "Taylor Swimmer races" });
  expect(Array.from(table.querySelectorAll("tbody tr")).map((row) => row.getAttribute("data-race-id")).slice(0, 3)).toEqual(["prelim", "final", "add"]);
  const preliminary = table.querySelector('[data-race-id="prelim"]')!;
  const final = table.querySelector('[data-race-id="final"]')!;
  expect(preliminary.textContent).toContain("Preliminary");
  expect(preliminary.textContent).toContain("−5.00s");
  expect(final.textContent).toContain("Final");
  expect(final.textContent).toContain("1:10.00");
  expect(final.textContent).toContain("−3.00s");
  expect(table.querySelector('[data-race-id="add"]')!.textContent).toContain("+2.00s");
  expect(table.querySelector('[data-race-id="first"]')!.textContent).toContain("No prior time");
  expect(table.querySelector('[data-race-id="dq"]')!.textContent).toContain("DQ");
  expect(table.querySelector('[data-race-id="dq"]')!.getAttribute("data-delta-ms")).toBeNull();
  expect(within(table).getByRole("columnheader", { name: "Pre-meet best" })).toBeTruthy();
  expect(within(table).queryByText(/seed/i)).toBeNull();
});

it("uses the parent-controlled search and sorting choices without refetching", () => {
  const initial = performanceFixture();
  const { container, rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const ids = () => Array.from(container.querySelectorAll("[data-athlete-id]")).map((row) => row.getAttribute("data-athlete-id"));
  expect(ids()).toEqual(["other", "athlete"]);
  fireEvent.change(screen.getByRole("combobox", { name: "Sort athletes" }), { target: { value: "time" } });
  expect(props.onAthleteSortChange).toHaveBeenCalledWith("time");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, athleteSort: "time" }));
  expect(ids()).toEqual(["athlete", "other"]);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search meet athletes or events" }), { target: { value: "Avery" } });
  expect(props.onSearchChange).toHaveBeenCalledWith("Avery");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Avery" }));
  expect(ids()).toEqual(["other"]);
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Butterfly" }));
  expect(ids()).toEqual(["athlete"]);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("groups mixed ages and genders by event/course, ranks average best-swim change, and keeps all rounds", () => {
  const initial = performanceFixture();
  const { container, rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  fireEvent.click(screen.getByRole("button", { name: "Events" }));
  expect(props.onViewChange).toHaveBeenCalledWith("events");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, view: "events" }));
  const items = Array.from(container.querySelectorAll("[data-event-id]"));
  expect(items.slice(0, 2).map((item) => item.getAttribute("data-event-id"))).toEqual(["100_FR_SCY", "50_FL_SCY"]);
  const free = container.querySelector('[data-event-id="100_FR_SCY"]')!;
  expect(free.textContent).toContain("−6.07%");
  expect(free.textContent).toContain("2 of 2 swimmers compared");
  fireEvent.click(free.querySelector("summary")!);
  expect(props.onExpandedEventChange).toHaveBeenCalledWith("100_FR_SCY");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, view: "events", expandedEvent: "100_FR_SCY" }));
  const table = screen.getByRole("table", { name: "100 Freestyle SCY results" });
  expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
  expect(within(table).getAllByRole("link", { name: "Taylor Swimmer" })).toHaveLength(2);
  expect(within(table).getByRole("link", { name: "Avery Younger" })).toBeTruthy();
  expect(within(table).getAllByText("Age 14 · Female")).toHaveLength(2);
  expect(within(table).getByText("Age 11 · Male")).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Sort athletes" })).toBeNull();
  rerender(createElement(PastMeetBreakdown, { ...props, initial, view: "events", search: "Avery" }));
  expect(container.querySelectorAll("[data-event-id]")).toHaveLength(1);
  expect(container.querySelector("[data-event-id]")!.getAttribute("data-event-id")).toBe("100_FR_SCY");
});

it("shows unavailable drop totals when there is no valid comparison", () => {
  const { container } = render(createElement(PastMeetBreakdown, props));
  const summary = container.querySelector('[data-athlete-id="athlete"] > summary')!;
  expect(summary.textContent).toContain("—Time dropped");
  expect(summary.textContent).toContain("—Dropped");
  expect(summary.textContent).not.toContain("0.00s");
});


it("does not display invalid recorded times as zero or award them rank icons", () => {
  const initial = { ...data, swims: [{ ...race, id: "zero", time: 0 }, { ...race, id: "invalid", time: Number.NaN }] };
  render(createElement(PastMeetBreakdown, { ...props, initial, expanded: "athlete" }));
  const table = screen.getByRole("table", { name: "Taylor Swimmer races" });
  expect(within(table).getAllByLabelText("No recorded time")).toHaveLength(2);
  expect(within(table).queryAllByRole("img")).toHaveLength(0);
  expect(table.textContent).not.toContain("0.00");
  expect(table.textContent).not.toContain("NaN");
});
