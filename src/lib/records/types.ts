import type { Race } from "@/features/swimming/domain/times";

export type RecordProgram = "club" | "masters";
export type MastersRecordGroup = "vs" | "wenatchee" | "all";

export interface RecordsSelection {
  course: "SCY" | "LCM" | "SCM";
  ageGroup: string;
  mobileGender: "F" | "M";
  showAll: boolean;
  relay: boolean;
  mixed: boolean;
  mastersGroup?: MastersRecordGroup;
}

export interface HallOfFameEntry {
  id: string;
  name: string;
  records: number;
  individual: number;
  relays: number;
  rank: number;
}

export interface RecordsHallOfFame {
  women: HallOfFameEntry[];
  men: HallOfFameEntry[];
  /** Named relay appearances whose identity or category cannot be resolved. */
  unassignedRelayAppearances: number;
}

/** Only public record holders and their display details, across all filters. */
export interface PublicRecordBoard {
  races: Race[];
  records: Record<string, string[]>;
  recordsUpdatedAt: string | null;
  hallOfFame: RecordsHallOfFame;
  /** Only extra winners, changed slots and the revised club leaderboard. */
  college?: Pick<PublicRecordBoard, "races" | "records" | "hallOfFame">;
}

/** A failed program remains distinct from a successfully loaded empty board. */
export interface PublicRecordsData {
  club: PublicRecordBoard | null;
  masters: PublicRecordBoard | null;
  mastersWenatchee: PublicRecordBoard | null;
  mastersAll: PublicRecordBoard | null;
}
