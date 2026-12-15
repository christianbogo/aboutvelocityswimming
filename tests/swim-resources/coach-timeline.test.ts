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
  return { id, name: id, shortName: id, startDate: start, endDate: end, location: "Pool", source, notes: [], entryDeadline: null, qualificationStart: null, qualificationEnd: null, events: [], rules: { bonusLimit: 0, bonusRequiresQualified: 0, bonusNoTime: false, dailyIndividualLimit: null } };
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

describe("Inline meet selector", () => {
  const props = { meets: reports, pastMeets: past, selectedKey: "report:January championship", onSelect: vi.fn() };

  it("shows the selected meet, date context and next choices without a dialog", () => {
    const onSelect = vi.fn();
    render(createElement(MeetTimeline, { ...props, onSelect }));
    const list = within(screen.getByRole("list", { name: "Meet timeline" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(list.getByRole("button", { name: /January championship.*Next report/ }).getAttribute("aria-current")).toBe("true");
    expect(list.getByText("Today")).toBeTruthy();
    expect(list.getByText("Schedule · report pending")).toBeTruthy();
    expect(list.queryByRole("button", { name: /Older meet/ })).toBeNull();
    fireEvent.click(list.getByRole("button", { name: /Latest meet.*Latest results/ }));
    expect(onSelect).toHaveBeenCalledWith("past:recent");
  });

  it("exposes a shared selection older than one year and keeps expired reports hidden", () => {
    render(createElement(MeetTimeline, {
      ...props, meets: [...reports, report("Expired qualification", "2026-11-01")], selectedKey: "past:old",
    }));
    expect(screen.getByRole("button", { name: /Older meet/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("button", { name: /Expired qualification/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load all past meets" })).toBeNull();
  });

  it("centers the selection after results arrive, preserves manual scrolling and jumps back to Today", () => {
    const mounted = render(createElement(MeetTimeline, { ...props, pastMeets: [], loading: true }));
    const list = screen.getByRole("list", { name: "Meet timeline" });
    const viewport = list.parentElement!;
    const selected = list.querySelector<HTMLElement>("[aria-current]")!;
    const marker = within(list).getByText("Today").parentElement!;
    Object.defineProperty(viewport, "clientWidth", { configurable: true, value: 400 });
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 100));
    vi.spyOn(selected, "getBoundingClientRect").mockImplementation(() => new DOMRect(900 - viewport.scrollLeft, 0, 200, 80));
    vi.spyOn(marker, "getBoundingClientRect").mockImplementation(() => new DOMRect(600 - viewport.scrollLeft, 0, 60, 80));
    mounted.rerender(createElement(MeetTimeline, props));
    expect(viewport.scrollLeft).toBe(700);
    viewport.scrollLeft = 300;
    mounted.rerender(createElement(MeetTimeline, { ...props, meets: [...reports], pastMeets: [...past] }));
    expect(viewport.scrollLeft).toBe(300);
    fireEvent.click(screen.getByRole("button", { name: "Jump to today" }));
    expect(viewport.scrollLeft).toBe(330);
  });

  it("preserves the visible meet's position when older results are prepended", () => {
    render(createElement(MeetTimeline, props));
    const viewport = screen.getByRole("list", { name: "Meet timeline" }).parentElement!;
    const recent = screen.getByRole("button", { name: /Latest meet/ });
    vi.spyOn(recent, "getBoundingClientRect").mockImplementation(() => new DOMRect(
      150 + (viewport.querySelector('[data-meet-key="past:old"]') ? 300 : 0) - viewport.scrollLeft, 0, 200, 80));
    viewport.scrollLeft = 75;
    const before = recent.getBoundingClientRect().left;
    fireEvent.click(screen.getByRole("button", { name: "Load all past meets" }));
    expect(viewport.scrollLeft).toBe(375);
    expect(recent.getBoundingClientRect().left).toBe(before);
    expect(document.activeElement).toBe(recent);
    expect(screen.getByRole("button", { name: /Older meet/ })).toBeTruthy();
  });

  it("maps vertical wheel input to the timeline even at its edges and preserves native horizontal input and zoom", () => {
    render(createElement(MeetTimeline, props));
    const list = screen.getByRole("list", { name: "Meet timeline" });
    const viewport = list.parentElement!;
    Object.defineProperties(viewport, { clientWidth: { value: 400 }, scrollWidth: { value: 1200 } });
    expect(fireEvent.wheel(list, { deltaY: 90 })).toBe(false);
    expect(viewport.scrollLeft).toBe(90);
    expect(fireEvent.wheel(list, { deltaMode: 1, deltaY: -2 })).toBe(false);
    expect(viewport.scrollLeft).toBe(58);
    expect(fireEvent.wheel(list, { deltaY: 90, ctrlKey: true })).toBe(true);
    expect(fireEvent.wheel(list, { deltaX: 50 })).toBe(true);
    expect(viewport.scrollLeft).toBe(58);
    viewport.scrollLeft = 800;
    expect(fireEvent.wheel(list, { deltaY: 90 })).toBe(false);
  });

  it("pages by button and lets the keyboard move between meets without selecting one", () => {
    const onSelect = vi.fn();
    render(createElement(MeetTimeline, { ...props, onSelect }));
    const viewport = screen.getByRole("list", { name: "Meet timeline" }).parentElement!;
    Object.defineProperties(viewport, { clientWidth: { value: 400 }, scrollWidth: { value: 1200 } });
    fireEvent.click(screen.getByRole("button", { name: "Later meets" }));
    expect(viewport.scrollLeft).toBe(320);
    fireEvent.scroll(viewport);
    fireEvent.click(screen.getByRole("button", { name: "Earlier meets" }));
    expect(viewport.scrollLeft).toBe(0);
    fireEvent.keyDown(screen.getByRole("button", { name: /January championship/ }), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Scheduled invite/ }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /March championship/ }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps future reports selectable when past meets fail to load", () => {
    const onRetry = vi.fn();
    render(createElement(MeetTimeline, { ...props, pastMeets: [], error: "Past results unavailable.", onRetry }));
    expect(screen.getByRole("button", { name: /January championship/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry past meets" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
