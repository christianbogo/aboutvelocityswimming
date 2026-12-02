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
import Nemeses from "@/components/collection/Nemeses";
import type { AthleteComparisons } from "@/features/swimming/domain/athlete-comparisons";

const read = vi.fn();
let intersect: (visible: boolean) => void;
const disconnect = vi.fn();
const match = {
  athleteId: "avery",
  name: "Avery Swimmer",
  qualityScore: 92,
  sharedEvents: 2,
  averageGapPercent: 1.25,
  closestEvent: {
    event: "100_FR",
    course: "SCY" as const,
    yourTime: 60000,
    theirTime: 60100,
  },
};
const comparisons: AthleteComparisons = {
  athleteId: "taylor",
  course: "ALL",
  status: "ready",
  updatedAt: "2026-12-01T10:00:00Z",
  topEvents: [{ event: "100_FR", course: "SCY" }, { event: "100_BK", course: "LCM" }],
  nemeses: [match],
};
function response(data: AthleteComparisons = comparisons) {
  return { ok: true, json: async () => data };
}
const page = (athleteId = "taylor", course: "ALL" | "SCY" = "ALL") =>
  createElement(Nemeses, { athleteId, course });

beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset().mockResolvedValue(response());
  disconnect.mockReset();
  vi.stubGlobal("fetch", read);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = (isIntersecting: boolean) =>
          callback(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("defers comparisons until their section approaches the viewport", async () => {
  const screen = render(page());
  expect(read).not.toHaveBeenCalled();
  await act(async () => intersect(true));
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0][0]).toBe(
    "/api/times/comparisons?athlete=taylor&course=ALL",
  );
  expect(read.mock.calls[0][1].cache).toBe("no-store");
  const ranking = within(screen.getByRole("region", { name: "Nemeses" }));
  expect(ranking.getByText(/100 Freestyle SCY · 100 Backstroke LCM/)).toBeTruthy();
  const link = ranking.getByRole("link", {
    name: "View Avery Swimmer’s times",
  });
  const url = new URL(link.getAttribute("href")!, "https://local.invalid");
  expect(url.searchParams.get("myAthlete")).toBe("avery");
  expect(JSON.parse(url.searchParams.get("myFilters")!).course).toBe("ALL");
  expect(ranking.getByText(/1.3% apart across 2 shared events/)).toBeTruthy();
  expect(ranking.getByLabelText("Nemesis score 92 out of 100")).toBeTruthy();
  expect(ranking.getByText("1:00.00")).toBeTruthy();
});

it("shows the five highest-ranked nemeses in the order supplied by the database", async () => {
  const matches = Array.from({ length: 6 }, (_, index) => ({
    ...match, athleteId: String(index), name: `Rival ${index + 1}`, qualityScore: 95 - index,
  }));
  read.mockResolvedValue(response({ ...comparisons, nemeses: matches }));
  const screen = render(page());
  await act(async () => intersect(true));
  const items = screen.getAllByRole("listitem");
  expect(items).toHaveLength(5);
  items.forEach((item, i) => {
    expect(within(item).getByText(`#${i + 1}`)).toBeTruthy();
    expect(within(item).getByText(`Rival ${i + 1}`)).toBeTruthy();
    expect(within(item).getByRole("link", { name: `View Rival ${i + 1}’s times` })).toBeTruthy();
  });
});

it("aborts old selections and never displays their late results", async () => {
  let finish: (result: ReturnType<typeof response>) => void = () => {};
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const screen = render(page());
  await act(async () => intersect(true));
  const signal = read.mock.calls[0][1].signal as AbortSignal;
  read.mockResolvedValue(
    response({
      ...comparisons,
      athleteId: "casey",
      course: "SCY",
      topEvents: comparisons.topEvents,
      nemeses: [],
    }),
  );
  await act(async () => screen.rerender(page("casey", "SCY")));
  expect(signal.aborted).toBe(true);
  await act(async () => intersect(true));
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
  await act(async () => finish(response()));
  expect(screen.getByText(/No nemeses found/)).toBeTruthy();
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
  screen.unmount();
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect((read.mock.calls[1][1].signal as AbortSignal).aborted).toBe(true);
});

it("polls cold saved results slowly, pauses offscreen, and resumes on return", async () => {
  read.mockResolvedValue(
    response({
      ...comparisons,
      status: "pending",
      updatedAt: null,
      topEvents: comparisons.topEvents,
      nemeses: [],
    }),
  );
  const screen = render(page());
  await act(async () => intersect(true));
  expect(screen.getByText(/Preparing nemesis rankings/)).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(59999));
  expect(read).toHaveBeenCalledOnce();
  read.mockResolvedValue(response());
  await act(async () => vi.advanceTimersByTime(1));
  expect(read).toHaveBeenCalledTimes(2);
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(1);
  await act(async () => intersect(false));
  await act(async () => vi.advanceTimersByTime(600000));
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => intersect(true));
  expect(read).toHaveBeenCalledTimes(3);
});

it("does not reuse an old athlete response when switching away and back", async () => {
  const screen = render(page());
  await act(async () => intersect(true));
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(1);
  read.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => screen.rerender(page("casey")));
  await act(async () => intersect(true));
  await act(async () => screen.rerender(page()));
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
  await act(async () => intersect(true));
  expect(read).toHaveBeenCalledTimes(3);
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(1);
});

it("clears invalidated results before rereading and isolates errors with retry", async () => {
  const screen = render(page());
  await act(async () => intersect(true));
  let finish: (result: ReturnType<typeof response>) => void = () => {};
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => window.dispatchEvent(new Event("ies-times-changed")));
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
  await act(async () => finish({ ok: false, json: async () => comparisons }));
  expect(screen.getByText(/We couldn’t load the nemesis rankings/)).toBeTruthy();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Try again" })),
  );
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(1);
});

it("does no requests in hidden tabs and rechecks eligibility when visible", async () => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  const screen = render(page());
  await act(async () => intersect(true));
  expect(read).not.toHaveBeenCalled();
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(read).toHaveBeenCalledOnce();
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => vi.advanceTimersByTime(600000));
  expect(read).toHaveBeenCalledOnce();
  screen.unmount();
});

it("contains malformed comparison responses inside the optional section", async () => {
  read.mockResolvedValue({
    ok: true,
    json: async () => ({
      ...comparisons,
      nemeses: [{ ...match, qualityScore: 101 }],
    }),
  });
  const screen = render(page());
  await act(async () => intersect(true));
  expect(screen.getByText(/We couldn’t load the nemesis rankings/)).toBeTruthy();
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
});
