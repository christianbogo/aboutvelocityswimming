// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import SeasonTrends from "@/components/collection/SeasonTrends";
import type { TeamData } from "@/components/collection/team-data";
import { sets, swim } from "./team-fixtures";

afterEach(cleanup);

const season: TeamData = {
  asOf: "2026-11-27",
  seasonStart: "2026-09-01",
  roster: [
    { id: "a", name: "Alex", group: "Prep", athleteId: "one" },
    { id: "b", name: "Bailey", group: "Juniors", athleteId: "two" },
  ],
  seasonSwims: [
    swim("first", 95000, { date: "2026-10-01", meet: "October Open" }),
    swim("upgrade", 85000, { meet: "Fall Invite" }),
    swim("new", 75000, { athleteId: "two", meet: "Autumn Classic" }),
  ],
  bests: [],
  meets: [],
  meet: null,
  before: [],
  swims: [],
};

it("shows the opening meet without needing a slider when the season has only one day", () => {
  const data = {
    ...season,
    seasonStart: season.asOf,
    seasonSwims: [swim("open", 95000, { date: season.asOf, meet: "Opener" })],
  };
  render(createElement(SeasonTrends, { data, sets }));
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByText(/Opener/)).toBeTruthy();
});

it("previews every contributing meet without seeking and lets taps and date controls select a gain", () => {
  const { container } = render(
    createElement(SeasonTrends, { data: season, sets }),
  );
  const gain = container.querySelector('[data-meet-gain="2026-11-01"]')!;
  const slider = screen.getByRole<HTMLInputElement>("slider", {
    name: "Season date",
  });
  const tooltip = () => screen.getByRole("tooltip").textContent;

  fireEvent.mouseEnter(gain);
  expect(tooltip()).toContain("+6 points");
  expect(tooltip()).toContain("Autumn Classic");
  expect(tooltip()).toContain("Fall Invite");
  expect(slider.value).toBe("3");
  fireEvent.mouseLeave(gain);
  expect(screen.queryByRole("tooltip")).toBeNull();

  fireEvent.click(gain);
  expect(slider.value).toBe("2");
  expect(tooltip()).toContain("Fall Invite");
  fireEvent.change(slider, { target: { value: "1" } });
  expect(tooltip()).toContain("October Open");
  expect(slider.getAttribute("aria-describedby")).toBe(
    screen.getByRole("tooltip").id,
  );
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "1 ranked event" }));
  fireEvent.mouseEnter(gain);
  expect(tooltip()).toContain("+1 ranked event");
  expect(tooltip()).toContain("Autumn Classic");
  expect(tooltip()).not.toContain("Fall Invite");
});
