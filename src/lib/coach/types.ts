export type Gender = "F" | "M";
export type Course = "SCY" | "LCM";
export interface MeetCut { gender: Gender; eventCode: string; timeMs: number; minAge?: number; maxAge?: number }
export interface MeetEvent { id: string; label: string; day: string; distance: number; bonusAllowed: boolean; cuts: MeetCut[] }
export interface MeetDefinition {
  id: string; name: string; shortName: string; startDate: string; endDate: string;
  entryDeadline: string; location: string;
  qualificationStart: string | null; qualificationEnd: string | null;
  source: { filename: string; sha256: string; pages: string; url?: string };
  rules: { bonusLimit: number; bonusRequiresQualified: number; dailyIndividualLimit: number; bonusNoTime: boolean; closePercent: number };
  notes: string[]; events: MeetEvent[];
}
export interface CoachAthlete { id: string; athleteId: string | null; name: string; group: string; gender: Gender | null; age: number | null }
export interface CoachSwim { id: string; athleteId: string; eventCode: string; gender: Gender; timeMs: number; date: string; meetName: string; officialAssumed: boolean; sourceUrl: string | null }
export interface CoachSnapshot { athletes: CoachAthlete[]; swims: CoachSwim[]; latestSwimDate: string | null }
export type EventStatus = "qualified" | "close" | "outside" | "no-time" | "unknown";
export interface EventAssessment {
  eventId: string; status: EventStatus; swim: CoachSwim | null; cut: MeetCut | null;
  gapMs: number | null; gapPercent: number | null; bonusEligible: boolean;
}
export interface AthleteAssessment {
  athlete: CoachAthlete; events: EventAssessment[]; qualifiedCount: number; closeCount: number;
  bonusLimit: number; issues: string[];
}
export interface MeetReport {
  meetId: string; athletes: AthleteAssessment[]; latestSwimDate: string | null;
  summary: { roster: number; qualified: number; close: number; needsReview: number };
}
export interface CoachResponse { meets: MeetDefinition[]; report: MeetReport; refreshedAt: string }
