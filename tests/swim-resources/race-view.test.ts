// @vitest-environment jsdom

import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RaceView from "@/components/collection/RaceView";
import type { Race } from "@/features/swimming/domain/times";

const mocks = vi.hoisted(() => ({ load: vi.fn(), includeCollege: vi.fn() }));
vi.mock("@/components/collection/IncludeCollege", () => ({
  useIncludeCollege: mocks.includeCollege,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/collection/load-times", () => ({
  loadTimes: mocks.load,
}));
const race: Race = {
  id: "first",
  athleteId: "avery",
  event: "100_FR",
  course: "SCY",
  date: "2026-01-01",
  time: 65000,
  status: "OK",
  round: "F",
  team: "velocity-swimming",
  official: true,
  relay: false,
  meetId: "spring",
  meet: "Spring Invitational",
};
const page = (course = "ALL") =>
  createElement(RaceView, {
    athleteId: "avery",
    athleteName: "Avery Swimmer",
    course,
  });
const response = (races: Race[], total = races.length) => ({
  total,
  rows: races.map((race) => ({ race })),
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.includeCollege.mockReturnValue(false);
  window.history.replaceState({}, "", "/tools/my-times?myView=race-view");
  mocks.load.mockResolvedValue(response([race]));
});
afterEach(cleanup);

it("applies the college switch to every history page and clears college results when disabled", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myRaceEvent=100_FR");
  const school: Race = {
    ...race,
    id: "college-race",
    team: "college-example",
    teamName: "Example University",
    resultOrigin: "college",
    date: "2026-02-01",
    datePrecision: "meet",
    meetEndDate: "2026-02-03",
    time: 59000,
  };
  mocks.load
    .mockResolvedValueOnce(response([race]))
    .mockResolvedValueOnce(response([race], 2))
    .mockResolvedValueOnce(response([school], 2));
  const screen = render(page());
  await screen.findByRole("table");
  expect(mocks.load.mock.calls[0][0]).not.toContain("includeCollege");
  mocks.includeCollege.mockReturnValue(true);
  screen.rerender(page());
  expect(screen.queryByRole("table")).toBeNull();
  const table = await screen.findByRole("table");
  expect(within(table).getByText("College · Example University")).toBeTruthy();
  expect(within(table).getByText(/Feb 1.*3, 2026/)).toBeTruthy();
  expect(screen.getByText("Latest meet’s best")).toBeTruthy();
  expect(screen.container.textContent).not.toContain("Feb 1, 2026");
  expect(
    screen.getByRole("button", {
      name: /59.00, Feb 1.*3, 2026.*Example University/,
    }),
  ).toBeTruthy();
  expect(
    mocks.load.mock.calls.slice(1).map(([url]) => {
      const params = new URL(url, window.location.origin).searchParams;
      return [params.get("includeCollege"), params.get("offset")];
    }),
  ).toEqual([
    ["true", "0"],
    ["true", "1"],
  ]);
  mocks.includeCollege.mockReturnValue(false);
  screen.rerender(page());
  expect(screen.container.textContent).not.toContain("Example University");
  await screen.findByRole("table");
  expect(mocks.load.mock.lastCall?.[0]).not.toContain("includeCollege");
});

it("requires an event before loading, then preserves the event in the URL", async () => {
  const screen = render(page());
  expect(mocks.load).not.toHaveBeenCalled();
  expect(
    screen.getByRole("heading", { name: "Follow a race over time" }),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Event: Choose an event" }),
  );
  expect(screen.queryByRole("button", { name: "25 Freestyle" })).toBeNull();
  fireEvent.click(
    within(screen.getByRole("group", { name: "Event options" })).getByRole(
      "button",
      { name: "100 Freestyle" },
    ),
  );
  screen.rerender(page());
  await screen.findByRole("region", {
    name: "Short Course Yards race progress",
  });
  expect(new URLSearchParams(window.location.search).get("myRaceEvent")).toBe(
    "100_FR",
  );
  expect(mocks.load).toHaveBeenCalledOnce();
});

it("separates courses, excludes DQ times from graphs, and retains every result in tables", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myRaceEvent=100_FR");
  mocks.load.mockResolvedValue(
    response([
      race,
      { ...race, id: "dq", time: 10000, status: "DQ" },
      { ...race, id: "long", course: "LCM", time: 80000 },
    ]),
  );
  const screen = render(page());
  const scy = await screen.findByRole("region", {
    name: "Short Course Yards race progress",
  });
  const lcm = screen.getByRole("region", {
    name: "Long Course Meters race progress",
  });
  expect(within(scy).getAllByRole("row")).toHaveLength(3);
  expect(within(scy).getByText("DQ")).toBeTruthy();
  expect(
    within(scy).getAllByRole("button", { name: /1:05.00, Jan/ }),
  ).toHaveLength(1);
  expect(
    within(lcm).getAllByRole("button", { name: /1:20.00, Jan/ }),
  ).toHaveLength(1);
  expect(within(scy).queryByText("1:20.00")).toBeNull();
});

it("shows loading progress instead of charts until every history page arrives", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myRaceEvent=100_FR");
  let finish: (value: ReturnType<typeof response>) => void = () => {};
  const firstPage = Array.from({ length: 100 }, (_, i) => ({
    ...race,
    id: `race-${i}`,
  }));
  mocks.load
    .mockResolvedValueOnce(response(firstPage, 101))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const screen = render(page());
  await screen.findByText("Loaded 100 of 101 performances…");
  expect(
    screen.queryByRole("region", { name: "Short Course Yards race progress" }),
  ).toBeNull();
  await act(async () => finish(response([{ ...race, id: "last" }], 101)));
  await screen.findByText(
    "101 performances loaded · Each course is shown separately",
  );
  expect(screen.getAllByRole("button", { name: /1:05.00, Jan/ })).toHaveLength(
    101,
  );
  const chart = screen.getByRole("group", {
    name: "Time & personal-best progression",
  });
  expect(chart.querySelectorAll('circle[tabindex="0"]')).toHaveLength(1);
  const active = chart.querySelector<SVGCircleElement>('circle[tabindex="0"]')!;
  fireEvent.keyDown(active, { key: "ArrowLeft" });
  expect(chart.querySelectorAll('circle[tabindex="0"]')).toHaveLength(1);
  expect(chart.querySelector('circle[tabindex="0"]')).not.toBe(active);
});

it("isolates an event change from an earlier request and offers retry after failure", async () => {
  window.history.replaceState({}, "", "/tools/my-times?myRaceEvent=100_FR");
  let oldSignal: AbortSignal | undefined;
  mocks.load
    .mockImplementationOnce((_url: string, signal: AbortSignal) => {
      oldSignal = signal;
      return new Promise(() => {});
    })
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce(response([{ ...race, event: "100_BK" }]));
  const screen = render(page());
  fireEvent.click(screen.getByRole("button", { name: "Event: 100 Freestyle" }));
  fireEvent.click(
    within(screen.getByRole("group", { name: "Event options" })).getByRole(
      "button",
      { name: "100 Backstroke" },
    ),
  );
  screen.rerender(page());
  expect(oldSignal?.aborted).toBe(true);
  await screen.findByRole("alert");
  expect(
    screen.queryByRole("region", { name: "Short Course Yards race progress" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("region", {
    name: "Short Course Yards race progress",
  });
  expect(
    screen.getByRole("button", { name: "Event: 100 Backstroke" }),
  ).toBeTruthy();
});
