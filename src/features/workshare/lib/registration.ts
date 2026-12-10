import type { WorkshareAccount } from "./accounts";

export interface RegistrationRow {
  row: number;
  accountName: string;
  primaryEmail: string;
  emails: string[];
  accountArchived: boolean;
  athleteName: string;
  group: string;
  athleteArchived: boolean;
}

export interface RegistrationFile {
  filename: string;
  rows: RegistrationRow[];
}
export interface RegistrationChange {
  key: string;
  title: string;
  accountName: string;
  accountId?: string;
  rows: number[];
  fields: { label: string; before: string; after: string }[];
  ruleKeys?: string[];
  decision?: Decision;
  manual?: string;
  current?: boolean;
}
export type Decision = "archived" | "declined" | "always_declined";
export interface RegistrationReview {
  revision: string | null;
  filename: string;
  rowCount: number;
  accountCount: number;
  pending: RegistrationChange[];
  archived: RegistrationChange[];
  declined: RegistrationChange[];
}
export interface PlannedChange {
  change: RegistrationChange;
  save?: WorkshareAccount;
}
