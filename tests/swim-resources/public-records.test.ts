// @vitest-environment jsdom
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PublicRecords from "@/components/PublicRecords";
import type { PublicRecordsData } from "@/lib/records/types";
import type { Race } from "@/features/swimming/domain/times";

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSearchParams: () => {
      const search = useSyncExternalStore(
        (notify) => {
          window.addEventListener("records-test-url", notify);
          window.addEventListener("popstate", notify);
          return () => {
            window.removeEventListener("records-test-url", notify);
            window.removeEventListener("popstate", notify);
          };
        },
        () => window.location.search,
        () => window.location.search,
      );
      return new URLSearchParams(search);
    },
  };
});

const club: Race = {
  id: "club-record",
  athleteId: "club-athlete",
  athleteName: "Club Holder",
  date: "2026-01-10",
  course: "SCY",
  event: "100_FR",
  time: 60000,
  status: "OK",
  round: "F",
  team: "velocity-swimming",
  gender: "F",
  ageAtSwim: 13,
  official: true,
  relay: false,
  meetId: "meet",
  meet: "Meet",
};
const masters: Race = {
  ...club,
  id: "masters-record",
  athleteId: "masters-athlete",
  athleteName: "Masters Holder",
  team: "velocity-masters",
  ageAtSwim: 29,
  course: "SCM",
};
const relay: Race = {
  ...masters,
  id: "masters-relay",
  event: "200_FR-R",
  relay: true,
  gender: "X",
  relayAgeGroup: "120-159",
  members: [{ leg: 1, name: "Relay Teammate" }],
};
const fasterUnused: Race = {
  ...club,
  id: "unused-record",
  athleteName: "Unused Faster Swim",
  time: 50000,
};
const board: PublicRecordsData = {
  mastersWenatchee: null,
  mastersAll: {
    races: [masters, relay],
    records: {
      "SCM:25-29:100_FR:F": [masters.id],
      "SCM:120-159:200_FR-R:X": [relay.id],
    },
    recordsUpdatedAt: "2026-12-10T12:00:00Z",
    hallOfFame: {
      women: [
        { id: "wenatchee-athlete", name: "Wenatchee Holder", records: 15, individual: 13, relays: 2, rank: 1 },
        { id: "masters-athlete", name: "Masters Holder", records: 3, individual: 2, relays: 1, rank: 2 },
      ],
      men: [{ id: "wenatchee-man", name: "Wenatchee Men Leader", records: 12, individual: 11, relays: 1, rank: 1 }],
      unassignedRelayAppearances: 0,
    },
  },
  club: {
    races: [club, masters, fasterUnused],
    records: { "SCY:13-14:100_FR:F": [club.id, masters.id] },
    recordsUpdatedAt: "2026-12-10T12:00:00Z",
    hallOfFame: {
      women: [{ id: "club-athlete", name: "Club Holder", records: 12, individual: 10, relays: 2, rank: 1 }],
      men: [{ id: "club-man", name: "Club Men Leader", records: 7, individual: 4, relays: 3, rank: 1 }],
      unassignedRelayAppearances: 0,
    },
  },
  masters: {
    races: [masters, relay, club],
    records: {
      "SCM:25-29:100_FR:F": [masters.id, club.id],
      "SCM:120-159:200_FR-R:X": [relay.id],
    },
    recordsUpdatedAt: "2026-12-10T12:00:00Z",
    hallOfFame: {
      women: [{ id: "masters-athlete", name: "Masters Holder", records: 8, individual: 6, relays: 2, rank: 1 }],
      men: [{ id: "masters-man", name: "Masters Men Leader", records: 10, individual: 9, relays: 1, rank: 1 }],
      unassignedRelayAppearances: 0,
    },
  },
};

beforeEach(() => {
  window.history.replaceState(null, "", "/records");
  // Next integrates native history writes with useSearchParams. Model that
  // integration here; real browser Back/Forward is covered by the smoke check.
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => {
      original(...args);
      window.dispatchEvent(new Event("records-test-url"));
    });
  }
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function filter(view: ReturnType<typeof render>, label: string) {
  return view.getByRole("button", { name: new RegExp(`^${label}: `) });
}

function choose(view: ReturnType<typeof render>, label: string, option: string) {
  fireEvent.click(filter(view, label));
  fireEvent.click(
    within(view.getByRole("group", { name: `${label} options` })).getByRole(
      "button",
      { name: option },
    ),
  );
  expect(view.queryByRole("group", { name: `${label} options` })).toBeNull();
}

it("opens public records at USA Swimming/SCY and renders only server-selected holders", () => {
  localStorage.setItem(
    "velocity:times:records-selection:v1",
    JSON.stringify({ course: "LCM", ageGroup: "8&U" }),
  );
  const view = render(createElement(PublicRecords, { records: board }));
  expect(view.getByRole("region", { name: "Records filters" })).toBeTruthy();
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: USA Swimming");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: SCY");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 13–14");
  expect(filter(view, "Record type").getAttribute("aria-label")).toBe("Record type: All records");
  expect(filter(view, "Record type").hasAttribute("disabled")).toBe(true);
  const course = filter(view, "Course");
  fireEvent.keyDown(course, { key: "ArrowDown" });
  expect(course.getAttribute("aria-expanded")).toBe("true");
  const options = view.getByRole("group", { name: "Course options" });
  expect(within(options).getByRole("button", { name: "Short course yards" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(options, { key: "Escape" });
  expect(course.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(course);
  expect(view.getAllByText("Club Holder").length).toBeGreaterThan(0);
  expect(view.queryByText("Masters Holder")).toBeNull();
  expect(view.queryByText("Unused Faster Swim")).toBeNull();
  expect(view.queryByRole("button", { name: /rankings/ })).toBeNull();
  expect(view.queryByRole("button", { name: "Render all records" })).toBeNull();
  expect(view.queryByRole("combobox")).toBeNull();
  expect(view.queryByRole("heading", { name: "Team records" })).toBeNull();
  expect(view.queryByText("Celebrating the swims that set the standard.")).toBeNull();
  expect(view.queryByText("A dash means no record is available for that event.")).toBeNull();
  expect(view.queryAllByRole("link")).toHaveLength(0);
});

it("switches all public filters locally and validates Masters relay ages across courses", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const view = render(createElement(PublicRecords, { records: board }));
  choose(view, "Course", "Long course meters");
  choose(view, "Age group", "11–12");
  choose(view, "View", "US Masters");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: SCY");
  choose(view, "Course", "Short course meters");
  choose(view, "Age group", "25-29");
  expect(view.getAllByText("Masters Holder").length).toBeGreaterThan(0);
  expect(view.queryByText("Club Holder")).toBeNull();
  choose(view, "Record type", "Mixed relays");
  expect(filter(view, "Relay age group").getAttribute("aria-label")).toBe("Relay age group: 72-99");
  choose(view, "Relay age group", "120-159");
  expect(view.getByTitle("Relay Teammate")).toBeTruthy();
  expect(
    within(view.getByRole("table")).getByRole("columnheader", {
      name: "Mixed",
    }),
  ).toBeTruthy();
  choose(view, "Course", "Short course yards");
  expect(filter(view, "Relay age group").getAttribute("aria-label")).toBe("Relay age group: 18+");
  choose(view, "Record type", "Individual");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 18-24");
  choose(view, "View", "USA Swimming");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: LCM");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 11–12");
  expect(fetch).not.toHaveBeenCalled();
});

it("switches Open and age-group records and Hall of Fame locally without changing Masters", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const college: Race = {
    ...club, id: "college-record", athleteId: "college-athlete", athleteName: "College Holder",
    team: "college-test", teamName: "Test College", time: 49000, resultOrigin: "college",
  };
  const data: PublicRecordsData = {
    ...board,
    club: {
      ...board.club!,
      records: { "SCY:19&O:100_FR:F": [club.id], "SCY:Open:100_FR:F": [club.id] },
      college: {
        races: [college],
        records: { "SCY:19&O:100_FR:F": [college.id], "SCY:Open:100_FR:F": [college.id] },
        hallOfFame: {
          ...board.club!.hallOfFame,
          women: [{ id: college.athleteId, name: "College Holder", individual: 1, relays: 0, rank: 1, records: 1 }],
        },
      },
    },
  };
  // Keep the standard club page server-rendered, and defer only a category
  // whose winners depend on the preference saved in this browser.
  expect(renderToString(createElement(PublicRecords, { records: data }))).toContain("data-public-records");
  window.history.replaceState(null, "", "/records?view=club&age=Open");
  const html = renderToString(createElement(PublicRecords, { records: data }));
  expect(html).toContain('data-loading-skeleton="public-records"');
  expect(html).not.toContain("Club Holder");
  const view = render(createElement(PublicRecords, { records: data }));
  const toggle = () => view.getByRole("switch", { name: "Include College" });
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: Open");
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  expect(view.getByText("Club Holder")).toBeTruthy();
  expect(view.queryByText("College · Test College")).toBeNull();
  fireEvent.click(toggle());
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect(view.getByText("College · Test College")).toBeTruthy();
  expect(view.queryByText("Club Holder")).toBeNull();
  choose(view, "Age group", "19 & over");
  expect(view.getByText("College Holder")).toBeTruthy();
  choose(view, "View", "US Masters");
  expect(view.queryByRole("switch")).toBeNull();
  choose(view, "Course", "Short course meters");
  choose(view, "Age group", "25-29");
  expect(view.getByText("Masters Holder")).toBeTruthy();
  expect(view.queryByText("College · Test College")).toBeNull();
  choose(view, "View", "Hall of Fame");
  expect(view.getByText("College Holder")).toBeTruthy();
  expect(view.getByText("Wenatchee Holder")).toBeTruthy();
  fireEvent.click(toggle());
  expect(view.queryByText("College Holder")).toBeNull();
  expect(view.getByText("Club Holder")).toBeTruthy();
  expect(view.getByText("Wenatchee Holder")).toBeTruthy();
  choose(view, "View", "USA Swimming");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 19 & over");
  expect(view.getByText("Club Holder")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it("opens the Masters destination from a legacy bookmark", () => {
  window.history.replaceState(null, "", "/records?team=masters");
  const view = render(createElement(PublicRecords, { records: board }));
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: US Masters");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 18-24");
  expect(filter(view, "Masters group").getAttribute("aria-label")).toBe("Masters group: VS Masters");
});

it("switches Masters groups without cross-group holders, preserves URLs and keeps failed groups escapable", () => {
  const wenatchee: Race = { ...masters, id: "wenatchee-record", athleteId: "wenatchee-athlete", athleteName: "Wenatchee Holder", team: "wenatchee-valley-masters", time: 55000 };
  const wenatcheeBoard = {
    ...board.masters!,
    races: [wenatchee, masters],
    records: { "SCM:25-29:100_FR:F": [wenatchee.id, masters.id] },
  };
  const allBoard = { ...wenatcheeBoard, records: { "SCM:25-29:100_FR:F": [wenatchee.id] }, hallOfFame: board.mastersAll!.hallOfFame };
  const data = { ...board, mastersWenatchee: wenatcheeBoard, mastersAll: allBoard };
  window.history.replaceState(null, "", "/records?view=masters&course=SCM&age=25-29");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const view = render(createElement(PublicRecords, { records: data }));
  expect(view.getAllByText("Masters Holder").length).toBeGreaterThan(0);
  choose(view, "Masters group", "Wenatchee Valley Masters");
  expect(view.getAllByText("Wenatchee Holder").length).toBeGreaterThan(0);
  expect(view.queryByText("Masters Holder")).toBeNull();
  expect(new URLSearchParams(window.location.search).get("group")).toBe("wenatchee");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 25-29");
  choose(view, "Masters group", "All Wenatchee Masters");
  expect(view.getAllByText("Wenatchee Holder").length).toBeGreaterThan(0);
  expect(view.queryByText("Masters Holder")).toBeNull();
  const shared = window.location.pathname + window.location.search;
  choose(view, "View", "Hall of Fame");
  expect(view.queryByRole("button", { name: /^Masters group:/ })).toBeNull();
  expect(view.getByText("Masters Holder")).toBeTruthy();
  expect(view.getByText("Wenatchee Holder")).toBeTruthy();
  expect(new URLSearchParams(window.location.search).has("group")).toBe(false);
  choose(view, "View", "US Masters");
  expect(filter(view, "Masters group").getAttribute("aria-label")).toBe("Masters group: All Wenatchee Masters");
  act(() => {
    window.history.replaceState(null, "", shared.replace("group=all", "group=wenatchee"));
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(filter(view, "Masters group").getAttribute("aria-label")).toBe("Masters group: Wenatchee Valley Masters");
  view.rerender(createElement(PublicRecords, { records: { ...data, mastersWenatchee: null } }));
  expect(view.getByRole("status").textContent).toContain("Wenatchee Valley Masters records are temporarily unavailable");
  expect(filter(view, "Masters group").hasAttribute("disabled")).toBe(false);
  choose(view, "Masters group", "VS Masters");
  expect(view.getAllByText("Masters Holder").length).toBeGreaterThan(0);
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps the available program browsable when the other program fails", () => {
  const view = render(
    createElement(PublicRecords, { records: { ...board, masters: null } }),
  );
  expect(view.getAllByText("Club Holder").length).toBeGreaterThan(0);
  choose(view, "View", "US Masters");
  expect(view.getByRole("status").textContent).toContain(
    "temporarily unavailable",
  );
  for (const label of ["Course", "Age group", "Record type", "Gender"]) {
    expect(filter(view, label).hasAttribute("disabled")).toBe(true);
  }
  choose(view, "View", "USA Swimming");
  expect(view.getAllByText("Club Holder").length).toBeGreaterThan(0);
});

it("shows all four server-ranked Hall of Fame lists without fetching or losing board filters", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const view = render(createElement(PublicRecords, { records: board }));
  choose(view, "Course", "Long course meters");
  choose(view, "Age group", "11–12");
  choose(view, "View", "US Masters");
  choose(view, "Course", "Short course meters");
  choose(view, "Age group", "25-29");
  choose(view, "View", "Hall of Fame");
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: Hall of Fame");
  for (const label of ["Course", "Age group", "Gender", "Record type"]) {
    const control = filter(view, label);
    expect(control.hasAttribute("disabled")).toBe(true);
    fireEvent.pointerEnter(control.parentElement!, { pointerType: "mouse" });
    fireEvent.click(control);
    fireEvent.keyDown(control, { key: "ArrowDown" });
    expect(view.queryByRole("group", { name: `${label} options` })).toBeNull();
  }
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: All courses");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: All ages");
  expect(filter(view, "Record type").getAttribute("aria-label")).toBe("Record type: All records");
  expect(view.queryByRole("heading", { name: "Hall of Fame" })).toBeNull();
  expect(view.queryByText("Top 10, including ties, by appearances in Velocity’s current records.")).toBeNull();
  expect(view.queryByText("All courses and age groups. Individual and relay records count once per athlete in each record category.")).toBeNull();
  expect(new URLSearchParams(window.location.search).toString()).toBe("view=hall-of-fame");
  for (const [name, athlete, count] of [
    ["USA Swimming women", "Club Holder", "12"],
    ["USA Swimming men", "Club Men Leader", "7"],
    ["US Masters women", "Wenatchee Holder", "15"],
    ["US Masters women", "Masters Holder", "3"],
    ["US Masters men", "Wenatchee Men Leader", "12"],
  ]) {
    const table = within(view.getByRole("table", { name }));
    expect(table.getByText(athlete)).toBeTruthy();
    // These cached totals deliberately exceed the one visible fixture record;
    // the Hall of Fame must use the server's complete, unfiltered aggregates.
    expect(table.getByText(count)).toBeTruthy();
  }
  expect(view.getAllByRole("table")).toHaveLength(4);
  expect(view.queryByText("Masters Men Leader")).toBeNull();
  for (const group of ["VS Masters", "Wenatchee Valley Masters", "All Wenatchee Masters"]) {
    choose(view, "View", "US Masters");
    choose(view, "Masters group", group);
    choose(view, "View", "Hall of Fame");
    const women = within(view.getByRole("table", { name: "US Masters women" }));
    expect(women.getByText("Wenatchee Holder")).toBeTruthy();
    expect(women.getByText("Masters Holder")).toBeTruthy();
    expect(women.getByText("3")).toBeTruthy();
    expect(women.queryByText("8")).toBeNull();
    expect(view.queryByText("Masters Men Leader")).toBeNull();
  }
  choose(view, "View", "USA Swimming");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: LCM");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 11–12");
  choose(view, "View", "US Masters");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: SCM");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 25-29");
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps combined Hall of Fame availability independent of the VS board", () => {
  window.history.replaceState(null, "", "/records?view=hall-of-fame");
  const view = render(createElement(PublicRecords, { records: { ...board, masters: null } }));
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: Hall of Fame");
  expect(view.getByRole("table", { name: "US Masters women" })).toBeTruthy();
  expect(view.getByText("Wenatchee Holder")).toBeTruthy();
  expect(view.queryByText(/temporarily unavailable/)).toBeNull();
  view.rerender(createElement(PublicRecords, { records: { ...board, mastersAll: null } }));
  expect(view.getByRole("table", { name: "USA Swimming women" })).toBeTruthy();
  expect(view.getByRole("table", { name: "USA Swimming men" })).toBeTruthy();
  expect(view.queryByRole("table", { name: "US Masters women" })).toBeNull();
  expect(view.queryByRole("table", { name: "US Masters men" })).toBeNull();
  expect(view.getAllByText(/temporarily unavailable/).length).toBeGreaterThan(0);
  choose(view, "View", "USA Swimming");
  expect(view.getAllByText("Club Holder").length).toBeGreaterThan(0);
});


it("shares every active filter and restores externally navigated selections", () => {
  window.history.replaceState(null, "", "/records?view=masters&course=SCM&age=120-159&type=mixed&gender=M&utm_source=team#results");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const view = render(createElement(PublicRecords, { records: board }));
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: US Masters");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: SCM");
  expect(filter(view, "Relay age group").getAttribute("aria-label")).toBe("Relay age group: 120-159");
  expect(filter(view, "Record type").getAttribute("aria-label")).toBe("Record type: Mixed relays");
  expect(filter(view, "Gender").hasAttribute("disabled")).toBe(true);
  expect(view.getByTitle("Relay Teammate")).toBeTruthy();

  choose(view, "Record type", "Individual");
  choose(view, "Age group", "25-29");
  choose(view, "Gender", "Women");
  const shared = new URL(window.location.href);
  expect(Object.fromEntries(shared.searchParams)).toEqual({
    view: "masters", course: "SCM", age: "25-29", type: "individual", group: "vs", gender: "F", utm_source: "team",
  });
  expect(shared.hash).toBe("#results");
  expect(view.getAllByText("Masters Holder").length).toBeGreaterThan(0);

  act(() => {
    window.history.replaceState(null, "", "/records?view=club&course=LCM&age=11-12&gender=M");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(filter(view, "View").getAttribute("aria-label")).toBe("View: USA Swimming");
  expect(filter(view, "Course").getAttribute("aria-label")).toBe("Course: LCM");
  expect(filter(view, "Age group").getAttribute("aria-label")).toBe("Age group: 11–12");
  expect(filter(view, "Gender").getAttribute("aria-label")).toBe("Gender: Boys");
  expect(filter(view, "Record type").hasAttribute("disabled")).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});
