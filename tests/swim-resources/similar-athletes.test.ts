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
import SimilarAthletes from "@/components/collection/SimilarAthletes";
import type { AthleteComparisons } from "@/features/swimming/domain/athlete-comparisons";

const read = vi.fn();
let intersect: (visible: boolean) => void;
const disconnect = vi.fn();
const match = {
  athleteId: "avery",
  name: "Avery Swimmer",
  ageGroup: "13-14",
  sharedEvents: 4,
  averageGapPercent: 1.25,
  sharedMeets: 3,
  sharedRaces: 6,
  wins: 3,
  losses: 2,
  ties: 1,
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
  windowStart: "2024-12-01",
  windowEnd: "2026-12-01",
  similar: [match],
  nemeses: [match],
};
function response(data: AthleteComparisons = comparisons) {
  return { ok: true, json: async () => data };
}
const page = (athleteId = "taylor", course: "ALL" | "SCY" = "ALL") =>
  createElement(SimilarAthletes, { athleteId, course });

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
  const similar = within(
    screen.getByRole("region", { name: "Similar athletes" }),
  );
  expect(similar.getByText("1.3% apart")).toBeTruthy();
  const link = similar.getByRole("link", {
    name: "View Avery Swimmer’s times",
  });
  const url = new URL(link.getAttribute("href")!, "https://local.invalid");
  expect(url.searchParams.get("myAthlete")).toBe("avery");
  expect(JSON.parse(url.searchParams.get("myFilters")!).course).toBe("ALL");
  expect(
    within(screen.getByRole("region", { name: "Nemeses" })).getByText(
      /You: 3 wins · 2 losses · 1 tie/,
    ),
  ).toBeTruthy();
  expect(screen.getAllByText("1:00.00")).toHaveLength(2);
  expect(
    screen.getByText(/regardless of the best-times date filter/),
  ).toBeTruthy();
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
      similar: [],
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
  expect(screen.getByText(/No close matches yet/)).toBeTruthy();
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
      similar: [],
      nemeses: [],
    }),
  );
  const screen = render(page());
  await act(async () => intersect(true));
  expect(screen.getByText(/Preparing comparisons/)).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(59999));
  expect(read).toHaveBeenCalledOnce();
  read.mockResolvedValue(response());
  await act(async () => vi.advanceTimersByTime(1));
  expect(read).toHaveBeenCalledTimes(2);
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(2);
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
  ).toHaveLength(2);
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
  ).toHaveLength(2);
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
  expect(screen.getByText(/We couldn’t load athlete comparisons/)).toBeTruthy();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Try again" })),
  );
  expect(
    screen.getAllByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toHaveLength(2);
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
      similar: [{ ...match, averageGapPercent: "1.2" }],
    }),
  });
  const screen = render(page());
  await act(async () => intersect(true));
  expect(screen.getByText(/We couldn’t load athlete comparisons/)).toBeTruthy();
  expect(
    screen.queryByRole("link", { name: "View Avery Swimmer’s times" }),
  ).toBeNull();
});
