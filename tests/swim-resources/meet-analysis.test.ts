// @vitest-environment jsdom

import { createElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MeetAnalysis from "@/components/collection/MeetAnalysis";
import type { Race } from "@/features/swimming/domain/times";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/components/collection/load-times", () => ({ loadTimes: load }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const athlete = { id: "athlete", name: "Test Swimmer", teamName: "Velocity" };
const race: Race = {
  id: "free",
  athleteId: athlete.id,
  date: "2026-11-15",
  meetId: "autumn",
  meet: "Autumn Invite",
  team: "velocity-swimming",
  course: "SCY",
  event: "50_FR",
  time: 25500,
  gender: "F",
  status: "OK",
  official: true,
  relay: false,
  round: "F",
};
const races = [
  {
    ...race,
    id: "prior",
    time: 27200,
    date: "2025-01-01",
    meet: "Earlier Meet",
    meetId: "early",
  },
  race,
  { ...race, id: "distance", time: 17000, event: "25_FR" },
  { ...race, id: "meters", time: 30400, course: "LCM" },
  { ...race, id: "close", time: 31500, event: "50_BK" },
  { ...race, id: "outside", time: 36000, event: "50_BR" },
];
const props = {
  athlete,
  standards: { sets: [], loading: false, error: "", retry: vi.fn() },
};
const comparisons = () =>
  screen.getByRole("list", { name: "Event comparisons" });
const button = (name: RegExp) => screen.getByRole("button", { name });
const result = (data: Race[]) => ({
  total: data.length,
  rows: data.map((race) => ({ race })),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T20:00:00Z"));
  window.history.replaceState({}, "", "/tools/my-times?myView=meet-analysis");
  load.mockReset().mockResolvedValue(result(races));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("filters each event once across both courses and expands the supporting times", async () => {
  const page = render(createElement(MeetAnalysis, props));
  await screen.findByRole("list", { name: "Event comparisons" });
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][0]).toBe(
    "/api/times?view=meet_analysis&athleteId=athlete&course=ALL&limit=100&offset=0&sort=oldest",
  );
  expect(button(/^Qualified 1$/)).toBeTruthy();
  expect(button(/^Close 1$/)).toBeTruthy();
  expect(button(/^Not qualified 1$/)).toBeTruthy();
  expect(button(/^No time 14$/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Copy event/ })).toBeNull();
  fireEvent.click(button(/^Qualified 1$/));
  expect(within(comparisons()).getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(
    button(/^50 free.*Qualified.*SCY.*1\.00 under.*LCM.*0\.40 over/i),
  );
  expect(within(comparisons()).getByText("25.50")).toBeTruthy();
  expect(within(comparisons()).getByText("30.00")).toBeTruthy();
  fireEvent.click(button(/^Close 1$/));
  expect(button(/^50 back.*Close/)).toBeTruthy();
  fireEvent.click(button(/^Not qualified 1$/));
  expect(button(/^50 breast.*Not qualified/)).toBeTruthy();

  fireEvent.click(button(/Autumn Invite/));
  expect(new URLSearchParams(location.search).get("myMeet")).toBe(
    "past:autumn",
  );
  page.rerender(createElement(MeetAnalysis, props));
  const table = within(
    screen.getByRole("table", { name: "Individual results" }),
  );
  expect(table.getByText("−1.70s")).toBeTruthy();
  expect(table.getByText("25")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it("restores an older meet and never reuses another swimmer’s results", async () => {
  window.history.replaceState({}, "", "?myMeet=past:early");
  const page = render(createElement(MeetAnalysis, props));
  await screen.findByRole("heading", { name: "Earlier Meet" });
  expect(button(/Earlier Meet/).getAttribute("aria-current")).toBe("true");
  load.mockResolvedValue(result([]));
  page.rerender(
    createElement(MeetAnalysis, {
      ...props,
      athlete: { ...athlete, id: "next" },
    }),
  );
  expect(screen.queryByRole("table")).toBeNull();
  await screen.findByText(/No published individual/);
  expect(screen.queryByRole("list", { name: "Event comparisons" })).toBeNull();
});

it("requests a meet age only when needed and keeps it out of shared links", async () => {
  window.history.replaceState({}, "", "?myMeet=report:ies-jr-champs-2027");
  const url = location.href;
  render(createElement(MeetAnalysis, props));
  const age = await screen.findByRole("textbox", { name: /Age on/ });
  expect(screen.queryByRole("list", { name: "Event comparisons" })).toBeNull();
  fireEvent.change(age, { target: { value: "12" } });
  expect(button(/^Eligible /)).toBeTruthy();
  expect(button(/^Dequalified /)).toBeTruthy();
  expect(screen.getByText(/Close events are still eligible/)).toBeTruthy();
  expect(location.href).toBe(url);
  fireEvent.change(age, { target: { value: "16" } });
  expect(
    screen.getByText(/no individual events for this age group/i),
  ).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it("withholds the report on incomplete history and retries from the first page", async () => {
  load
    .mockResolvedValueOnce({ total: 2, rows: [{ race }] })
    .mockResolvedValueOnce({ total: 2, rows: [] });
  render(createElement(MeetAnalysis, props));
  await screen.findByRole("alert");
  expect(screen.queryByRole("list", { name: "Event comparisons" })).toBeNull();
  fireEvent.click(button(/Try again/));
  await screen.findByRole("list", { name: "Event comparisons" });
  expect(load.mock.calls[2][0]).toContain("offset=0");
});
