// @vitest-environment jsdom

import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ScheduleCalendar from "@/components/ScheduleCalendar";
import type { CalendarEvent } from "@/lib/calendar-shared";

const syncedAt = "2026-12-02T18:00:00Z";
const refreshInterval = 5 * 60 * 1000;
const event = (month: string, title = `${month} practice`): CalendarEvent => ({
  id: month, title, start: `${month}-10T18:00:00Z`, end: `${month}-10T19:00:00Z`,
  startDay: `${month}-10`, endDay: `${month}-10`, allDay: false, location: "Pool", description: "",
});
const response = (month: string) => Response.json({ events: [event(month)], syncedAt, stale: false });
const fetchMock = vi.fn<typeof fetch>();
const page = (events = [event("2026-12")]) => createElement(ScheduleCalendar, {
  initialMonth: "2026-12", today: "2026-12-02", initialEvents: events, initialSyncedAt: syncedAt,
});
async function flush() { await act(async () => {}); }

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(syncedAt));
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async input => response(new URL(String(input), "https://example.com").searchParams.get("month")!));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  HTMLDialogElement.prototype.close = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("preloads adjacent months and navigates immediately without downloading them twice", async () => {
  const view = render(page());
  await flush();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/calendar?month=2026-11", "/api/calendar?month=2027-01"]);
  fireEvent.click(view.getByRole("button", { name: "Next month" }));
  expect(view.getByText("2027-01 practice")).toBeTruthy();
  expect(view.queryByText("Finding your time in the water…")).toBeNull();
  await flush();
  expect(fetchMock.mock.calls.filter(([url]) => url === "/api/calendar?month=2027-01")).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: "Previous month" }));
  expect(view.getByText("2026-12 practice")).toBeTruthy();
});

it("deduplicates pending preloads and prevents late responses from replacing the selected month", async () => {
  let resolveNext!: (value: Response) => void;
  fetchMock.mockImplementation(input => String(input).endsWith("2027-01")
    ? new Promise(resolve => { resolveNext = resolve; })
    : Promise.resolve(response(new URL(String(input), "https://example.com").searchParams.get("month")!)));
  const view = render(page());
  fireEvent.click(view.getByRole("button", { name: "Next month" }));
  expect(view.getByText("Finding your time in the water…")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Previous month" }));
  await act(async () => { resolveNext(response("2027-01")); });
  expect(view.getByText("2026-12 practice")).toBeTruthy();
  expect(view.queryByText("2027-01 practice")).toBeNull();
  expect(fetchMock.mock.calls.filter(([url]) => url === "/api/calendar?month=2027-01")).toHaveLength(1);
});

it("keeps saved events on refresh failure and replaces them after recovery", async () => {
  const view = render(page());
  await flush();
  fetchMock.mockRejectedValueOnce(new Error("Network unavailable"));
  await act(async () => { await vi.advanceTimersByTimeAsync(refreshInterval); });
  expect(view.getByText("2026-12 practice")).toBeTruthy();
  expect(view.getByRole("status").textContent).toContain("Updates are temporarily delayed");
  expect(view.queryByText("We couldn’t load the calendar.")).toBeNull();
  fetchMock.mockResolvedValueOnce(Response.json({ events: [event("2026-12", "Moved practice")], syncedAt, stale: false }));
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await flush();
  expect(view.getByText("Moved practice")).toBeTruthy();
  expect(view.queryByRole("status")).toBeNull();
});

it("preserves a successfully loaded empty month during a refresh failure", async () => {
  const view = render(page([]));
  await flush();
  fetchMock.mockRejectedValueOnce(new Error("Network unavailable"));
  await act(async () => { await vi.advanceTimersByTimeAsync(refreshInterval); });
  expect(view.getByText("No events scheduled this month.")).toBeTruthy();
  expect(view.queryByText("We couldn’t load the calendar.")).toBeNull();
  expect(view.getByRole("status").textContent).toContain("last saved schedule");
});

it("pauses refreshes in hidden tabs and catches up when the calendar is visible", async () => {
  render(page());
  await flush();
  const initialRequests = fetchMock.mock.calls.length;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  await act(async () => { await vi.advanceTimersByTimeAsync(refreshInterval * 2); });
  expect(fetchMock).toHaveBeenCalledTimes(initialRequests);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  fireEvent(document, new Event("visibilitychange"));
  await flush();
  expect(fetchMock).toHaveBeenCalledTimes(initialRequests + 1);
  expect(fetchMock.mock.lastCall?.[0]).toBe("/api/calendar?month=2026-12");
});

it("times out a stalled browser refresh while retaining the saved schedule", async () => {
  const view = render(page());
  await flush();
  fetchMock.mockImplementationOnce((_input, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));
  await act(async () => { await vi.advanceTimersByTimeAsync(refreshInterval + 15000); });
  expect(view.getByText("2026-12 practice")).toBeTruthy();
  expect(view.getByRole("status").textContent).toContain("Updates are temporarily delayed");
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await flush();
  expect(view.queryByRole("status")).toBeNull();
});
