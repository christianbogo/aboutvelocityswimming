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
  search: "", onSearchChange: vi.fn(),
  expandedEvent: null as string | null, onExpandedEventChange: vi.fn(),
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

it("keeps rank gains and switches from an event to a URL-controlled athlete report from search", () => {
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, expandedEvent: "100_FR_SCY" }));
  expect(screen.getByRole("heading", { name: "Ranks added" })).toBeTruthy();
  expect(screen.getByText(/1 swimmer earned a first rank/)).toBeTruthy();
  const highlights = screen.getByRole("region", { name: "Athlete highlights" });
  expect(within(highlights).getByRole("link", { name: "Taylor S." })).toBeTruthy();
  expect(within(highlights).getByRole("img", { name: /No prior time/ })).toBeTruthy();
  expect(within(highlights).getByRole("img", { name: /Gold rank/ })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Meet" })).toBeNull();
  const report = screen.getByRole("region", { name: "Meet reports" });
  expect(within(report).queryByRole("button", { name: /View report for/ })).toBeNull();
  expect(screen.queryByRole("table", { name: "Taylor Swimmer races" })).toBeNull();
  expect(within(report).getByRole("table", { name: "100 Freestyle SCY results" })).toBeTruthy();
  fireEvent.change(within(report).getByRole("searchbox", { name: "Search meet athletes" }), { target: { value: "Taylor" } });
  expect(props.onSearchChange).toHaveBeenLastCalledWith("Taylor");
  rerender(createElement(PastMeetBreakdown, { ...props, search: "Taylor", expandedEvent: "100_FR_SCY" }));
  fireEvent.click(within(report).getByRole("button", { name: "View report for Taylor Swimmer" }));
  expect(onExpandedChange).toHaveBeenLastCalledWith("athlete", "Taylor Swimmer");
  rerender(createElement(PastMeetBreakdown, { ...props, search: "Taylor Swimmer", expanded: "athlete" }));
  expect((within(report).getByRole("searchbox", { name: "Search meet athletes" }) as HTMLInputElement).value).toBe("Taylor Swimmer");
  expect(within(report).queryByRole("button", { name: /View report for/ })).toBeNull();
  expect(within(report).getByRole("heading", { name: "Taylor Swimmer" })).toBeTruthy();
  expect(screen.getByRole("table", { name: "Taylor Swimmer races" })).toBeTruthy();
  expect(within(report).queryByRole("table", { name: "100 Freestyle SCY results" })).toBeNull();
  expect((within(report).getByRole("combobox", { name: "Select event" }) as HTMLSelectElement).value).toBe("");
  expect(screen.getByRole("link", { name: "View Times" }).getAttribute("href")).toContain("myAthlete=athlete");
  fireEvent.click(within(report).getByRole("button", { name: "Close athlete report" }));
  expect(onExpandedChange).toHaveBeenLastCalledWith(null);
  rerender(createElement(PastMeetBreakdown, props));
  expect(screen.queryByRole("table", { name: "Taylor Swimmer races" })).toBeNull();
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
  const table = screen.getByRole("table", { name: "Taylor Swimmer races" });
  expect(within(table).getByRole("columnheader", { name: "Pre-meet best" })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Rank" })).toBeNull();
  expect(within(table).getByText("No prior time")).toBeTruthy();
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
  render(createElement(PastMeetBreakdown, { ...props, initial: performanceFixture(), expanded: "athlete" }));
  const report = screen.getByRole("region", { name: "Meet reports" });
  expect(within(report).getByRole("heading", { name: "Taylor Swimmer" })).toBeTruthy();
  for (const [label, value] of [["Swims", "5"], ["Best times", "2"], ["Time dropped", "8.00s"]]) {
    expect(within(report).getByText(label, { exact: true }).parentElement!.textContent).toContain(value);
  }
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

it("searches athlete names without a roster list and keeps the selected report independent", () => {
  const initial = performanceFixture();
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const report = screen.getByRole("region", { name: "Meet reports" });
  const suggestions = () => within(report).queryAllByRole("button", { name: /View report for/ });
  expect(suggestions()).toHaveLength(0);
  expect(screen.queryByRole("combobox", { name: "Sort athletes" })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search meet athletes" }), { target: { value: "Avery" } });
  expect(props.onSearchChange).toHaveBeenCalledWith("Avery");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Avery" }));
  expect(suggestions()).toHaveLength(1);
  expect(suggestions()[0].getAttribute("data-athlete-id")).toBe("other");
  fireEvent.click(suggestions()[0]);
  expect(onExpandedChange).toHaveBeenLastCalledWith("other", "Avery Younger");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Avery Younger", expanded: "other" }));
  expect(screen.getByRole("table", { name: "Avery Younger races" })).toBeTruthy();
  expect(document.activeElement).toBe(within(report).getByRole("heading", { name: "Avery Younger" }));
  const searchInput = screen.getByRole("searchbox", { name: "Search meet athletes" });
  act(() => searchInput.focus());
  fireEvent.change(searchInput, { target: { value: "Aver" } });
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Aver", expanded: "other" }));
  fireEvent.keyDown(searchInput, { key: "Enter" });
  expect(onExpandedChange).toHaveBeenLastCalledWith("other", "Avery Younger");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Avery Younger", expanded: "other" }));
  expect(document.activeElement).toBe(within(report).getByRole("heading", { name: "Avery Younger" }));
  const eventSelect = screen.getByRole("combobox", { name: "Select event" });
  act(() => eventSelect.focus());
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Aver", expanded: "athlete" }));
  expect(document.activeElement).toBe(eventSelect);
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Aver", expanded: "other" }));
  expect(document.activeElement).toBe(eventSelect);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search meet athletes" }), { target: { value: "Taylor" } });
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Taylor", expanded: "other" }));
  expect(suggestions()).toHaveLength(1);
  expect(suggestions()[0].getAttribute("data-athlete-id")).toBe("athlete");
  expect(screen.getByRole("table", { name: "Avery Younger races" })).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search meet athletes" }), { target: { value: "" } });
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "", expanded: "other" }));
  expect(suggestions()).toHaveLength(0);
  expect(screen.getByRole("table", { name: "Avery Younger races" })).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search meet athletes" }), { target: { value: "Butterfly" } });
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Butterfly", expanded: "other" }));
  expect(suggestions()).toHaveLength(0);
  expect(screen.getByRole("table", { name: "Avery Younger races" })).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("uses empty athlete and event selectors to switch one shared report and clear it", () => {
  const initial = performanceFixture();
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const reports = screen.getByRole("region", { name: "Meet reports" });
  const athleteSelect = within(reports).getByRole("combobox", { name: "Select athlete" }) as HTMLSelectElement;
  const eventSelect = within(reports).getByRole("combobox", { name: "Select event" }) as HTMLSelectElement;
  const searchInput = within(reports).getByRole("searchbox", { name: "Search meet athletes" }) as HTMLInputElement;
  expect(athleteSelect.value).toBe("");
  expect(eventSelect.value).toBe("");
  expect(searchInput.placeholder).toBe("Find an athlete");
  expect(within(athleteSelect).getByRole("option", { name: "Select an athlete" })).toBeTruthy();
  expect(within(eventSelect).getByRole("option", { name: "Select an event" })).toBeTruthy();
  expect(within(eventSelect).getByRole("option", { name: "1FR" })).toBeTruthy();
  expect(within(reports).queryByRole("table")).toBeNull();
  expect(within(athleteSelect).getAllByRole("option").map(option => option.textContent)).toEqual(["Select an athlete", "Avery Younger", "Taylor Swimmer"]);
  act(() => athleteSelect.focus());
  fireEvent.change(athleteSelect, { target: { value: "athlete" } });
  expect(onExpandedChange).toHaveBeenLastCalledWith("athlete", "Taylor Swimmer");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expanded: "athlete", search: "Taylor Swimmer" }));
  expect(document.activeElement).toBe(athleteSelect);
  expect(searchInput.value).toBe("Taylor Swimmer");
  expect(athleteSelect.value).toBe("athlete");
  expect(eventSelect.value).toBe("");
  expect(within(reports).getByRole("table", { name: "Taylor Swimmer races" })).toBeTruthy();
  expect(within(reports).getAllByRole("table")).toHaveLength(1);
  fireEvent.change(eventSelect, { target: { value: "100_FR_SCY" } });
  expect(props.onExpandedEventChange).toHaveBeenLastCalledWith("100_FR_SCY");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expandedEvent: "100_FR_SCY", search: "Taylor Swimmer" }));
  expect(athleteSelect.value).toBe("");
  expect(eventSelect.value).toBe("100_FR_SCY");
  expect(within(reports).queryByRole("table", { name: "Taylor Swimmer races" })).toBeNull();
  expect(within(reports).getByRole("table", { name: "100 Freestyle SCY results" })).toBeTruthy();
  expect(within(reports).getAllByRole("table")).toHaveLength(1);
  fireEvent.change(athleteSelect, { target: { value: "other" } });
  expect(onExpandedChange).toHaveBeenLastCalledWith("other", "Avery Younger");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expanded: "other", search: "Avery Younger" }));
  expect(eventSelect.value).toBe("");
  expect(searchInput.value).toBe("Avery Younger");
  expect(within(reports).getAllByRole("table")).toHaveLength(1);
  fireEvent.change(athleteSelect, { target: { value: "" } });
  expect(onExpandedChange).toHaveBeenLastCalledWith(null);
  rerender(createElement(PastMeetBreakdown, { ...props, initial, search: "Avery Younger" }));
  expect(within(reports).queryByRole("table")).toBeNull();
  fireEvent.change(eventSelect, { target: { value: "50_FL_SCY" } });
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expandedEvent: "50_FL_SCY" }));
  expect(within(reports).getByRole("table", { name: "50 Butterfly SCY results" })).toBeTruthy();
  fireEvent.change(eventSelect, { target: { value: "" } });
  expect(props.onExpandedEventChange).toHaveBeenLastCalledWith(null);
  rerender(createElement(PastMeetBreakdown, { ...props, initial }));
  expect(within(reports).queryByRole("table")).toBeNull();
});

it("sorts event results by time and shows an athlete first for old links containing both selections", () => {
  const initial = performanceFixture();
  // Avery's largest drop must not outrank Taylor's faster result in this table.
  initial.swims = initial.swims.map(swim => swim.id === "other-free" ? { ...swim, time: 66000 } : swim);
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial, expandedEvent: "100_FR_SCY" }));
  const reports = screen.getByRole("region", { name: "Meet reports" });
  const table = within(reports).getByRole("table", { name: "100 Freestyle SCY results" });
  expect(Array.from(table.querySelectorAll("tbody tr")).map(row => row.getAttribute("data-race-id"))).toEqual(["prelim", "other-free", "final"]);
  expect(within(table).getAllByRole("link", { name: "Taylor S." })).toHaveLength(2);
  expect(within(table).getByRole("link", { name: "Avery Y." })).toBeTruthy();
  expect(within(table).getAllByText("14F")).toHaveLength(2);
  expect(within(table).getByText("11M")).toBeTruthy();
  const headers = within(table).getAllByRole("columnheader").map(header => header.textContent);
  expect(headers.filter(header => header !== "Round")).toEqual(["Athlete", "Pre-meet best", "Difference", "Result"]);
  const preliminary = table.querySelector('[data-race-id="prelim"]')!;
  const cells = within(preliminary as HTMLElement).getAllByRole("cell");
  const resultCell = cells.at(-1)!;
  expect(resultCell.textContent).toContain("1:05.00");
  expect(within(resultCell).getByRole("img", { name: /Gold/ })).toBeTruthy();
  const beforeCell = cells.find(cell => cell.textContent?.includes("1:10.00"))!;
  expect(within(beforeCell).getByRole("img", { name: /Gold/ })).toBeTruthy();
  expect(within(reports).queryByText(/swimmers compared/)).toBeNull();
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expanded: "athlete", expandedEvent: "100_FR_SCY" }));
  expect(within(reports).getByRole("table", { name: "Taylor Swimmer races" })).toBeTruthy();
  expect(within(reports).queryByRole("table", { name: "100 Freestyle SCY results" })).toBeNull();
  expect(within(reports).getAllByRole("table")).toHaveLength(1);
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expandedEvent: "missing-event" }));
  expect(within(reports).queryByRole("table")).toBeNull();
});

it("keeps zero drops explicit in a report without prior comparisons", () => {
  render(createElement(PastMeetBreakdown, { ...props, expanded: "athlete" }));
  const report = screen.getByRole("region", { name: "Meet reports" });
  expect(within(report).getByText("Best times", { exact: true }).parentElement!.textContent).toContain("0");
  expect(within(report).getByText("Time dropped", { exact: true }).parentElement!.textContent).toContain("0.00s");
  expect(within(report).getByText("No prior time")).toBeTruthy();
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

it("puts the meet overview first and the rank breakdown after both result panes", () => {
  render(createElement(PastMeetBreakdown, { ...props, initial: performanceFixture() }));
  const overview = screen.getByRole("region", { name: "Meet overview" });
  const labels = ["Athletes", "Swims", "Swims per athlete", "Best times", "Bests per athlete"];
  expect(Array.from(overview.querySelectorAll("dt")).map(term => term.textContent)).toEqual(labels);
  expect(overview.querySelector("p")).toBeNull();
  for (const label of labels) {
    expect(within(overview).getByText(label, { exact: true })).toBeTruthy();
  }
  const metric = (label: string) => within(overview).getByText(label, { exact: true }).parentElement!.textContent;
  expect(metric("Athletes")).toContain("2");
  expect(metric("Swims")).toContain("6");
  expect(metric("Best times")).toContain("3");
  expect(metric("Swims per athlete")).toContain("3.0");
  expect(metric("Bests per athlete")).toContain("1.5");
  const featured = screen.getByRole("region", { name: "Most improved athletes" });
  const ranks = screen.getByRole("region", { name: "Rank breakdown" });
  expect(overview.compareDocumentPosition(featured) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole("region", { name: "Meet reports" }).compareDocumentPosition(ranks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

function featuredFixture(): TeamData {
  const swimmers = Array.from({ length: 19 }, (_, i) => ({ id: `featured-${i}`, name: `Athlete${i} Swimmer` }));
  return {
    ...data,
    roster: swimmers.map(({ id, name }) => ({ id, athleteId: id, name, group: "Juniors" })),
    before: swimmers.map(({ id, name }) => ({ ...race, id: `${id}-old`, athleteId: id, athleteName: name, time: 75000, date: "2026-10-01", meetId: "previous" })),
    swims: swimmers.map(({ id, name }, index) => ({ ...race, id: `${id}-new`, athleteId: id, athleteName: name, time: 69000 - index * 1000 })),
  };
}

function useAllRankCuts() {
  standards.sets[0].cuts = { SCY: { F: { "13-14": { "100_FR_SCY": { cutsByTier: [
    { tierName: "B", timeMs: 80000, timeDisplay: "1:20.00" },
    { tierName: "BB", timeMs: 75000, timeDisplay: "1:15.00" },
    { tierName: "A", timeMs: 70000, timeDisplay: "1:10.00" },
  ] } } } } };
}

it("keeps each featured list at five entries and explains rank icons", () => {
  useAllRankCuts();
  render(createElement(PastMeetBreakdown, { ...props, initial: featuredFixture() }));
  const improved = screen.getByRole("region", { name: "Most improved athletes" });
  const drops = screen.getByRole("region", { name: "Biggest time drops" });
  const highlights = screen.getByRole("region", { name: "Athlete highlights" });
  for (const section of [improved, drops, highlights]) {
    expect(within(section).getAllByRole("listitem")).toHaveLength(5);
    expect(section.querySelector("h3")?.nextElementSibling?.tagName).not.toBe("P");
  }
  expect(within(improved).getAllByRole("listitem")[0].textContent).toContain("Athlete18 Swimmer");
  const biggestDrop = within(drops).getAllByRole("listitem")[0];
  expect(biggestDrop.textContent).toContain("Athlete18 S.");
  expect(biggestDrop.textContent).toContain("1FR");
  expect(biggestDrop.textContent).toContain("SCY");
  expect(biggestDrop.textContent).toContain("1:15.00 → 51.00");
  expect(biggestDrop.textContent).not.toMatch(/Final|Preliminary/);
  const highlight = within(highlights).getAllByRole("listitem")[0];
  expect(highlight.textContent).toContain("Athlete0 S.");
  expect(highlight.textContent).toContain("1FR");
  expect(highlight.textContent).toContain("1:15.00 → 1:09.00");
  const iconTitles = Array.from(highlight.querySelectorAll("[title]")).map(node => node.getAttribute("title"));
  expect(iconTitles.some(title => /Silver/.test(title!) && /BB/.test(title!) && /100 Freestyle/.test(title!) && /SCY/.test(title!))).toBe(true);
  expect(iconTitles.some(title => /Gold/.test(title!) && /USA Swimming.*A/.test(title!) && /100 Freestyle/.test(title!) && /SCY/.test(title!))).toBe(true);
  expect(within(highlight).getAllByRole("img")).toHaveLength(2);
  for (const section of [improved, drops, highlights]) {
    expect(within(section).queryByRole("button", { name: /Show all|Show next/ })).toBeNull();
    expect(within(section).getAllByRole("heading")).toHaveLength(1);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("defaults to Unranked when no swims achieved a rank", () => {
  const initial = { ...data, swims: [{ ...race, time: 90000 }] };
  render(createElement(PastMeetBreakdown, { ...props, initial }));
  const filters = screen.getByRole("group", { name: "Filter swims by rank" });
  expect(within(filters).getByRole("button", { pressed: true }).textContent).toContain("Unranked");
  expect(screen.getByRole("table", { name: "Rank results" }).textContent).toContain("1:30.00");
});

it("updates the default when cached standards refresh but keeps an explicit selection", () => {
  const initial = { ...data, swims: [{ ...race, time: 72000 }, { ...race, id: "slower", time: 90000 }] };
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const filters = within(screen.getByRole("group", { name: "Filter swims by rank" }));
  const selected = () => filters.getByRole("button", { pressed: true }).textContent;
  expect(selected()).toContain("Unranked");
  useAllRankCuts();
  standards.sets = [...standards.sets];
  rerender(createElement(PastMeetBreakdown, { ...props, initial }));
  expect(selected()).toContain("Silver");
  fireEvent.click(filters.getByRole("button", { name: /Unranked/ }));
  standards.sets = [...standards.sets];
  rerender(createElement(PastMeetBreakdown, { ...props, initial }));
  expect(selected()).toContain("Unranked");
});

it("defaults to the highest achieved rank and resets the ten-result limit on rank changes", () => {
  useAllRankCuts();
  const initial: TeamData = {
    ...data,
    swims: [
      { ...race, id: "gold", time: 65000 },
      { ...race, id: "silver", time: 72000 },
      { ...race, id: "bronze", time: 78000 },
      ...Array.from({ length: 10 }, (_, index) => ({ ...race, id: `below-${index}`, time: 90000 + index * 100 })),
      { ...race, id: "flagged", time: 60000, moderationStatus: "flagged" },
      { ...race, id: "dq", time: 60000, status: "DQ" },
    ],
  };
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const rankBreakdown = screen.getByRole("region", { name: "Rank breakdown" });
  const firstCompletion = rankBreakdown.querySelector("[data-first-completions]")!;
  expect(firstCompletion.getAttribute("data-first-completions")).toBe("1");
  expect(firstCompletion.textContent).toContain("First completion");
  const filters = screen.getByRole("group", { name: "Filter swims by rank" });
  expect(firstCompletion.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const rows = () => Array.from(screen.getByRole("table", { name: "Rank results" }).querySelectorAll("tbody tr")).map(row => row.getAttribute("data-race-id"));
  const unranked = within(filters).getByRole("button", { name: /Unranked/ });
  const gold = within(filters).getByRole("button", { name: /Gold/ });
  expect(within(filters).getAllByRole("button")[0]).toBe(unranked);
  expect(within(filters).getByRole("button", { pressed: true })).toBe(gold);
  expect(rows()).toEqual(["gold"]);
  expect(unranked.textContent).toContain("12");
  expect(within(filters).queryByRole("button", { name: /All ranks/ })).toBeNull();
  fireEvent.click(unranked);
  expect(unranked.getAttribute("aria-pressed")).toBe("true");
  expect(rows()).toHaveLength(10);
  fireEvent.click(within(rankBreakdown).getByRole("button", { name: "Show all" }));
  expect(rows()).toHaveLength(12);
  expect(rows()).toContain("flagged");
  expect(rows()).toContain("dq");
  expect(within(screen.getByRole("table", { name: "Rank results" })).queryAllByRole("img")).toHaveLength(0);
  expect(gold.textContent).toContain("1");
  fireEvent.click(gold);
  expect(gold.getAttribute("aria-pressed")).toBe("true");
  expect(rows()).toEqual(["gold"]);
  expect(within(rankBreakdown).queryByRole("button", { name: "Show all" })).toBeNull();
  fireEvent.click(within(filters).getByRole("button", { name: /Silver/ }));
  expect(rows()).toEqual(["silver"]);
  expect((within(filters).getByRole("button", { name: /Elite/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(unranked);
  expect(rows()).toHaveLength(10);
  rerender(createElement(PastMeetBreakdown, { ...props, initial: { ...data, swims: [{ ...race, id: "only-gold", time: 65000 }] } }));
  expect((within(filters).getByRole("button", { name: /Unranked/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("table", { name: "Rank results" })).toBeNull();
});

it("distinguishes mixed-course event options while selecting the actual course-specific result", () => {
  const initial: TeamData = { ...data, swims: [race, { ...race, id: "meters", course: "LCM", time: 70000 }] };
  const { rerender } = render(createElement(PastMeetBreakdown, { ...props, initial }));
  const reports = screen.getByRole("region", { name: "Meet reports" });
  const eventSelect = within(reports).getByRole("combobox", { name: "Select event" });
  const options = within(eventSelect).getAllByRole("option").filter(option => option.getAttribute("value"));
  expect(options).toHaveLength(2);
  expect(options.map(option => option.textContent).sort()).toEqual(["1FR LCM", "1FR SCY"]);
  expect(options.map(option => option.getAttribute("value")).sort()).toEqual(["100_FR_LCM", "100_FR_SCY"]);
  fireEvent.change(eventSelect, { target: { value: "100_FR_LCM" } });
  expect(props.onExpandedEventChange).toHaveBeenLastCalledWith("100_FR_LCM");
  rerender(createElement(PastMeetBreakdown, { ...props, initial, expandedEvent: "100_FR_LCM" }));
  const table = within(reports).getByRole("table", { name: "100 Freestyle LCM results" });
  expect(Array.from(table.querySelectorAll("tbody tr")).map(row => row.getAttribute("data-race-id"))).toEqual(["meters"]);
});
