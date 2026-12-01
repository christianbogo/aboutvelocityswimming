import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type {
  AthleteComparisons,
  ComparisonCourse,
} from "@/features/swimming/domain/athlete-comparisons";

/** Read only the durable background snapshot; never enqueue or compute on a page request. */
export async function readAthleteComparisons(
  athleteId: string,
  course: ComparisonCourse,
  signal?: AbortSignal,
): Promise<AthleteComparisons> {
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        // The database owns caching and eligibility invalidation. An additional
        // HTTP/Next cache could continue exposing a withdrawn comparison.
        fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
      },
    },
  );
  const timeout = AbortSignal.timeout(8000);
  const { data, error } = await client
    .rpc("athlete_comparisons", {
      athlete_id: athleteId,
      selected_course: course,
    })
    .abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout);
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Invalid athlete comparison response.");
  return data as unknown as AthleteComparisons;
}
