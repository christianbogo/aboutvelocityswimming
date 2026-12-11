import {
  ALL_WENATCHEE_MASTERS_TEAM_ID,
  MASTERS_TEAM_ID,
  WENATCHEE_MASTERS_TEAM_ID,
} from "@/features/swimming/domain/masters-records";
import type { MastersRecordGroup, PublicRecordsData } from "./types";

export const mastersRecordGroups = [
  ["vs", "VS Masters"],
  ["wenatchee", "Wenatchee Valley Masters"],
  ["all", "All Wenatchee Masters"],
] as const;

export const mastersGroupTeams: Record<MastersRecordGroup, string> = {
  vs: MASTERS_TEAM_ID,
  wenatchee: WENATCHEE_MASTERS_TEAM_ID,
  all: ALL_WENATCHEE_MASTERS_TEAM_ID,
};

export function normalizeMastersGroup(value: unknown): MastersRecordGroup {
  return value === "wenatchee" || value === "all" ? value : "vs";
}

export function mastersGroupIncludesTeam(group: MastersRecordGroup, team: string) {
  return group === "all"
    ? team === MASTERS_TEAM_ID || team === WENATCHEE_MASTERS_TEAM_ID
    : team === mastersGroupTeams[group];
}

export function mastersGroupBoard(records: PublicRecordsData, group: MastersRecordGroup = "vs") {
  return group === "all" ? records.mastersAll
    : group === "wenatchee" ? records.mastersWenatchee : records.masters;
}

export function mastersGroupLabel(group: MastersRecordGroup = "vs") {
  return mastersRecordGroups.find(([key]) => key === group)![1];
}
