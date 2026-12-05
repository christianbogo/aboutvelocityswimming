import "server-only";
import { serverClient } from "@/lib/supabase/server";
import { isCoach } from "@/lib/tools-access";
import { diagnosticCode } from "@/lib/request-diagnostics";
import type { CoachSnapshot, MeetDefinition } from "./types";

export function coachResponse(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function coachClient() {
  const client = await serverClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return { denied: coachResponse({ error: "Sign in to view Coach." }, 401) };
  if (user.is_anonymous || !isCoach(user.email, Boolean(user.email_confirmed_at)))
    return { denied: coachResponse({ error: "Coach access is required." }, 403) };
  return { client };
}

export async function readCoachSnapshot(client: Awaited<ReturnType<typeof serverClient>>, meet: MeetDefinition): Promise<CoachSnapshot> {
  // Localized until the generated project-wide Database types are next refreshed.
  const rpc = client.rpc.bind(client) as unknown as (
    name: "coach_snapshot", args: { meet_date: string; qualification_start: string | null; qualification_end: string | null },
  ) => Promise<{ data: CoachSnapshot | null; error: { message: string } | null }>;
  const { data, error } = await rpc("coach_snapshot", {
    meet_date: meet.startDate,
    qualification_start: meet.qualificationStart,
    qualification_end: meet.qualificationEnd,
  });
  if (error || !data) throw Object.assign(new Error("Coach results are unavailable. Please try again."), {
    code: error ? diagnosticCode(error) : "EMPTY_SNAPSHOT",
  });
  return data;
}
