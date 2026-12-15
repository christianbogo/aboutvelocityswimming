import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import {
  ageGroups,
  recordEvents,
  validPerformance,
} from "@/features/swimming/domain/times";
import {
  isMastersAgeGroup,
  mastersRecordEvents,
} from "@/features/swimming/domain/masters-records";
import type {
  HallOfFameEntry,
  MastersRecordGroup,
  PublicRecordBoard,
  RecordProgram,
  RecordsHallOfFame,
} from "./types";
import { mastersGroupIncludesTeam } from "./masters-groups";

type Gender = "F" | "M";
type Holder = { id: string; name: string; genders: Set<Gender>; date: string };
type CountedHolder = { id: string; name: string; individual: Set<string>; relays: Set<string> };

function gender(value: string | undefined): Gender | undefined {
  return value === "F" || value === "M" ? value : undefined;
}

function cleanName(value: string | undefined) {
  const name = (value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
  return /^(?:unknown|unreported|n\/a|[-—–]+)$/i.test(name) ? "" : name;
}

function nameKey(name: string) {
  return name.toLocaleLowerCase("en-US");
}

function topTen(holders: Map<string, CountedHolder>): HallOfFameEntry[] {
  const all = [...holders.values()].map((holder) => ({
    id: holder.id,
    name: holder.name,
    individual: holder.individual.size,
    relays: holder.relays.size,
    records: holder.individual.size + holder.relays.size,
    rank: 0,
  })).sort((a, b) => b.records - a.records || a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
  const cutoff = all[9]?.records ?? 0;
  let rank = 0;
  return all.filter((holder) => holder.records >= cutoff).map((holder, index) => {
    if (!index || holder.records !== all[index - 1].records) rank = index + 1;
    return { ...holder, rank };
  });
}

/** Count current displayed record slots, never historical results or API rows. */
export function buildRecordsHallOfFame(
  board: Pick<PublicRecordBoard, "races" | "records">,
  program: RecordProgram,
  mastersGroup: MastersRecordGroup = "vs",
  includeCollege = false,
): RecordsHallOfFame {
  const masters = program === "masters";
  const eligible = board.races.filter((race) => (masters
    ? mastersGroupIncludesTeam(mastersGroup, race.team)
    : race.team === VELOCITY_TEAM_ID ||
      (includeCollege && race.resultOrigin === "college")) && validPerformance(race));
  const byId = new Map(eligible.map((race) => [race.id, race]));
  const known = new Map<string, Holder>();
  const names = new Map<string, Set<string>>();

  function register(id: string | undefined, value: string | undefined, category: Gender | undefined, date: string) {
    const name = cleanName(value);
    if (!id || !name) return;
    let holder = known.get(id);
    if (!holder) {
      holder = { id, name, genders: new Set(), date };
      known.set(id, holder);
    } else if (date > holder.date || (date === holder.date && name.localeCompare(holder.name, "en") < 0)) {
      holder.name = name;
      holder.date = date;
    }
    if (category) holder.genders.add(category);
    const key = nameKey(name);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key)!.add(id);
  }

  // Keep explicit source identities separate, even when they share a name.
  // Alias names attached to the same public ID can safely resolve relay names.
  for (const race of eligible) {
    if (!race.relay) register(race.athleteId, race.athleteName, gender(race.gender), race.date);
    else for (const member of race.members ?? []) {
      register(member.athleteId, member.name, gender(member.gender) ?? gender(race.gender), race.date);
    }
  }

  function resolve(value: { athleteId?: string; name?: string; gender?: string }, relayGender?: string) {
    const name = cleanName(value.name);
    if (!name) return null;
    const explicitGender = gender(value.gender);
    const teamGender = gender(relayGender);
    if (explicitGender && teamGender && explicitGender !== teamGender) return null;
    let category = explicitGender ?? teamGender;
    let holder: Holder | undefined;
    if (value.athleteId) {
      holder = known.get(value.athleteId);
    } else {
      const candidates = [...(names.get(nameKey(name)) ?? [])]
        .map((id) => known.get(id)!)
        .filter((candidate) => !category || !candidate.genders.size || candidate.genders.has(category));
      if (candidates.length > 1) return null;
      holder = candidates[0];
      if (!holder && names.has(nameKey(name))) return null;
    }
    if (!category && holder?.genders.size === 1) category = [...holder.genders][0];
    if (!category) return null;
    return {
      id: holder?.id ?? `name:${category}:${nameKey(name)}`,
      name: holder?.name ?? name,
      gender: category,
    };
  }

  const counted = { F: new Map<string, CountedHolder>(), M: new Map<string, CountedHolder>() };
  const unassigned = new Set<string>();
  const eventSets = new Map<string, Set<string>>();
  for (const course of masters ? ["SCY", "LCM", "SCM"] : ["SCY", "LCM"]) {
    eventSets.set(course, new Set(masters
      ? [...mastersRecordEvents(course, false, eligible), ...mastersRecordEvents(course, true, eligible)]
      : recordEvents(course, eligible)));
  }

  function add(slot: string, person: NonNullable<ReturnType<typeof resolve>>, relay: boolean) {
    const holders = counted[person.gender];
    let holder = holders.get(person.id);
    if (!holder) {
      holder = { id: person.id, name: person.name, individual: new Set(), relays: new Set() };
      holders.set(person.id, holder);
    }
    (relay ? holder.relays : holder.individual).add(slot);
  }

  for (const [slot, ids] of Object.entries(board.records)) {
    const parts = slot.split(":");
    if (parts.length !== 4) continue;
    const [course, group, event, category] = parts;
    const relay = event.endsWith("-R");
    if (!eventSets.get(course)?.has(event)) continue;
    if (masters) {
      if (!isMastersAgeGroup(group, course, relay) || !["F", "M", ...(relay ? ["X"] : [])].includes(category)) continue;
    } else {
      const age = ageGroups.find(([key]) => key === group);
      if (!age || !["F", "M"].includes(category)) continue;
      if (course === "SCY" && age[2] >= 11 && event.startsWith("25_")) continue;
      if (relay && event.startsWith("100_") && !(course === "SCY" && group === "8&U")) continue;
    }
    for (const id of new Set(ids)) {
      const race = byId.get(id);
      if (!race || race.course !== course || race.event !== event || race.gender !== category || race.relay !== relay) continue;
      if (!relay) {
        const person = resolve({ athleteId: race.athleteId, name: race.athleteName, gender: race.gender });
        if (person) add(slot, person, false);
      } else {
        for (const member of race.members ?? []) {
          // Only reported names shown on the record board are appearances.
          if (!cleanName(member.name)) continue;
          const person = resolve(member, race.gender);
          if (person) add(slot, person, true);
          else unassigned.add(`${slot}:${member.athleteId || nameKey(cleanName(member.name))}`);
        }
      }
    }
  }
  return {
    women: topTen(counted.F),
    men: topTen(counted.M),
    unassignedRelayAppearances: unassigned.size,
  };
}
