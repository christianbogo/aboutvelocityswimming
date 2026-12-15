// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SwimHistory from "@/components/collection/SwimHistory";
import type { Race } from "@/features/swimming/domain/times";

const mocks = vi.hoisted(() => ({ times: vi.fn(), retry: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/collection/use-times", () => ({
  useTimes: mocks.times,
  useDebouncedSearch: (value: string) => value,
}));

const race: Race = {
  id: "latest",
  athleteId: "avery",
  event: "100_FR",
  course: "SCY",
  time: 65000,
  date: "2026-05-11",
  ageAtSwim: 14,
  gender: "F",
  status: "OK",
  round: "F",
  team: "velocity-swimming",
  official: true,
  relay: false,
  meetId: "spring",
  meet: "Spring Invitational",
};
const races = [
  race,
  { ...race, id: "prelim", date: "2026-05-10", time: 62000, round: "P" },
  {
    ...race,
    id: "winter",
    date: "2026-01-10",
    time: 60000,
    meetId: "winter",
    meet: "Winter Open",
  },
];
const page = (course = "SCY") =>
  createElement(SwimHistory, {
    athleteId: "avery",
    athleteName: "Avery Swimmer",
    course,
  });
function result(rows = races, total = rows.length) {
  return {
    data: { rows: rows.map((race) => ({ race })), total },
    loading: false,
    error: "",
    retry: mocks.retry,
  };
}
function currentQuery() {
  const url = mocks.times.mock.lastCall?.[0];
  return new URL(url, "https://example.test").searchParams;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/tools/my-times?myView=history");
  mocks.times.mockReturnValue(result());
});
afterEach(cleanup);

it("keeps every performance in an event, including slower swims, and never displays 25s", () => {
  mocks.times.mockReturnValue(
    result([...races, { ...race, id: "short", event: "25_FR", time: 15000 }]),
  );
  const screen = render(page());
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.getByText("1:05.00")).toBeTruthy();
  expect(screen.getByText("1:02.00")).toBeTruthy();
  expect(screen.getByText("1:00.00")).toBeTruthy();
  expect(screen.queryByText("25 Freestyle")).toBeNull();
  expect(screen.queryByRole("option", { name: "25 Freestyle" })).toBeNull();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Group by: Meet" })).toBeTruthy();
  expect(currentQuery().get("view")).toBe("history");
  expect(currentQuery().get("athleteId")).toBe("avery");
});

it("groups a meet across dates and preserves date order through shared URLs", () => {
  const screen = render(page());
  const meet = screen.getByRole("region", { name: "Spring Invitational" });
  expect(within(meet).getAllByRole("listitem")).toHaveLength(2);
  expect(within(meet).getByText("May 11, 2026")).toBeTruthy();
  expect(within(meet).getByText("May 10, 2026")).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Order: Newest first" }));
  fireEvent.click(
    within(screen.getByRole("group", { name: "Order options" })).getByRole(
      "button",
      { name: "Oldest first" },
    ),
  );
  screen.rerender(page());
  expect(currentQuery().get("sort")).toBe("oldest");
  screen.unmount();
  const restored = render(page());
  expect(restored.getByRole("button", { name: "Group by: Meet" })).toBeTruthy();
  expect(
    restored.getByRole("button", { name: "Order: Oldest first" }),
  ).toBeTruthy();
});

it("identifies college performances separately from other races in the same meet", () => {
  mocks.times.mockReturnValue(
    result([
      race,
      {
        ...race,
        id: "school",
        team: "college-example",
        resultOrigin: "college",
        teamName: "Example University",
        datePrecision: "meet",
        meetEndDate: "2026-05-13",
        collegeSource: "https://example.edu/results.pdf#page=3",
        ageAtSwim: null,
      },
    ]),
  );
  const screen = render(page());
  const [club, college] = screen.getAllByRole("listitem");
  expect(club.textContent).not.toContain("College");
  expect(college.textContent).toContain("College · Example University");
  expect(college.textContent).toContain("Age unavailable");
  expect(college.textContent).toMatch(/May 11.*13, 2026/);
  expect(college.querySelector("time")).toBeNull();
  expect(
    within(college)
      .getByRole("link", { name: /College · Example University/ })
      .getAttribute("href"),
  ).toBe("https://example.edu/results.pdf#page=3");
  fireEvent.click(screen.getByRole("button", { name: "Group by: Meet" }));
  fireEvent.click(screen.getByRole("button", { name: "Date" }));
  screen.rerender(page());
  expect(screen.getByRole("heading", { name: "May 11, 2026" })).toBeTruthy();
  const range = screen.getByRole("region", { name: /May 11.*13, 2026/ });
  expect(within(range).getAllByRole("listitem")).toHaveLength(1);
  expect(within(range).getByRole("link")).toBeTruthy();
});

it("shows every course and their event options when All courses is selected", () => {
  mocks.times.mockReturnValue(result([
    race,
    { ...race, id: "lcm", course: "LCM", event: "400_FR" },
    { ...race, id: "scm", course: "SCM" },
  ]));
  const screen = render(page("ALL"));
  expect(currentQuery().get("course")).toBe("ALL");
  expect(screen.getByRole("option", { name: "400 Freestyle" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "500 Freestyle" })).toBeTruthy();
  for (const course of ["SCY", "LCM", "SCM"])
    expect(screen.getByText(course)).toBeTruthy();
  expect(screen.queryByRole("option", { name: "25 Freestyle" })).toBeNull();
});

it("preserves older shared filters without meetSearch and persists meet search", () => {
  const legacy = {
    group: "date", sort: "oldest", event: "100_FR", ageGroup: "13-14",
    startDate: "2025-01-01", endDate: "", round: "P", status: "OK", official: "official",
  };
  window.history.replaceState({}, "", `/tools/my-times?myView=history&${new URLSearchParams({ myHistory: JSON.stringify(legacy) })}`);
  mocks.times.mockReturnValue(result(races, 120));
  const screen = render(page());
  expect(screen.getByRole("button", { name: "Group by: Date" })).toBeTruthy();
  expect(currentQuery().get("event")).toBe("100_FR");
  expect(currentQuery().get("sort")).toBe("oldest");
  expect(currentQuery().get("startDate")).toBe("2025-01-01");
  expect(currentQuery().get("meetSearch")).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(currentQuery().get("offset")).toBe("50");
  fireEvent.change(screen.getByLabelText("Meet name"), { target: { value: "  Spring [A]  " } });
  screen.rerender(page());
  expect(currentQuery().get("meetSearch")).toBe("Spring [A]");
  expect(currentQuery().get("offset")).toBe("0");
  screen.unmount();
  const restored = render(page());
  expect((restored.getByLabelText("Meet name") as HTMLInputElement).value).toBe("  Spring [A]  ");
  fireEvent.click(restored.getByRole("button", { name: "Clear filters" }));
  restored.rerender(page());
  expect(currentQuery().get("meetSearch")).toBe("");
  expect(restored.getByRole("button", { name: "Group by: Date" })).toBeTruthy();
});

it("paginates all matches and resets to page one when filters change", () => {
  mocks.times.mockReturnValue(result(races, 120));
  const screen = render(page());
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(currentQuery().get("offset")).toBe("50");
  expect(screen.getByText("Page 2 of 3")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Result status"), {
    target: { value: "DQ" },
  });
  screen.rerender(page());
  expect(currentQuery().get("status")).toBe("DQ");
  expect(currentQuery().get("offset")).toBe("0");
  fireEvent.change(screen.getByLabelText("Event"), {
    target: { value: "100_FR" },
  });
  fireEvent.change(screen.getByLabelText("Age at swim"), {
    target: { value: "13-14" },
  });
  screen.rerender(page());
  expect(currentQuery().get("event")).toBe("100_FR");
  expect(currentQuery().get("ageGroup")).toBe("13-14");
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  screen.rerender(page());
  expect(currentQuery().get("status")).toBe("");
  expect(currentQuery().get("event")).toBe("");
  expect(currentQuery().get("ageGroup")).toBe("");
});

it("does not request invalid date ranges and provides a retry for read errors", () => {
  const screen = render(page());
  fireEvent.change(screen.getByLabelText("From date"), {
    target: { value: "2026-06-01" },
  });
  fireEvent.change(screen.getByLabelText("Through date"), {
    target: { value: "2026-05-01" },
  });
  screen.rerender(page());
  expect(mocks.times.mock.lastCall?.[0]).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain(
    "From date must be on or before through date",
  );
  expect(screen.queryByText("1:05.00")).toBeNull();
  fireEvent.change(screen.getByLabelText("Through date"), {
    target: { value: "2026-07-01" },
  });
  mocks.times.mockReturnValue({
    ...result(),
    data: null,
    error: "Unable to load times.",
  });
  screen.rerender(page());
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});

it("keeps pagination controls mounted during a page request", () => {
  mocks.times.mockImplementation((url: string) => {
    const offset = new URL(url, "https://example.test").searchParams.get(
      "offset",
    );
    return offset === "50"
      ? { ...result(), data: null, loading: true }
      : result(races, 120);
  });
  const screen = render(page());
  const next = screen.getByRole("button", {
    name: "Next",
  }) as HTMLButtonElement;
  next.focus();
  fireEvent.click(next);
  expect(screen.getByRole("button", { name: "Next" })).toBe(next);
  expect(next.disabled).toBe(true);
  expect(
    screen.getByRole("navigation", { name: "Swim history pages" }),
  ).toBeTruthy();
  expect(screen.getByText("Page 2 of 3")).toBeTruthy();
});

it("returns to the last available page when refreshed results shrink", () => {
  mocks.times.mockReturnValue(result(races, 120));
  const screen = render(page());
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(currentQuery().get("offset")).toBe("50");
  mocks.times.mockImplementation((url: string) => {
    const offset = new URL(url, "https://example.test").searchParams.get(
      "offset",
    );
    return offset === "50" ? result([], 3) : result(races, 3);
  });
  screen.rerender(page());
  expect(currentQuery().get("offset")).toBe("0");
  expect(screen.getByText("1–3 of 3")).toBeTruthy();
});
