export type ComparisonCourse = "SCY" | "LCM" | "SCM" | "ALL";

export interface ComparisonEvent {
  event: string;
  course: Exclude<ComparisonCourse, "ALL">;
}

export interface NemesisMatch {
  athleteId: string;
  name: string;
  qualityScore: number;
  sharedEvents: number;
  averageGapPercent: number;
  closestEvent: ComparisonEvent & {
    yourTime: number;
    theirTime: number;
  };
}

export interface AthleteComparisons {
  athleteId: string;
  course: ComparisonCourse;
  status: "ready" | "pending";
  updatedAt: string | null;
  topEvents: ComparisonEvent[];
  nemeses: NemesisMatch[];
}

export function parseComparisonQuery(params: URLSearchParams): {
  athleteId: string;
  course: ComparisonCourse;
} {
  const athleteId = params.get("athlete")?.trim();
  const course = params.get("course") ?? "ALL";
  if (
    !athleteId ||
    athleteId.length > 1500 ||
    /[\u0000-\u001f]/.test(athleteId)
  )
    throw new Error("Choose a valid athlete.");
  if (!["SCY", "LCM", "SCM", "ALL"].includes(course))
    throw new Error("Choose a valid course.");
  return { athleteId, course: course as ComparisonCourse };
}
