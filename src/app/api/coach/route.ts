import { coachClient, coachResponse, readCoachSnapshot } from "@/lib/coach/server";
import { buildMeetReport } from "@/lib/coach/calculate";
import { coachMeets } from "@/lib/coach/meets";

export async function GET(request: Request) {
  try {
    const access = await coachClient();
    if (access.denied) return access.denied;
    const id = new URL(request.url).searchParams.get("meet");
    const meet = id ? coachMeets.find((candidate) => candidate.id === id) : coachMeets[0];
    if (!meet) return coachResponse({ error: "Meet not found." }, 404);
    const report = meet.state === "scheduled"
      ? null
      : buildMeetReport(meet, await readCoachSnapshot(access.client, meet));
    return coachResponse({
      meets: coachMeets,
      selectedMeetId: meet.id,
      report,
      refreshedAt: new Date().toISOString(),
    });
  } catch {
    return coachResponse({ error: "Coach results are unavailable. Please try again." }, 503);
  }
}
