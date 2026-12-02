import { createHash, timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { CALENDAR_CACHE_TAG } from "@/lib/calendar-server";
import { syncCalendar } from "@/lib/calendar-sync";

export const runtime = "nodejs";
export const maxDuration = 180;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(
    createHash("sha256").update(authorization).digest(),
    createHash("sha256").update(`Bearer ${secret}`).digest(),
  )) return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  try {
    const result = await syncCalendar();
    if (result.status === "synced") revalidateTag(CALENDAR_CACHE_TAG, { expire: 0 });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Calendar background sync failed; saved events retained", error);
    return Response.json({ error: "Calendar sync failed; saved events retained." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
