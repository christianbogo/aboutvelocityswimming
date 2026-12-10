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

async function withFamilyEmails(client: Awaited<ReturnType<typeof serverClient>>, snapshot: CoachSnapshot): Promise<CoachSnapshot> {
  if (!snapshot.athletes.length) return snapshot;
  const emailsByAthlete = new Map<string, string[]>();
  // Use the registration roster ID, not names or the optional Times linkage.
  // The existing Workshare RLS permits verified coaches and stays in force.
  for (let offset = 0; offset < snapshot.athletes.length; offset += 100) {
    const ids = snapshot.athletes.slice(offset, offset + 100).map(athlete => athlete.id);
    const { data, error } = await client.from("workshare_athletes")
      .select("id, account:workshare_accounts!inner(emails:workshare_account_emails(email))")
      .eq("is_archived", false)
      .eq("account.is_archived", false)
      .in("id", ids);
    if (error || !data) throw Object.assign(new Error("Coach family emails are unavailable. Please try again."), {
      code: error ? diagnosticCode(error) : "EMPTY_FAMILY_EMAILS",
    });
    for (const row of data) {
      emailsByAthlete.set(row.id, [...new Set(row.account.emails.map(({ email }) => email.trim().toLowerCase()).filter(Boolean))].sort());
    }
  }
  return { ...snapshot, athletes: snapshot.athletes.map(athlete => ({ ...athlete, familyEmails: emailsByAthlete.get(athlete.id) ?? [] })) };
}

export async function readCoachSnapshot(client: Awaited<ReturnType<typeof serverClient>>, meet: MeetDefinition): Promise<CoachSnapshot> {
  // Localized until the generated project-wide Database types are next refreshed.
  const rpc = client.rpc.bind(client) as unknown as (
    name: "coach_snapshot", args: { meet_date: string; qualification_start: string | null; qualification_end: string | null },
  ) => Promise<{ data: CoachSnapshot | null; error: { message: string } | null }>;
  const read = async (start: string | null, end: string | null) => {
    const { data, error } = await rpc("coach_snapshot", {
      meet_date: meet.startDate, qualification_start: start, qualification_end: end,
    });
    if (error || !data) throw Object.assign(new Error("Coach results are unavailable. Please try again."), {
      code: error ? diagnosticCode(error) : "EMPTY_SNAPSHOT",
    });
    return data;
  };
  const rule = meet.exclusion;
  if (!rule || (rule.qualificationStart === meet.qualificationStart && rule.qualificationEnd === meet.qualificationEnd)) {
    return withFamilyEmails(client, await read(meet.qualificationStart, meet.qualificationEnd));
  }
  // Each RPC selects best swims after filtering its own window. A union-window
  // best could otherwise conceal an eligible, slower in-window swim.
  const [snapshot, exclusionSnapshot] = await Promise.all([
    read(meet.qualificationStart, meet.qualificationEnd), read(rule.qualificationStart, rule.qualificationEnd),
  ]);
  return withFamilyEmails(client, { ...snapshot, exclusionSwims: exclusionSnapshot.swims });
}
