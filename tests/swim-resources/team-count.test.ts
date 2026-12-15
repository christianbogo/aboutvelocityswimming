// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Hero from "@/components/Hero";
import TeamGoalDetails from "@/components/collection/TeamGoalDetails";

let enter: () => void;
const motion = Object.assign(new EventTarget(), { matches: false });
const disconnect = vi.fn();
const progress = {
  seasonStart: "2026-09-01",
  asOf: "2026-12-14",
  counts: { B: 1200, BB: 100 },
};

function showRanks() {
  const view = render(createElement(TeamGoalDetails, { progress }));
  const bar = screen.getByRole("progressbar");
  const fill = bar.firstElementChild as HTMLElement;
  const digits = view.container.querySelectorAll("strong [aria-hidden]");
  return { ...view, bar, fill, digits };
}

beforeEach(() => {
  vi.useFakeTimers();
  motion.matches = false;
  disconnect.mockClear();
  vi.stubGlobal("matchMedia", () => motion);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, window.innerHeight + 100, 50, 30),
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        enter = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect = disconnect;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("fills the bar and counts all ranks together once while preserving accessible values", () => {
  const { bar, fill, digits, rerender } = showRanks();
  vi.advanceTimersByTime(2000);
  expect(fill.style.transform).toBe("scaleX(0)");
  expect(digits[0].textContent).toBe("0");
  enter();
  expect(disconnect).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(300);
  const fraction = Number(fill.style.transform.match(/scaleX\((.*)\)/)?.[1]);
  expect(fraction).toBeGreaterThan(0);
  expect(fraction).toBeLessThan(1);
  for (const [index, value] of [1400, 1200, 100].entries()) {
    expect(digits[index].textContent).toBe(
      Math.round(value * fraction).toLocaleString("en-US"),
    );
  }
  expect(bar.getAttribute("aria-valuenow")).toBe("1400");
  expect(digits[0].nextElementSibling?.textContent).toBe("1,400");
  vi.advanceTimersByTime(1000);
  expect(fill.style.transform).toBe("");
  expect(digits[0].parentElement?.textContent).toBe("1,400");
  rerender(
    createElement(TeamGoalDetails, {
      progress: { ...progress, counts: { B: 1450 } },
    }),
  );
  expect(digits[0].parentElement?.textContent).toBe("1,450");
  expect(fill.style.transform).toBe("");
});

it("skips motion when requested and finishes immediately on a preference change", () => {
  motion.matches = true;
  const reduced = showRanks();
  expect(reduced.fill.style.transform).toBe("");
  expect(reduced.digits[0].parentElement?.textContent).toBe("1,400");
  reduced.unmount();
  motion.matches = false;
  const { fill, digits } = showRanks();
  enter();
  vi.advanceTimersByTime(200);
  motion.matches = true;
  motion.dispatchEvent(new Event("change"));
  expect(fill.style.transform).toBe("");
  expect(digits[0].parentElement?.textContent).toBe("1,400");
  expect(vi.getTimerCount()).toBe(0);
});

it("leaves already visible counts and bar steady when the page hydrates", () => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(
    new DOMRect(0, 50, 50, 30),
  );
  const { fill, digits } = showRanks();
  expect(digits[0].parentElement?.textContent).toBe("1,400");
  expect(fill.style.transform).toBe("");
});

it("smoothly scrolls and moves focus to the ranks while preserving native link behavior for modified clicks and reduced motion", () => {
  showRanks();
  render(createElement(Hero, { home: true, progress }));
  const link = screen.getByRole("link", { name: /View team points by rank/ });
  const section = screen.getByRole("region", { name: "Team progress" });
  section.scrollIntoView = vi.fn();
  const history = vi
    .spyOn(window.history, "pushState")
    .mockImplementation(() => {});
  fireEvent.click(link, { ctrlKey: true });
  motion.matches = true;
  fireEvent.click(link);
  expect(section.scrollIntoView).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
  motion.matches = false;
  fireEvent.click(link);
  expect(history).toHaveBeenCalledWith(null, "", "#team-progress");
  expect(document.activeElement).toBe(section);
  expect(section.scrollIntoView).toHaveBeenCalledWith({
    behavior: "smooth",
    block: "start",
  });
});
