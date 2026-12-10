// @vitest-environment jsdom
import { createElement, useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoachPage from "@/components/coach/CoachPage";
import { buildMeetReport } from "@/lib/coach/calculate";
import type { CoachSnapshot, MeetDefinition } from "@/lib/coach/types";

vi.mock("@/features/auth/context", () => ({ useAuth: () => ({ user: { uid: "coach", email: "christiancutter02@gmail.com", emailVerified: true }, loading: false }) }));
vi.mock("@/components/collection/use-team-data", () => ({ useTeamData: () => ({ loading: false, retry: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => {
  const query = useSyncExternalStore(listener => { window.addEventListener("popstate", listener); return () => window.removeEventListener("popstate", listener); }, () => window.location.search);
  return new URLSearchParams(query);
} }));
const meet: MeetDefinition = {
  id: "fixture", name: "Fixture Meet", shortName: "Fixture", startDate: "2027-01-01", endDate: "2027-01-02", entryDeadline: null, location: "Pool",
  qualificationStart: null, qualificationEnd: null, source: { filename: "fixture", sha256: "", pages: "1" }, notes: [],
  rules: { bonusLimit: 0, bonusRequiresQualified: 1, bonusNoTime: false, dailyIndividualLimit: 3, closePercent: 3 },
  events: [
    { id: "free", label: "50 free", day: null, distance: 50, bonusAllowed: false, cuts: [{ gender: "M", eventCode: "50_FR_SCY", timeMs: 25000 }, { gender: "M", eventCode: "50_FR_LCM", timeMs: 29000 }] },
    { id: "back", label: "100 back", day: null, distance: 100, bonusAllowed: false, cuts: [{ gender: "M", eventCode: "100_BK_SCY", timeMs: 60000 }, { gender: "M", eventCode: "100_BK_LCM", timeMs: 70000 }] },
  ],
};
const snapshot: CoachSnapshot = {
  latestSwimDate: "2026-11-01",
  athletes: ["Qualified", "Near"].map(name => ({ id: name, athleteId: name, name: name + " Swimmer", group: "Seniors", gender: "M", age: 16 })),
  swims: [
    ["Qualified", "50_FR_SCY", 24000], ["Qualified", "50_FR_LCM", 26000], ["Qualified", "100_BK_SCY", 61000],
    ["Near", "50_FR_SCY", 26000], ["Near", "50_FR_LCM", 29500], ["Near", "100_BK_SCY", 61000],
  ].map(([athleteId, eventCode, timeMs]) => ({ id: `${athleteId}-${eventCode}`, athleteId: String(athleteId), eventCode: String(eventCode), timeMs: Number(timeMs), gender: "M", date: "2026-11-01", meetName: "Results meet", officialAssumed: true, sourceUrl: null })),
};
const response = () => new Response(JSON.stringify({ meets: [meet], selectedMeetId: meet.id, report: buildMeetReport(meet, snapshot, "2026-12-10"), refreshedAt: "2026-12-10T20:00:00Z" }));
const fetchMock = vi.fn();
const originalPush = window.history.pushState.bind(window.history);
function navigate(query: string) {
  act(() => { originalPush(null, "", `/tools/coach?${query}`); window.dispatchEvent(new PopStateEvent("popstate")); });
}
beforeEach(() => {
  window.history.replaceState(null, "", "/tools/coach?meet=report:fixture&report=1&view=close");
  vi.spyOn(window.history, "pushState").mockImplementation((state, unused, url) => { originalPush(state, unused, url); window.dispatchEvent(new PopStateEvent("popstate")); });
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async () => response());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); fetchMock.mockReset(); });

it("loads a shared Close report, excludes already-in swimmers, and stores the toggle", async () => {
  render(createElement(CoachPage, { meets: [meet] }));
  await screen.findByText("Near Swimmer", { exact: true });
  expect(screen.queryByText("Qualified Swimmer", { exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Verify/ })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /Already in/ }));
  await screen.findByText("Qualified Swimmer", { exact: true });
  expect(new URLSearchParams(window.location.search).get("alreadyIn")).toBe("1");
  fireEvent.change(screen.getByRole("combobox", { name: "Event" }), { target: { value: "back" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Already in/ }));
  expect(screen.queryByText("Qualified Swimmer", { exact: true })).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  navigate("meet=report:fixture");
  expect(screen.getByRole("button", { name: "Generate Report" })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  navigate("meet=report:fixture&report=1&view=close&athlete=Near");
  await screen.findByRole("table");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("restores URL filters and expanded athlete on navigation and shows both courses", async () => {
  render(createElement(CoachPage, { meets: [meet] }));
  await screen.findByText("Near Swimmer", { exact: true });
  fireEvent.click(screen.getByRole("button", { name: /^Near Swimmer/ }));
  expect(new URLSearchParams(window.location.search).get("athlete")).toBe("Near");
  const table = screen.getByRole("table");
  expect(within(table).getByRole("columnheader", { name: /SCY/ })).toBeTruthy();
  expect(within(table).getByRole("columnheader", { name: /LCM/ })).toBeTruthy();
  const first = within(table).getAllByRole("row")[1];
  expect(first.textContent).toContain("100 back");
  const free = within(table).getAllByRole("row")[2];
  expect(free.textContent).toContain("26.00");
  expect(free.textContent).toContain("29.50");
  expect(free.textContent).toContain("+1.00");
  expect(free.textContent).toContain("+0.50");
  navigate("meet=report:fixture&report=1&view=all&q=Qualified&group=Seniors&event=free&close=5&athlete=Qualified");
  await screen.findByText("Qualified Swimmer", { exact: true });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("Qualified");
  expect((screen.getByLabelText("Close threshold") as HTMLSelectElement).value).toBe("5");
  expect(screen.getByRole("button", { name: /^Qualified Swimmer/ }).getAttribute("aria-expanded")).toBe("true");
  navigate("meet=report:fixture&report=1&view=close&athlete=Near");
  await screen.findByText("Near Swimmer", { exact: true });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("button", { name: /^Near Swimmer/ }).getAttribute("aria-expanded")).toBe("true");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("retains the generate action after a failure and reloads fresh results on remount", async () => {
  fetchMock.mockResolvedValueOnce(new Response("{}", { status: 503 }));
  const mounted = render(createElement(CoachPage, { meets: [meet] }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Generate Report" }));
  await screen.findByText("Near Swimmer", { exact: true });
  fireEvent(window, new Event("focus"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  mounted.unmount();
  render(createElement(CoachPage, { meets: [meet] }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  await screen.findByText("Near Swimmer", { exact: true });
});

it("preserves fast consecutive filter changes before the URL render commits", async () => {
  render(createElement(CoachPage, { meets: [meet] }));
  await screen.findByText("Near Swimmer", { exact: true });
  act(() => {
    fireEvent.change(screen.getByRole("combobox", { name: "Event" }), { target: { value: "back" } });
    fireEvent.change(screen.getByLabelText("Close threshold"), { target: { value: "5" } });
  });
  const params = new URLSearchParams(window.location.search);
  expect(params.get("event")).toBe("back");
  expect(params.get("close")).toBe("5");
});

it("labels alternate meter distances and distinguishes missing identity from missing times", async () => {
  const distanceMeet: MeetDefinition = { ...meet, events: [{ id: "distance", label: "500 free", day: null, distance: 500, bonusAllowed: false, cuts: [
    { gender: "M", eventCode: "500_FR_SCY", timeMs: 300000 }, { gender: "M", eventCode: "400_FR_LCM", timeMs: 270000 },
  ] }] };
  const distanceSnapshot: CoachSnapshot = { ...snapshot, athletes: [...snapshot.athletes, { ...snapshot.athletes[0], id: "Unknown", name: "Unknown Swimmer", athleteId: null }], swims: [
    { ...snapshot.swims[0], id: "distance", eventCode: "400_FR_LCM", timeMs: 269000 },
  ] };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ meets: [distanceMeet], selectedMeetId: "fixture", report: buildMeetReport(distanceMeet, distanceSnapshot, "2026-12-10"), refreshedAt: "2026-12-10T20:00:00Z" })));
  navigate("meet=report:fixture&report=1&view=all&athlete=Qualified");
  render(createElement(CoachPage, { meets: [distanceMeet] }));
  await screen.findByText("Via 400 FR LCM");
  fireEvent.click(screen.getByRole("button", { name: /^Unknown Swimmer/ }));
  expect(within(screen.getByRole("table")).getAllByText("Unavailable")).toHaveLength(2);
  expect(within(screen.getByRole("table")).queryByText("No time")).toBeNull();
});
