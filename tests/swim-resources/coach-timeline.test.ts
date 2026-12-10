// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetTimeline from "@/components/coach/MeetTimeline";
import { buildMeetTimeline, coachToday, defaultCoachMeetKey } from "@/lib/coach/timeline";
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

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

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
    expect(defaultCoachMeetKey([], [], "2026-12-10")).toBe("");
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
    fireEvent.click(within(dialog).getByRole("button", { name: /Older meet.*Meet breakdown/ }));
    expect(onSelect).toHaveBeenCalledWith("past:old");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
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
