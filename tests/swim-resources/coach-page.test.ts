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
  rules: { bonusLimit: 0, bonusRequiresQualified: 1, bonusNoTime: false, dailyIndividualLimit: 3 },
  events: [
    { id: "free", label: "50 free", day: null, distance: 50, bonusAllowed: false, cuts: [{ gender: "M", eventCode: "50_FR_SCY", timeMs: 25000 }, { gender: "M", eventCode: "50_FR_LCM", timeMs: 29000 }] },
    { id: "back", label: "100 back", day: null, distance: 100, bonusAllowed: false, cuts: [{ gender: "M", eventCode: "100_BK_SCY", timeMs: 60000 }, { gender: "M", eventCode: "100_BK_LCM", timeMs: 70000 }] },
  ],
};
const snapshot: CoachSnapshot = {
  latestSwimDate: "2026-11-01",
  athletes: ["Qualified", "Near"].map(name => ({ id: name, athleteId: name, name: name + " Swimmer", group: "Seniors", gender: "M", age: 16,
    familyEmails: [`${name.toLowerCase()}.parent@example.com`, `${name.toLowerCase()}.guardian@example.com`],
  })),
  swims: [
    ["Qualified", "50_FR_SCY", 24000], ["Qualified", "50_FR_LCM", 26000], ["Qualified", "100_BK_SCY", 61000],
    ["Near", "50_FR_SCY", 26000], ["Near", "50_FR_LCM", 29500], ["Near", "100_BK_SCY", 61000],
  ].map(([athleteId, eventCode, timeMs]) => ({ id: `${athleteId}-${eventCode}`, athleteId: String(athleteId), eventCode: String(eventCode), timeMs: Number(timeMs), gender: "M", date: "2026-11-01", meetName: "Results meet", officialAssumed: true, sourceUrl: null })),
};
const response = () => new Response(JSON.stringify({ meets: [meet], selectedMeetId: meet.id, report: buildMeetReport(meet, snapshot, "2026-12-10"), refreshedAt: "2026-12-10T20:00:00Z" }));
const fetchMock = vi.fn();
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}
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
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); fetchMock.mockReset();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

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
  expect(screen.queryByRole("list", { name: "Event comparisons" })).toBeNull();
  navigate("meet=report:fixture&report=1&view=close&athlete=Near");
  await screen.findByRole("list", { name: "Event comparisons" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("restores URL filters and expanded athlete on navigation and shows both courses", async () => {
  render(createElement(CoachPage, { meets: [meet] }));
  await screen.findByText("Near Swimmer", { exact: true });
  fireEvent.click(screen.getByRole("button", { name: /^Near Swimmer/ }));
  expect(new URLSearchParams(window.location.search).get("athlete")).toBe("Near");
  const list = screen.getByRole("list", { name: "Event comparisons" });
  const [first, free] = within(list).getAllByRole("listitem");
  expect(first.textContent).toContain("100 back");
  const summary = within(free).getByRole("button", { name: /^50 free.*SCY.*1.00 over.*LCM.*0.50 over/ });
  expect(summary.getAttribute("aria-expanded")).toBe("false");
  expect(free.textContent).not.toContain("26.00");
  expect(free.querySelectorAll('[data-side="over"]')).toHaveLength(2);
  fireEvent.click(summary);
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  expect(free.textContent).toContain("26.00");
  expect(free.textContent).toContain("29.50");
  expect(free.textContent).toContain("+1.00 (+4.00%)");
  expect(free.textContent).toContain("+0.50 (+1.72%)");
  expect(within(free).getAllByText(/Results meet/)).toHaveLength(2);
  fireEvent.click(within(first).getByRole("button", { name: /^100 back/ }));
  expect(summary.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(summary);
  expect(free.textContent).not.toContain("26.00");
  expect(first.textContent).toContain("1:01.00");
  navigate("meet=report:fixture&report=1&view=all&q=Qualified&group=Seniors&event=free&close=1&athlete=Qualified");
  await screen.findByText("Qualified Swimmer", { exact: true });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("Qualified");
  expect(screen.queryByLabelText("Close threshold")).toBeNull();
  expect(new URLSearchParams(window.location.search).has("close")).toBe(false);
  expect(screen.getByRole("button", { name: /^50 free.*1.00 under.*3.00 under/ }).getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("button", { name: /^Qualified Swimmer/ }).getAttribute("aria-expanded")).toBe("true");
  navigate("meet=report:fixture&report=1&view=close&athlete=Near");
  await screen.findByText("Near Swimmer", { exact: true });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("button", { name: /^Near Swimmer/ }).getAttribute("aria-expanded")).toBe("true");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("keeps Qualified membership and event filters strict while adding close chips through 5%", async () => {
  const atLimit = { ...snapshot, swims: snapshot.swims.map(swim => swim.id === "Qualified-100_BK_SCY" ? { ...swim, timeMs: 63000 } : swim) };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ selectedMeetId: meet.id, report: buildMeetReport(meet, atLimit, "2026-12-10") })));
  navigate("meet=report:fixture&report=1&close=1");
  render(createElement(CoachPage, { meets: [meet] }));
  const swimmer = await screen.findByRole("button", { name: /^Qualified Swimmer/ });
  expect(screen.queryByText("Near Swimmer")).toBeNull();
  expect(swimmer.querySelector('[data-status="Qualified"]')?.textContent).toBe("50 free");
  expect(swimmer.querySelector('[data-status="Close"]')?.textContent).toContain("100 back +3.00");
  const tabs = screen.getByRole("navigation", { name: "Qualification views" });
  expect(within(tabs).getByRole("button", { name: /^Close\s*1$/ })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Event"), { target: { value: "free" } });
  expect(swimmer.querySelector('[data-status="Close"]')).toBeNull();
  fireEvent.change(screen.getByLabelText("Event"), { target: { value: "back" } });
  expect(screen.queryByText("Qualified Swimmer")).toBeNull();
  expect(screen.getByText("No athletes match these filters.")).toBeTruthy();
});

it("shows equality at the cut, keeps the exact gap beyond the graph scale and distinguishes a missing standard", async () => {
  const oneCourse = { ...meet, events: meet.events.map(event => event.id === "back" ? { ...event, cuts: event.cuts.slice(0, 1) } : event) };
  const swims = snapshot.swims.map(swim => {
    if (swim.id === "Qualified-50_FR_SCY") return { ...swim, timeMs: 25000 };
    if (swim.id === "Qualified-50_FR_LCM") return { ...swim, timeMs: 34800 };
    return swim;
  });
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ selectedMeetId: meet.id, report: buildMeetReport(oneCourse, { ...snapshot, swims }, "2026-12-10") })));
  navigate("meet=report:fixture&report=1&athlete=Qualified");
  render(createElement(CoachPage, { meets: [oneCourse] }));
  const summary = await screen.findByRole("button", { name: /^50 free.*At cut.*5.80 over/ });
  expect(summary.querySelector<HTMLElement>('[data-side="over"]')?.style.width).toBe("50%");
  expect(summary.querySelector('[data-side="under"]')).toBeNull();
  fireEvent.click(summary);
  expect(screen.getByText("+5.80 (+20.00%)")).toBeTruthy();
  expect(screen.getByText("No standard")).toBeTruthy();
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
    fireEvent.change(screen.getByLabelText("Training group"), { target: { value: "Seniors" } });
  });
  const params = new URLSearchParams(window.location.search);
  expect(params.get("event")).toBe("back");
  expect(params.get("group")).toBe("Seniors");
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
  const distance = await screen.findByRole("button", { name: /^500 free.*SCY.*No time.*LCM.*1.00 under/ });
  fireEvent.click(distance);
  expect(screen.getByText("Via 400 FR LCM")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^Unknown Swimmer/ }));
  expect(within(screen.getByRole("list", { name: "Event comparisons" })).getAllByText("Unavailable")).toHaveLength(2);
  expect(within(screen.getByRole("list", { name: "Event comparisons" })).queryByText("No time")).toBeNull();
});

it("copies only the selected athlete and event while retaining the complete athlete copy", async () => {
  const writeText = mockClipboard();
  navigate("meet=report:fixture&report=1&view=all&athlete=Qualified");
  render(createElement(CoachPage, { meets: [meet] }));
  const list = await screen.findByRole("list", { name: "Event comparisons" });
  fireEvent.click(within(list).getByRole("button", { name: "Copy event 50 free" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const freeText = writeText.mock.calls[0][0];
  expect(freeText).toContain("Qualified Swimmer");
  expect(freeText).toContain("50 free");
  expect(freeText).toContain("24.00 SCY");
  expect(freeText).toContain("26.00 LCM");
  expect(freeText).not.toContain("Near Swimmer");
  expect(freeText).not.toContain("100 back");

  fireEvent.click(within(list).getByRole("button", { name: "Copy event 100 back" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  const backText = writeText.mock.calls[1][0];
  expect(backText).toContain("Qualified Swimmer");
  expect(backText).toContain("100 back");
  expect(backText).toContain("1:01.00 SCY");
  expect(backText).not.toContain("Near Swimmer");
  expect(backText).not.toContain("50 free");

  fireEvent.click(screen.getByRole("button", { name: "Copy athlete Qualified Swimmer" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
  expect(writeText.mock.calls[2][0]).toContain("Qualified Swimmer (Men) · FIXTURE MEET · Jan 1-2, 2027\n1 qualified · 1 near qualifying");
  expect(writeText.mock.calls[2][0]).toContain("50 Free\n✓ SCY: 24.00 / 25.00");
  expect(writeText.mock.calls[2][0]).toContain("100 Back\nSCY: 1:01.00 / 1:00.00");
  expect(writeText.mock.calls[2][0]).not.toContain("Near Swimmer");
  expect(writeText.mock.calls[2][0]).not.toContain("@example.com");
});

it("copies only the selected family's email addresses as Gmail recipients", async () => {
  const writeText = mockClipboard();
  navigate("meet=report:fixture&report=1&view=all");
  render(createElement(CoachPage, { meets: [meet] }));
  const qualifiedCopy = await screen.findByRole("button", { name: "Copy parent emails for Qualified Swimmer" });
  expect(qualifiedCopy.textContent).toBe("Emails");
  fireEvent.click(qualifiedCopy);
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(writeText.mock.calls[0][0]).toBe("qualified.parent@example.com, qualified.guardian@example.com");
  expect(screen.getByRole("button", { name: /^Qualified Swimmer/ }).getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "Copy parent emails for Near Swimmer" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  expect(writeText.mock.calls[1][0]).toBe("near.parent@example.com, near.guardian@example.com");
});

it("disables parent email copying when the athlete has no saved addresses", async () => {
  const writeText = mockClipboard();
  const noEmails: CoachSnapshot = { ...snapshot, athletes: snapshot.athletes.map((athlete, index) => ({ ...athlete, familyEmails: index === 0 ? [] : undefined })) };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ meets: [meet], selectedMeetId: meet.id, report: buildMeetReport(meet, noEmails, "2026-12-10"), refreshedAt: "2026-12-10T20:00:00Z" })));
  navigate("meet=report:fixture&report=1&view=all");
  render(createElement(CoachPage, { meets: [meet] }));
  for (const name of ["Qualified", "Near"]) {
    const button = await screen.findByRole("button", { name: `Copy parent emails for ${name} Swimmer` });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(writeText).not.toHaveBeenCalled();
});
