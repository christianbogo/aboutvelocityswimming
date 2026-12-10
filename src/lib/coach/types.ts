export type Gender = "F" | "M";
export type Course = "SCY" | "SCM" | "LCM";
export interface MeetCut { gender: Gender; eventCode: string; timeMs: number; minAge?: number; maxAge?: number }
export interface MeetEvent {
  id: string; label: string; day: string | null; distance: number; bonusAllowed: boolean; cuts: MeetCut[];
  minAge?: number; maxAge?: number; entryEventCodes?: string[];
}
export interface MeetDefinition {
  state?: "reviewed" | "standards-published";
  id: string; name: string; shortName: string; startDate: string; endDate: string;
  entryDeadline: string | null; location: string;
  qualificationStart: string | null; qualificationEnd: string | null;
  source: { filename: string; sha256: string; pages: string; url?: string };
  exclusion?: {
    label: string; minAge: number;
    qualificationStart: string | null; qualificationEnd: string | null;
    source: MeetDefinition["source"]; cuts: MeetCut[];
  };
  rules: {
    bonusLimit: number; bonusRequiresQualified: number; dailyIndividualLimit: number | null; bonusNoTime: boolean; closePercent: number;
    /** Exact recorded qualifier counts; omitted counts receive no bonuses. */
    bonusByQualifiedCount?: Record<string, number>;
    qualificationMode?: "minimum" | "maximum"; estimatedEntryTimes?: boolean;
    dailyIndividualLimits?: Record<string, number>; meetIndividualLimit?: number;
  };
  reportNotice?: string;
  notes: string[]; events: MeetEvent[];
}
export interface ScheduledMeet extends Pick<MeetDefinition, "id" | "name" | "shortName" | "startDate" | "endDate" | "location" | "source" | "notes"> {
  state: "scheduled";
}
export type CoachMeet = MeetDefinition | ScheduledMeet;
export interface CoachAthlete {
  id: string; athleteId: string | null; name: string; group: string; gender: Gender | null; age: number | null;
  ageMin?: number | null; ageMax?: number | null;
  /** Saved contact addresses for this roster athlete's registration account. */
  familyEmails?: string[];
}
export interface CoachSwim { id: string; athleteId: string; eventCode: string; gender: Gender; timeMs: number; date: string; meetName: string; officialAssumed: boolean; sourceUrl: string | null }
export interface CoachSnapshot { athletes: CoachAthlete[]; swims: CoachSwim[]; exclusionSwims?: CoachSwim[]; latestSwimDate: string | null }
export type EventStatus = "qualified" | "eligible" | "dequalified" | "age-ineligible" | "meet-ineligible" | "close" | "outside" | "no-time" | "unknown";
export type CoachCourse = "SCY" | "LCM";
export interface CourseComparison {
  course: CoachCourse; swim: CoachSwim | null; cut: MeetCut | null;
  gapMs: number | null; gapPercent: number | null;
}
export interface EventAssessment {
  eventId: string; status: EventStatus; swim: CoachSwim | null; cut: MeetCut | null;
  gapMs: number | null; gapPercent: number | null; bonusEligible: boolean;
  entrySwim?: CoachSwim | null;
  /** Actual swims against their own course standards; no converted times. */
  courseComparisons?: Record<CoachCourse, CourseComparison>;
}
export interface AthleteAssessment {
  athlete: CoachAthlete; events: EventAssessment[]; qualifiedCount: number; closeCount: number;
  dequalifiedCount: number; bonusLimit: number; issues: string[];
  meetExclusion?: { status: "excluded" | "unknown"; reason: string; matches: { swim: CoachSwim; cut: MeetCut }[] };
}
export interface MeetReport {
  meetId: string; athletes: AthleteAssessment[]; latestSwimDate: string | null;
  summary: { roster: number; qualified: number; dequalified: number; close: number; needsReview: number };
}
export interface CoachResponse { meets: CoachMeet[]; selectedMeetId: string; report: MeetReport | null; refreshedAt: string }
