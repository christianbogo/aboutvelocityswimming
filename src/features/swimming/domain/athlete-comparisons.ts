export type ComparisonCourse = "SCY" | "LCM" | "SCM" | "ALL";

export interface AthleteMatch {
  athleteId: string;
  name: string;
  /** Age group at the athletes' latest eligible swims, not a current-age estimate. */
  ageGroup: string;
  sharedEvents: number;
  averageGapPercent: number;
  sharedMeets: number;
  sharedRaces: number;
  /** Head-to-head counts from the selected athlete's perspective. */
  wins: number;
  losses: number;
  ties: number;
  closestEvent?: {
    event: string;
    course: Exclude<ComparisonCourse, "ALL">;
    yourTime: number;
    theirTime: number;
  };
}

export interface AthleteComparisons {
  athleteId: string;
  course: ComparisonCourse;
  status: "ready" | "pending";
  updatedAt: string | null;
  windowStart: string;
  windowEnd: string;
  similar: AthleteMatch[];
  nemeses: AthleteMatch[];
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
