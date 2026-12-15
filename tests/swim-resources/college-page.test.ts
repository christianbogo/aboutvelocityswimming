// @vitest-environment jsdom

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useTimes } from "@/components/collection/use-times";
vi.mock("@/lib/college/results", () => ({
  getCollegeRaces: () => [{ athleteId: "test" }],
}));
vi.mock("@/components/collection/use-times", () => ({ useTimes: vi.fn() }));
import CollegePage from "@/components/collection/CollegePage";
import Page from "@/app/tools/(collection)/college/page";
import { colleges, collegeSwimmers } from "@/data/college-swimmers";

afterEach(cleanup);

it("shows sourced college swims for the selected athlete, with event and best filters", () => {
  const show = (HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement,
  ) {
    this.open = true;
  }));
  const close = (HTMLDialogElement.prototype.close = vi.fn());
  const race = {
    athleteId: "test",
    course: "SCY",
    teamName: "University",
    team: "college-test",
    date: "2025-03-01",
    meetId: "meet",
    meet: "Invitational",
    relay: false,
    status: "OK",
    official: true,
    round: "F",
    collegeSource: "https://example.org/results.pdf",
  };
  vi.mocked(useTimes).mockReturnValue({
    data: {
      expiresAt: 1,
      races: [
        { ...race, id: "fast", time: 50290, event: "100_FR" },
        { ...race, id: "slow", time: 51000, event: "100_FR", round: "P" },
        { ...race, id: "fly", time: 59000, event: "100_FL" },
      ],
    },
    error: "",
    loading: false,
    placeholderData: null,
    placeholderUrl: null,
    placeholderRowCount: undefined,
    retry: vi.fn(),
  });
  const page = render(
    createElement(CollegePage, {
      swimmers: [
        {
          name: "Swimmer",
          teams: [],
          results: { athleteId: "test", count: 3 },
        },
      ],
    }),
  );
  fireEvent.click(
    page.getByRole("button", { name: "3 college swims for Swimmer" }),
  );
  expect(show).toHaveBeenCalled();
  expect(useTimes).toHaveBeenCalledWith(
    "/api/times?view=college&athleteId=test",
  );
  expect(page.getAllByRole("article")).toHaveLength(3);
  fireEvent.click(page.getByLabelText("Bests only"));
  expect(page.getAllByRole("article")).toHaveLength(2);
  fireEvent.change(page.getByLabelText("College event"), {
    target: { value: "100_FR" },
  });
  expect(page.getByRole("article").textContent).toContain("50.29");
  expect(page.getByRole("link", { name: "Results" }).getAttribute("href")).toBe(
    race.collegeSource,
  );
  fireEvent.click(page.getByRole("button", { name: "Close college times" }));
  expect(close).toHaveBeenCalled();
});

it("keeps distinct swimmers and one sourced entry per school", () => {
  for (const field of ["name", "athleteId", "swimcloudId"] as const) {
    const values = collegeSwimmers.map((row) => row[field]).filter(Boolean);
    expect(new Set(values).size).toBe(values.length);
  }
  for (const { athleteId, swimcloudId, teams } of collegeSwimmers) {
    expect(athleteId || swimcloudId).toBeTruthy();
    expect(teams.length).toBeGreaterThan(0);
    expect(new Set(teams.map((team) => team.college)).size).toBe(teams.length);
    for (const { college, source } of teams) {
      expect(colleges[college].name).toBeTruthy();
      expect(new URL(source).protocol).toBe("https:");
    }
  }
});

it("lists one card per swimmer, keeping transfers together and club teams labeled", () => {
  const page = render(createElement(Page));
  const cards = page.getAllByRole("listitem");
  expect(cards).toHaveLength(collegeSwimmers.length);
  const tessa = page
    .getByRole("heading", { name: "Tessa Orozco" })
    .closest("li")!;
  const links = within(tessa).getAllByRole("link");
  expect(links.map((link) => link.textContent?.trim())).toEqual([
    "Loras College",
    "George Fox University",
    "Appalachian State University Club",
  ]);
  expect(links[0].getAttribute("href")).toContain("duhawks.com");
});

it("searches names, aliases and schools without hiding a transfer's other teams", () => {
  const page = render(createElement(Page));
  const search = page.getByRole("searchbox", {
    name: "Search by swimmer or school",
  });
  const filter = (value: string) =>
    fireEvent.change(search, { target: { value } });
  filter("  FLORIDA institute  ");
  expect(page.getByRole("heading", { name: "Rae Ann Dressel" })).toBeTruthy();
  expect(page.getByRole("link", { name: "Cal State East Bay" })).toBeTruthy();
  expect(page.queryByText("Brooklyn Dressel")).toBeNull();
  filter("Hyde");
  expect(page.getByText("Audrey Parrish")).toBeTruthy();
  filter("nobody matches this");
  expect(page.queryAllByRole("listitem")).toHaveLength(0);
  expect(page.getByText(/No matches/)).toBeTruthy();
  filter("");
  expect(page.getAllByRole("listitem")).toHaveLength(collegeSwimmers.length);
});
