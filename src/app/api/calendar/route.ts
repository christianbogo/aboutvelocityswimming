import { CALENDAR_LOAD_ERROR } from "@/lib/calendar-shared";
import { getMonthCalendar } from "@/lib/calendar-server";

export async function GET(request: Request) {
  const month = new URL(request.url).searchParams.get("month");
  if (!month || !/^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    return Response.json({ error: "Choose a valid calendar month." }, { status: 400 });
  }
  try {
    const calendar = await getMonthCalendar(month);
    return Response.json(calendar, { headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
  } catch (error) {
    console.error("Unable to load Velocity calendar", error);
    return Response.json({ error: CALENDAR_LOAD_ERROR }, { status: 502 });
  }
}
