// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetTimeline from "@/components/coach/MeetTimeline";
import { buildMeetTimeline, coachToday, defaultCoachMeetKey, recentMeetCutoff, visibleMeetTimeline } from "@/lib/coach/timeline";
import type { CoachMeet, MeetDefinition } from "@/lib/coach/types";
import type { TeamMeet } from "@/components/collection/team-data";

const source = { filename: "test.pdf", pages: "1", sha256: "" };
function report(id: string, start: string, end = start): MeetDefinition {
  return { id, name: id, shortName: id, startDate: start, endDate: end, location: "Pool", source, notes: [], entryDeadline: null, qualificationStart: null, qualificationEnd: null, events: [], rules: { bonusLimit: 0, bonusRequiresQualified: 0, bonusNoTime: false, closePercent: 3, dailyIndividualLimit: null } };
}
const past: TeamMeet[] = [
  { id: "recent", name: "Latest meet", start: "2026-12-05", date: "2026-12-06" },
  { id: "old", name: "Older meet", start: "2025-11-01", date: "2025-11-02" },
];
const reports: CoachMeet[] = [
  report("March championship", "2027-03-01"),
  { ...report("Scheduled invite", "2026-12-15"), state: "scheduled" },
  report("January championship", "2027-01-15"),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T20:00:00Z"));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("Coach meet timeline", () => {
  it("merges independently ordered catalogs chronologically and keeps stable distinct keys", () => {
    expect(buildMeetTimeline(reports, past).map((meet) => meet.key)).toEqual([
      "past:old", "past:recent", "report:Scheduled invite", "report:January championship", "report:March championship",
    ]);
    expect(buildMeetTimeline([report("recent", "2026-12-05")], past).filter((meet) => meet.name.includes("recent") || meet.name === "Latest meet").map((meet) => meet.key)).toEqual(["report:recent", "past:recent"]);
  });

  it("defaults to the next available report, includes ongoing meets, and falls back to latest results", () => {
    expect(defaultCoachMeetKey(reports, past, "2026-12-10")).toBe("report:January championship");
    expect(defaultCoachMeetKey([report("Ongoing meet", "2026-12-09", "2026-12-12"), ...reports], past, "2026-12-10")).toBe("report:Ongoing meet");
    expect(defaultCoachMeetKey(reports, past, "2027-04-01")).toBe("past:recent");
    expect(defaultCoachMeetKey([report("Expired report", "2026-12-09")], [], "2026-12-10")).toBe("");
    expect(defaultCoachMeetKey([], [], "2026-12-10")).toBe("");
  });

  it("shows the inclusive last calendar year of results and only current or future reports", () => {
    const entries = buildMeetTimeline([
      report("Expired qualification", "2026-12-09"),
      { ...report("Expired standards", "2026-12-09"), state: "standards-published" },
      { ...report("Expired scheduled", "2026-12-09"), state: "scheduled" },
      report("Ongoing report", "2026-12-08", "2026-12-10"),
      { ...report("Future standards", "2027-01-15"), state: "standards-published" },
      { ...report("Future scheduled", "2027-02-15"), state: "scheduled" },
    ], [...past, { id: "boundary", name: "Boundary meet", start: "2025-12-08", date: "2025-12-10" }]);
    expect(visibleMeetTimeline(entries, "2026-12-10").map(meet => meet.key)).toEqual([
      "past:boundary", "past:recent", "report:Ongoing report", "report:Future standards", "report:Future scheduled",
    ]);
    expect(visibleMeetTimeline(entries, "2026-12-10", true).map(meet => meet.key)).toEqual([
      "past:old", "past:boundary", "past:recent", "report:Ongoing report", "report:Future standards", "report:Future scheduled",
    ]);
  });

  it("clamps a leap-day window to the previous February's final day", () => {
    expect(recentMeetCutoff("2028-02-29")).toBe("2027-02-28");
    expect(recentMeetCutoff("2029-02-28")).toBe("2028-02-28");
    const entries = buildMeetTimeline([], [
      { id: "inside", name: "Boundary", start: "2027-02-27", date: "2027-02-28" },
      { id: "outside", name: "Too old", start: "2027-02-26", date: "2027-02-27" },
    ]);
    expect(visibleMeetTimeline(entries, "2028-02-29").map(meet => meet.key)).toEqual(["past:inside"]);
  });

  it("uses the Pacific date at the UTC day boundary", () => {
    expect(coachToday(new Date("2026-12-11T03:00:00Z"))).toBe("2026-12-10");
    expect(coachToday(new Date("2026-12-11T09:00:00Z"))).toBe("2026-12-11");
  });
});

describe("Meet picker", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); } });
  });

  it("opens a labeled dialog, selects a past breakdown, and returns focus to its trigger", () => {
    const onSelect = vi.fn();
    render(createElement(MeetTimeline, { meets: reports, pastMeets: past, selectedKey: "report:January championship", onSelect }));
    const trigger = screen.getByRole("button", { name: /Browse meets/ });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Meets" });
    expect(within(dialog).getByRole("button", { name: /January championship.*Selected/ }).getAttribute("aria-current")).toBe("true");
    expect(within(dialog).getByText("Today")).toBeTruthy();
    expect(within(dialog).getByText("Schedule · report pending")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /Older meet.*Meet breakdown/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Load all past meets" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Older meet.*Meet breakdown/ }));
    expect(onSelect).toHaveBeenCalledWith("past:old");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps an old selection named in the trigger and never reveals expired reports", () => {
    render(createElement(MeetTimeline, {
      meets: [...reports, report("Expired qualification", "2026-11-01")], pastMeets: past,
      selectedKey: "past:old", onSelect: vi.fn(),
    }));
    const trigger = screen.getByRole("button", { name: /Browse meets.*Older meet/ });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Meets" });
    expect(within(dialog).queryByRole("button", { name: /Older meet/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Expired qualification/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Load all past meets" }));
    expect(within(dialog).getByRole("button", { name: /Older meet.*Selected/ })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /Expired qualification/ })).toBeNull();
  });

  it("centers Today after delayed results arrive and on reopen, without resetting unrelated renders", () => {
    const props = { meets: reports, pastMeets: [] as TeamMeet[], selectedKey: "report:January championship", onSelect: vi.fn(), loading: true };
    const mounted = render(createElement(MeetTimeline, props));
    const container = screen.getByRole("list", { name: "Meet timeline", hidden: true }).parentElement!;
    const marker = screen.getByText("Today").parentElement!;
    Object.defineProperty(container, "clientHeight", { configurable: true, value: 400 });
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 400));
    vi.spyOn(marker, "getBoundingClientRect").mockImplementation(() => new DOMRect(0,
      100 + 80 + container.querySelectorAll('[data-meet-key^="past:"]').length * 100 - container.scrollTop, 200, 20));
    fireEvent.click(screen.getByRole("button", { name: /Browse meets/ }));
    expect(container.scrollTop).toBe(0);
    const loaded = Array.from({ length: 10 }, (_, index) => ({ id: `recent-${index}`, name: `Recent ${index}`, start: `2026-11-${String(index + 1).padStart(2, "0")}`, date: `2026-11-${String(index + 1).padStart(2, "0")}` }));
    mounted.rerender(createElement(MeetTimeline, { ...props, pastMeets: loaded, loading: false }));
    expect(container.scrollTop).toBe(890);
    container.scrollTop = 300;
    mounted.rerender(createElement(MeetTimeline, { ...props, meets: [...reports], pastMeets: [...loaded], loading: false }));
    expect(container.scrollTop).toBe(300);
    fireEvent.click(screen.getByRole("button", { name: "Close meet picker" }));
    fireEvent.click(screen.getByRole("button", { name: /Browse meets/ }));
    expect(container.scrollTop).toBe(890);
  });

  it("preserves the visible meet's position when older results are prepended", () => {
    render(createElement(MeetTimeline, { meets: reports, pastMeets: past, selectedKey: "", onSelect: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: /Browse meets/ }));
    const container = screen.getByRole("list", { name: "Meet timeline" }).parentElement!;
    const recent = container.querySelector<HTMLElement>('[data-meet-key="past:recent"]')!;
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 400));
    vi.spyOn(recent, "getBoundingClientRect").mockImplementation(() => new DOMRect(0,
      100 + 150 + (container.querySelector('[data-meet-key="past:old"]') ? 300 : 0) - container.scrollTop, 500, 80));
    container.scrollTop = 75;
    const before = recent.getBoundingClientRect().top;
    expect(container.contains(screen.getByRole("button", { name: "Load all past meets" }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Load all past meets" }));
    expect(container.scrollTop).toBe(375);
    expect(recent.getBoundingClientRect().top).toBe(before);
    expect(document.activeElement).toBe(recent.querySelector("button"));
    expect(screen.getByRole("button", { name: /Older meet/ })).toBeTruthy();
  });

  it("keeps future reports selectable when past meets fail to load", () => {
    const onRetry = vi.fn();
    render(createElement(MeetTimeline, { meets: reports, pastMeets: [], selectedKey: "", onSelect: vi.fn(), error: "Past results unavailable.", onRetry }));
    fireEvent.click(screen.getByRole("button", { name: /Browse meets/ }));
    expect(screen.getByRole("button", { name: /January championship/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry past meets" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
