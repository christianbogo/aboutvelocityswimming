import { expect, it } from "vitest";
import {
  defaultRecordsSelection,
  normalizeRecordsSelection,
  readRecordsLocation,
  writeRecordsLocation,
} from "@/lib/records/url-state";
import type { PublicRecordsData } from "@/lib/records/types";

const records: PublicRecordsData = {
  club: null,
  mastersWenatchee: null,
  mastersAll: null,
  masters: {
    races: [],
    records: {
      "SCM:110-114:100_FR:F": [],
      "LCM:440-479:200_FR-R:X": [],
      "SCY:115+:200_FR-R:F": [],
    },
    recordsUpdatedAt: null,
    hallOfFame: { women: [], men: [], unassignedRelayAppearances: 0 },
  },
};

function read(query: string) {
  return readRecordsLocation(new URLSearchParams(query), records);
}

it("defaults to USA Swimming and honors legacy Masters bookmarks without overriding an explicit view", () => {
  expect(read("")).toEqual({ view: "club", selection: defaultRecordsSelection("club") });
  expect(read("team=masters")).toEqual({ view: "masters", selection: defaultRecordsSelection("masters") });
  expect(read("view=unknown&team=masters").view).toBe("masters");
  expect(read("view=club&team=masters").view).toBe("club");
  expect(read("view=masters").selection).toEqual(defaultRecordsSelection("masters"));
});

it("round-trips complete board filters and preserves unrelated query parameters", () => {
  for (const query of [
    "view=club&course=LCM&age=8%26U&gender=M&utm_source=team",
    "view=club&course=SCY&age=Open&gender=F&utm_source=team",
    "view=masters&course=SCM&age=25-29&gender=M&type=individual&utm_source=team",
    "view=masters&course=SCY&age=35%2B&gender=F&type=relay&utm_source=team",
    "view=masters&course=LCM&age=120-159&gender=M&type=mixed&utm_source=team",
    "view=masters&group=wenatchee&course=LCM&age=120-159&gender=M&type=mixed&utm_source=team",
    "view=masters&group=all&course=SCY&age=35%2B&gender=F&type=relay&utm_source=team",
  ]) {
    const params = new URLSearchParams(query);
    const location = readRecordsLocation(params, records);
    const written = writeRecordsLocation(params, location.view, location.selection);
    expect(readRecordsLocation(written, records)).toEqual(location);
    expect(written.get("utm_source")).toBe("team");
    expect(written.get("course")).toBe(params.get("course"));
    expect(written.get("age")).toBe(params.get("age"));
    expect(written.get("gender")).toBe(params.get("gender"));
  }
});

it("defaults unknown groups to VS and validates extended ages against the selected group", () => {
  expect(read("view=masters&group=unknown").selection.mastersGroup).toBe("vs");
  expect(read("view=club&group=all").selection).not.toHaveProperty("mastersGroup");
  const grouped = {
    ...records,
    mastersWenatchee: { ...records.masters!, records: { "SCM:115-119:100_FR:F": [] } },
  };
  expect(readRecordsLocation(new URLSearchParams("view=masters&group=wenatchee&course=SCM&age=115-119"), grouped).selection)
    .toMatchObject({ mastersGroup: "wenatchee", ageGroup: "115-119" });
  expect(readRecordsLocation(new URLSearchParams("view=masters&group=vs&course=SCM&age=115-119"), grouped).selection.ageGroup)
    .toBe("18-24");
});

it("normalizes unsupported values and ignores Masters-only controls on USA Swimming", () => {
  expect(read("view=nope&course=bad&age=bad&gender=X&type=bad"))
    .toEqual({ view: "club", selection: defaultRecordsSelection("club") });
  expect(read("view=club&course=SCM&age=25-29&type=mixed").selection)
    .toEqual(defaultRecordsSelection("club"));
  expect(read("view=masters&course=bad&age=13-14&gender=X&type=bad").selection)
    .toEqual(defaultRecordsSelection("masters"));
});

it("validates Masters relay ages against the selected course and record type", () => {
  expect(read("view=masters&course=LCM&age=35%2B&type=relay").selection)
    .toMatchObject({ ageGroup: "72-99", relay: true, mixed: false });
  expect(read("view=masters&course=SCY&age=120-159&type=mixed").selection)
    .toMatchObject({ ageGroup: "18+", relay: true, mixed: true });
  expect(read("view=masters&course=SCM&age=120-159&type=individual").selection)
    .toMatchObject({ ageGroup: "18-24", relay: false, mixed: false });
  const mixed = read("view=masters&course=LCM&age=120-159&type=mixed").selection;
  expect(normalizeRecordsSelection("masters", { ...mixed, course: "SCY" }, records.masters!.records))
    .toMatchObject({ course: "SCY", ageGroup: "18+", relay: true, mixed: true });
});

it("retains extended Masters ages published in the board but rejects unavailable categories", () => {
  for (const query of [
    "view=masters&course=SCM&age=110-114&type=individual",
    "view=masters&course=LCM&age=440-479&type=mixed",
    "view=masters&course=SCY&age=115%2B&type=relay",
  ]) {
    const params = new URLSearchParams(query);
    expect(readRecordsLocation(params, records).selection.ageGroup).toBe(params.get("age"));
  }
  expect(read("view=masters&course=LCM&age=480-519&type=relay").selection.ageGroup).toBe("72-99");
});

it("removes inactive and legacy filter parameters without mutating the original URL", () => {
  const params = new URLSearchParams("team=masters&course=SCM&age=25-29&gender=M&type=mixed&group=all&utm_source=team");
  const hall = readRecordsLocation(new URLSearchParams(`view=hall-of-fame&${params}`), records);
  expect(hall).toEqual({ view: "hall-of-fame", selection: defaultRecordsSelection("club") });
  const written = writeRecordsLocation(params, hall.view, hall.selection);
  expect(Object.fromEntries(written)).toEqual({ view: "hall-of-fame", utm_source: "team" });
  expect(params.get("team")).toBe("masters");
  const club = writeRecordsLocation(params, "club", defaultRecordsSelection("club"));
  expect(club.has("team")).toBe(false);
  expect(club.has("type")).toBe(false);
  expect(club.has("group")).toBe(false);
  expect(club.get("view")).toBe("club");
});
