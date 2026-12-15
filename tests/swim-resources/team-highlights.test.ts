// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import TeamHighlights from "@/components/collection/TeamHighlights";
import { buildTeamOverview } from "@/components/collection/team-data";
import { sets, swim } from "./team-fixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeLeaders() {
  const roster = Array.from({ length: 10 }, (_, index) => ({
    id: String(index),
    athleteId: `swimmer-${index}`,
    group: "Juniors",
    name: `Swimmer ${index + 1}`,
  }));
  return buildTeamOverview(
    {
      roster,
      asOf: "2026-12-01",
      seasonStart: "2026-09-01",
      seasonSwims: [],
      bests: roster.map(({ id, athleteId }, index) =>
        swim(id, 50000 + index * 1000, { athleteId }),
      ),
      meet: null,
      meets: [],
      before: [],
      swims: [],
    },
    sets,
  ).leaders;
}

it("shuffles the top eight once while preserving each swimmer’s original place and link", () => {
  const leaders = makeLeaders();
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  const { rerender } = render(createElement(TeamHighlights, { leaders, sets }));
  const order = () =>
    screen.getAllByRole("link").map((link) => link.textContent);
  const initial = order();
  expect(initial).toHaveLength(8);
  expect(initial).not.toEqual(leaders.map(({ name }) => name));
  expect(screen.getAllByRole("article")).toHaveLength(8);
  leaders.forEach((leader, index) => {
    const link = screen.getByRole("link", { name: leader.name });
    expect(link.getAttribute("href")).toBe(
      `/tools/my-times?myAthlete=${leader.athleteId}`,
    );
    expect(
      within(link.closest("article")!).getByText(`#${index + 1}`),
    ).toBeTruthy();
  });

  random.mockReturnValue(0.99);
  fireEvent.focus(screen.getAllByRole("link")[0]);
  rerender(createElement(TeamHighlights, { leaders: [...leaders], sets }));
  expect(order()).toEqual(initial);
});

it("scrolls the cards horizontally with the wheel and releases the page at both edges", () => {
  render(createElement(TeamHighlights, { leaders: makeLeaders(), sets }));
  const card = screen.getAllByRole("article")[0];
  const row = card.parentElement!.parentElement!;
  Object.defineProperties(row, {
    clientWidth: { value: 400 },
    scrollWidth: { value: 1000 },
  });
  const wheel = (deltaY: number, options: WheelEventInit = {}) =>
    fireEvent.wheel(card, { cancelable: true, deltaY, ...options });
  expect(wheel(-80)).toBe(true);
  expect(wheel(80)).toBe(false);
  expect(row.scrollLeft).toBe(80);
  expect(wheel(-2, { deltaMode: 1 })).toBe(false);
  expect(row.scrollLeft).toBe(48);
  expect(wheel(1, { deltaMode: 2 })).toBe(false);
  expect(row.scrollLeft).toBe(448);
  expect(wheel(300)).toBe(false);
  expect(row.scrollLeft).toBe(600);
  expect(wheel(80)).toBe(true);
  expect(wheel(-800)).toBe(false);
  expect(row.scrollLeft).toBe(0);
  expect(wheel(-80)).toBe(true);

  expect(wheel(3, { deltaX: 30 })).toBe(true);
  expect(wheel(30, { ctrlKey: true })).toBe(true);
  expect(wheel(30, { shiftKey: true })).toBe(true);
  expect(wheel(30, { cancelable: false })).toBe(true);
  expect(row.scrollLeft).toBe(0);
});
