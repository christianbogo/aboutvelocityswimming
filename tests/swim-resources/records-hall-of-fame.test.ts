import { expect, it } from "vitest";
import { buildRecordsHallOfFame } from "@/lib/records/hall-of-fame";
import type { Race } from "@/features/swimming/domain/times";

function swim(id: string, name: string, extra: Partial<Race> = {}): Race {
  return {
    id, athleteId: id, athleteName: name, date: "2026-01-01", course: "SCY",
    event: "100_FR", time: 60000, status: "OK", round: "F",
    team: "velocity-swimming", gender: "F", official: true, relay: false,
    meetId: "meet", meet: "Meet", ...extra,
  };
}

it("counts displayed slots once per athlete, includes ties and relay names, and excludes hidden club categories", () => {
  const alice = swim("alice", "Alice Holder", { resultOrigin: "relay_leadoff", split: false, relayLeg: null });
  const repeat = swim("repeat", "Alice Holder", { athleteId: "alice" });
  const tied = swim("tied", "Tied Holder");
  const relay = swim("relay", "Velocity", {
    relay: true, event: "200_FR-R", athleteId: "",
    members: [{ leg: 1, name: " ALICE  HOLDER " }, { leg: 2, name: "Relay Only" }, { leg: 3, name: "Alice Holder" }],
  });
  const meter = swim("meter", "Alice Holder", { athleteId: "alice", course: "SCM" });
  const short = swim("short", "Alice Holder", { athleteId: "alice", event: "25_FR" });
  const shortRelay = { ...relay, id: "short-relay", event: "100_FR-R" };
  const male = swim("male", "Male Holder", { gender: "M" });
  const unselected = swim("unselected", "Not A Holder", { time: 30000 });
  const records = {
    "SCY:13-14:100_FR:F": [alice.id, repeat.id, tied.id, alice.id],
    "SCY:15-16:100_FR:F": [alice.id],
    "SCY:13-14:200_FR-R:F": [relay.id],
    "SCY:Open:100_FR:F": [alice.id],
    "SCY:13&O:100_FR:F": [alice.id],
    "SCM:13-14:100_FR:F": [meter.id],
    "SCY:13-14:25_FR:F": [short.id],
    "SCY:13-14:100_FR-R:F": [shortRelay.id],
    "SCY:13-14:100_FR:M": [male.id],
  };
  const result = buildRecordsHallOfFame({ races: [alice, repeat, tied, relay, meter, short, shortRelay, male, unselected], records }, "club");
  expect(result.women).toEqual([
    { id: "alice", name: "Alice Holder", records: 3, individual: 2, relays: 1, rank: 1 },
    { id: "name:F:relay only", name: "Relay Only", records: 1, individual: 0, relays: 1, rank: 2 },
    { id: "tied", name: "Tied Holder", records: 1, individual: 1, relays: 0, rank: 2 },
  ]);
  expect(result.men).toEqual([{ id: "male", name: "Male Holder", records: 1, individual: 1, relays: 0, rank: 1 }]);
  expect(result.unassignedRelayAppearances).toBe(0);
});

it("uses Masters identities and member gender for mixed relays while preserving program separation", () => {
  const team = "velocity-masters";
  const woman = swim("woman-race", "Woman Holder", { athleteId: "woman", team, course: "SCM" });
  const man = swim("man-race", "Man Holder", { athleteId: "man", team, gender: "M" });
  const relay = swim("mixed", "Velocity", {
    team, course: "SCM", event: "200_FR-R", gender: "X", relay: true,
    members: [
      { leg: 1, athleteId: "woman", name: "Woman H", gender: "F" },
      { leg: 2, athleteId: "man", name: "Man Holder", gender: "M" },
      { leg: 3, name: "Unknown Category" },
      { leg: 4, name: "" },
    ],
  });
  const club = swim("club", "Club Holder");
  const result = buildRecordsHallOfFame({
    races: [woman, man, relay, club],
    records: {
      "SCM:25-29:100_FR:F": [woman.id, club.id],
      "SCY:25-29:100_FR:M": [man.id],
      "SCM:120-159:200_FR-R:X": [relay.id],
      "SCM:13-14:100_FR:F": [woman.id],
    },
  }, "masters");
  expect(result.women).toMatchObject([{ id: "woman", records: 2, individual: 1, relays: 1 }]);
  expect(result.men).toMatchObject([{ id: "man", records: 2, individual: 1, relays: 1 }]);
  expect(result.unassignedRelayAppearances).toBe(1);
});

it("does not merge distinct public identities with matching names or guess ambiguous relay membership", () => {
  const first = swim("first", "Same Name");
  const second = swim("second", "Same Name");
  const relay = swim("relay", "Velocity", { relay: true, event: "200_FR-R", members: [{ leg: 1, name: "Same Name" }] });
  const result = buildRecordsHallOfFame({
    races: [first, second, relay],
    records: { "SCY:13-14:100_FR:F": [first.id, second.id], "SCY:13-14:200_FR-R:F": [relay.id] },
  }, "club");
  expect(result.women).toHaveLength(2);
  expect(result.women.map(({ id, records, relays }) => ({ id, records, relays }))).toEqual([
    { id: "first", records: 1, relays: 0 }, { id: "second", records: 1, relays: 0 },
  ]);
  expect(result.unassignedRelayAppearances).toBe(1);
});

it("assigns a uniquely matched athlete with unknown category from a nonmixed relay while preserving true conflicts", () => {
  const unknown = swim("unknown", "Known Athlete", { gender: "X" });
  const conflict = swim("conflict", "Different Category", { gender: "M" });
  const relay = swim("relay", "Velocity", {
    relay: true, event: "200_FR-R", members: [{ leg: 1, name: "Known Athlete" }, { leg: 2, name: "Different Category" }],
  });
  const result = buildRecordsHallOfFame({
    races: [unknown, conflict, relay],
    records: { "SCY:13-14:200_FR-R:F": [relay.id] },
  }, "club");
  expect(result.women).toEqual([{ id: "unknown", name: "Known Athlete", records: 1, individual: 0, relays: 1, rank: 1 }]);
  expect(result.men).toEqual([]);
  expect(result.unassignedRelayAppearances).toBe(1);
});

it("includes ties at the tenth athlete's count with competition ranks and stable ordering", () => {
  const races = Array.from({ length: 12 }, (_, index) => swim(`athlete-${index}`, `Athlete ${String(index).padStart(2, "0")}`));
  const belowCutoff = swim("below-cutoff", "Below Cutoff");
  const relay = swim("bonus", "Velocity", { relay: true, event: "200_FR-R", members: [{ leg: 1, name: races[0].athleteName! }] });
  const records = {
    "SCY:13-14:100_FR:F": [...races, belowCutoff].map(({ id }) => id),
    "SCY:15-16:100_FR:F": races.map(({ id }) => id),
    "SCY:13-14:200_FR-R:F": [relay.id],
  };
  const result = buildRecordsHallOfFame({ races: [...races, relay, belowCutoff], records }, "club");
  expect(result.women).toHaveLength(12);
  expect(result.women[0]).toMatchObject({ records: 3, rank: 1 });
  expect(result.women.slice(1).map(({ rank }) => rank)).toEqual(Array(11).fill(2));
  expect(result.women.slice(1).map(({ records: count }) => count)).toEqual(Array(11).fill(2));
  expect(result.women.some(({ id }) => id === belowCutoff.athleteId)).toBe(false);
  expect(result.women.map(({ name }) => name)).toEqual(races.map(({ athleteName }) => athleteName));
});

it("excludes flagged records, stale slot facts, and unsupported Masters events", () => {
  const team = "velocity-masters";
  const flagged = swim("flagged", "Flagged Holder", { team, moderationStatus: "flagged" });
  const short = swim("short", "Short Holder", { team, event: "25_FR" });
  const wrong = swim("wrong", "Wrong Slot", { team, gender: "M" });
  const result = buildRecordsHallOfFame({
    races: [flagged, short, wrong],
    records: { "SCY:25-29:100_FR:F": [flagged.id, wrong.id], "SCY:25-29:25_FR:F": [short.id] },
  }, "masters");
  expect(result).toEqual({ women: [], men: [], unassignedRelayAppearances: 0 });
});
