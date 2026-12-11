// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TeamRecords from "@/components/collection/TeamRecords";
import MastersPage from "@/components/collection/MastersPage";
import {
  MASTERS_TEAM_ID,
  WENATCHEE_MASTERS_TEAM_ID,
  ALL_WENATCHEE_MASTERS_TEAM_ID,
  mastersAgeGroups,
  mastersRecordEvents,
  mastersResultDate,
  mastersUrl,
  parseMastersQuery,
} from "@/features/swimming/domain/masters-records";
import type { Race } from "@/features/swimming/domain/times";

const mocks = vi.hoisted(() => ({ times: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ hasBackendConfiguration: true }));
vi.mock("@/components/collection/use-times", () => ({ useTimes: mocks.times }));

const swim: Race = {
  id: "masters-swim",
  athleteId: "usms-123",
  athleteName: "Masters Swimmer",
  date: "2026-01-10",
  course: "SCM",
  event: "100_FR",
  time: 61000,
  status: "OK",
  round: "F",
  team: MASTERS_TEAM_ID,
  gender: "F",
  ageAtSwim: 29,
  official: true,
  relay: false,
  meetId: "meet",
  meet: "Masters meet",
};
const relay: Race = {
  ...swim,
  id: "masters-relay",
  event: "200_FR-R",
  relay: true,
  gender: "X",
  relayAgeGroup: "120-159",
  members: [{ leg: 1, name: "Masters Teammate" }],
};
const club: Race = {
  ...swim,
  id: "club-swim",
  athleteId: "club-athlete",
  athleteName: "Club Swimmer",
  team: "velocity",
  time: 30000,
};
const records = {
  "SCM:25-29:100_FR:F": [swim.id, club.id],
  "SCM:120-159:200_FR-R:X": [relay.id],
};

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
  mocks.times.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses Masters groups and events without club categories", () => {
  expect(mastersAgeGroups("SCY", false).slice(0, 3)).toEqual([
    "18-24",
    "25-29",
    "30-34",
  ]);
  expect(mastersAgeGroups("SCY", true).slice(0, 3)).toEqual([
    "18+",
    "25+",
    "35+",
  ]);
  expect(mastersAgeGroups("SCM", true).slice(0, 3)).toEqual([
    "72-99",
    "100-119",
    "120-159",
  ]);
  expect(mastersRecordEvents("SCY", false, [])).not.toContain("25_FR");
  expect(mastersRecordEvents("SCY", true, [])).not.toContain("100_FR-R");
  expect(mastersRecordEvents("SCM", false, [])).toContain("100_IM");
});

it("shows the published meet range when a race day is unavailable", () => {
  const date = mastersResultDate({
    date: "2026-06-19",
    datePrecision: "meet",
    meetStartDate: "2026-06-19",
    meetEndDate: "2026-06-21",
  });
  expect(date).toMatch(/Jun 19.*21, 2026/);
  expect(mastersResultDate({ date: "2026-01-10", datePrecision: "day" })).toBe(
    "Jan 10, 2026",
  );
});

it("restricts queries to Masters groups, exact events and verified teams", () => {
  const input = new URL(
    mastersUrl({
      course: "SCM",
      ageGroup: "120-159",
      event: "200_FR-R",
      gender: "X",
      relay: true,
    }),
    "http://localhost",
  ).searchParams;
  expect(parseMastersQuery(input)).toEqual({
    kind: "rankings",
    input: {
      team: MASTERS_TEAM_ID,
      course: "SCM",
      ageGroup: "120-159",
      event: "200_FR-R",
      gender: "X",
      relay: true,
    },
  });
  for (const team of [WENATCHEE_MASTERS_TEAM_ID, ALL_WENATCHEE_MASTERS_TEAM_ID]) {
    const scoped = new URLSearchParams(input);
    scoped.set("team", team);
    expect(parseMastersQuery(scoped).input.team).toBe(team);
    expect(parseMastersQuery(new URLSearchParams({ team })).input.team).toBe(team);
  }
  for (const [key, value] of [
    ["team", "another-team"],
    ["ageGroup", "13-14"],
    ["ageGroup", "19&O"],
    ["ageGroup", "18+"],
    ["event", "100_FR"],
    ["view", "my_times"],
  ]) {
    const bad = new URLSearchParams(input);
    bad.set(key, value);
    expect(() => parseMastersQuery(bad)).toThrow();
  }
});

it("shows SCM Masters records, keeps club state isolated, and supports mixed relay ranges", () => {
  localStorage.setItem(
    "velocity:times:records-selection:v1",
    JSON.stringify({
      course: "LCM",
      ageGroup: "13-14",
      mobileGender: "M",
      showAll: false,
    }),
  );
  const onRecord = vi.fn();
  const view = render(
    createElement(TeamRecords, {
      masters: true,
      races: [swim, relay, club],
      recordBoard: records,
      names: new Map(),
      onRecord,
    }),
  );
  fireEvent.click(view.getByRole("button", { name: "SCM 25-29 records" }));
  expect(view.getAllByText("Masters Swimmer").length).toBeGreaterThan(0);
  expect(view.queryByText("Club Swimmer")).toBeNull();
  fireEvent.click(
    view.getByRole("button", { name: "View women 25-29 SCM 100 FR rankings" }),
  );
  expect(onRecord).toHaveBeenCalledWith({
    course: "SCM",
    ageGroup: "25-29",
    event: "100_FR",
    gender: "F",
    relay: false,
  });
  fireEvent.click(view.getByRole("button", { name: "Mixed relays" }));
  fireEvent.click(view.getByRole("button", { name: "SCM 120-159 records" }));
  expect(
    view.getByRole("button", {
      name: "View mixed 120-159 SCM 200 FR-R rankings",
    }),
  ).toBeTruthy();
  expect(view.queryByText("Masters Swimmer")).toBeNull();
  expect(
    JSON.parse(localStorage.getItem("velocity:times:records-selection:v1")!)
      .ageGroup,
  ).toBe("13-14");
  view.unmount();
  const clubView = render(
    createElement(TeamRecords, { races: [], names: new Map(), onRecord }),
  );
  expect(
    clubView
      .getByRole("button", { name: "LCM 13–14 records" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    clubView.queryByRole("button", { name: "Short course meters records" }),
  ).toBeNull();
});

it("opens only Masters performances without club profile links", () => {
  mocks.times.mockImplementation((url: string) => ({
    data: {
      races: url.includes("rankings") ? [swim, club] : [swim],
      records,
      expiresAt: Date.now() + 60000,
    },
    loading: false,
    error: "",
    retry: vi.fn(),
  }));
  const view = render(createElement(MastersPage));
  fireEvent.click(view.getByRole("button", { name: "SCM 25-29 records" }));
  fireEvent.click(
    view.getByRole("button", { name: "View women 25-29 SCM 100 FR rankings" }),
  );
  expect(mocks.times).toHaveBeenCalledWith(
    "/api/masters?view=rankings&course=SCM&ageGroup=25-29&event=100_FR&gender=F&relay=false",
  );
  expect(view.getByText("Masters Swimmer")).toBeTruthy();
  expect(view.queryByText("Club Swimmer")).toBeNull();
  expect(view.queryAllByRole("link")).toHaveLength(0);
  fireEvent.click(
    view.getByRole("button", { name: "Back to Masters records" }),
  );
  expect(
    view
      .getByRole("button", { name: "SCM 25-29 records" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});
