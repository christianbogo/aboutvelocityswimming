import "server-only";
import { createClient } from "@supabase/supabase-js";
import { revalidateTag, unstable_cache } from "next/cache";
import { VELOCITY_TEAM_ID } from "@/features/swim-resources/lib/domain/entities";
import { validPerformance, type Race } from "@/features/swimming/domain/times";
import { collegeResultsVersion, getCollegeRaces } from "@/lib/college/results";
import type { Database } from "@/lib/supabase/database.types";
import { diagnosticCode } from "@/lib/request-diagnostics";
import { collegeRecordChanges } from "./college";
import { buildRecordsHallOfFame } from "./hall-of-fame";
import { mastersGroupIncludesTeam, mastersGroupTeams } from "./masters-groups";
import type {
  MastersRecordGroup,
  PublicRecordBoard,
  PublicRecordsData,
  RecordProgram,
} from "./types";

const tag = "public-records";
let generation = 0;
class InvalidatedRecordsRead extends Error {}
const pendingDatabase = new Map<string, Promise<PublicRecordBoard>>();
const pendingCache = new Map<string, Promise<PublicRecordBoard>>();

export function invalidatePublicRecords() {
  generation++;
  // Corrections and visibility changes must expire immediately in every worker.
  revalidateTag(tag, { expire: 0 });
}

function displayRace(race: Race): Race {
  // Explicitly select fields so future additions to a source RPC cannot expose
  // provenance, splits, account links, or other unused details on the public page.
  return {
    id: race.id,
    athleteId: race.athleteId,
    athleteName: race.athleteName,
    date: race.date,
    datePrecision: race.datePrecision,
    meetStartDate: race.meetStartDate,
    meetEndDate: race.meetEndDate,
    event: race.event,
    course: race.course,
    time: race.time,
    status: race.status,
    round: race.round,
    team: race.team,
    teamName: race.teamName,
    gender: race.gender,
    official: race.official,
    relay: race.relay,
    relayName: race.relayName,
    relayAgeGroup: race.relayAgeGroup,
    meetId: race.meetId,
    meet: race.meet,
    members: race.members?.map(({ leg, name }) => ({ leg, name })),
  };
}

async function readDatabase(
  url: string,
  key: string,
  program: RecordProgram,
  mastersGroup: MastersRecordGroup,
): Promise<PublicRecordBoard> {
  // No cookies, account session, or privileged key is involved in this read.
  const client = createClient<Database>(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
  });
  const team = program === "club" ? VELOCITY_TEAM_ID : mastersGroupTeams[mastersGroup];
  const { data, error } = await client
    .rpc(
      program === "club" ? "ies_team_records_board" : "masters_records_board",
      { input: { team } },
    )
    .abortSignal(AbortSignal.timeout(15000));
  if (error)
    throw Object.assign(new Error("Public records query failed"), {
      code: error.code,
    });
  const board = data as unknown as PublicRecordBoard | null;
  if (
    !board ||
    !Array.isArray(board.races) ||
    !board.records ||
    typeof board.records !== "object" ||
    Array.isArray(board.records)
  )
    throw new Error("Invalid public records response");
  const eligibleRaces = board.races.filter(
    (race) => (program === "masters"
      ? mastersGroupIncludesTeam(mastersGroup, race.team)
      : race.team === team) && validPerformance(race),
  );
  const races = eligibleRaces.map(displayRace);
  const ids = new Set(races.map((race) => race.id));
  const records = Object.fromEntries(
    Object.entries(board.records).map(([cell, holders]) => {
      if (!Array.isArray(holders))
        throw new Error("Invalid public records cell");
      return [cell, holders.filter((id) => typeof id === "string" && ids.has(id))];
    }),
  );
  const changes = program === "club"
    ? collegeRecordChanges({ races: eligibleRaces, records }, getCollegeRaces())
    : undefined;
  return {
    races,
    records,
    recordsUpdatedAt:
      typeof board.recordsUpdatedAt === "string" ? board.recordsUpdatedAt : null,
    hallOfFame: buildRecordsHallOfFame({ races: eligibleRaces, records }, program, mastersGroup),
    ...(changes && {
      college: {
        records: changes.records,
        races: changes.races.map((race) => ({ ...displayRace(race), resultOrigin: "college" as const })),
        hallOfFame: buildRecordsHallOfFame({
          races: [...eligibleRaces, ...changes.races],
          records: { ...records, ...changes.records },
        }, program, mastersGroup, true),
      },
    }),
  };
}

// The repository does not enable Cache Components. This persistent Next Data
// Cache is shared across requests/deployments, unlike a process-only memo.
function collegeVersion(program: RecordProgram) {
  return program === "club" ? collegeResultsVersion : "";
}

const readCached = unstable_cache(
  async (
    url: string,
    key: string,
    program: RecordProgram,
    mastersGroup: MastersRecordGroup = "vs",
    version = collegeVersion(program),
  ) => {
    const startedGeneration = generation;
    const requestKey = JSON.stringify([url, key, program, mastersGroup, version, startedGeneration]);
    let read = pendingDatabase.get(requestKey);
    if (!read) {
      read = readDatabase(url, key, program, mastersGroup);
      pendingDatabase.set(requestKey, read);
    }
    try {
      const result = await read;
      if (generation !== startedGeneration) throw new InvalidatedRecordsRead();
      return result;
    } finally {
      if (pendingDatabase.get(requestKey) === read) pendingDatabase.delete(requestKey);
    }
  },
  ["velocity-public-records-v5"],
  { tags: [tag], revalidate: 300 },
);

export async function readPublicRecordBoard(
  program: RecordProgram,
  mastersGroup: MastersRecordGroup = "vs",
): Promise<PublicRecordBoard> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Public records database is not configured.");
  for (let attempt = 0; attempt < 2; attempt++) {
    const startedGeneration = generation;
    const requestKey = JSON.stringify([url, key, program, mastersGroup, startedGeneration]);
    let read = pendingCache.get(requestKey);
    if (!read) {
      read = readCached(url, key, program, mastersGroup, collegeVersion(program));
      pendingCache.set(requestKey, read);
    }
    try {
      const result = await read;
      if (generation !== startedGeneration) throw new InvalidatedRecordsRead();
      return result;
    } catch (error) {
      if (!(error instanceof InvalidatedRecordsRead) || attempt > 0) throw error;
    } finally {
      if (pendingCache.get(requestKey) === read) pendingCache.delete(requestKey);
    }
  }
  throw new InvalidatedRecordsRead();
}

export async function readPublicRecords(): Promise<PublicRecordsData> {
  const boards = [
    ["club", "club", "vs"],
    ["masters", "masters", "vs"],
    ["mastersWenatchee", "masters", "wenatchee"],
    ["mastersAll", "masters", "all"],
  ] as const;
  const results = await Promise.allSettled(boards.map(([, program, group]) => readPublicRecordBoard(program, group)));
  const data: PublicRecordsData = { club: null, masters: null, mastersWenatchee: null, mastersAll: null };
  results.forEach((result, index) => {
    const [board, program, group] = boards[index];
    if (result.status === "fulfilled") data[board] = result.value;
    else
      console.error("[velocity:records] public board unavailable", {
        program,
        group,
        code: diagnosticCode(result.reason),
      });
  });
  return data;
}
