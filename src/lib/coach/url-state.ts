export type CoachView = "qualified" | "close" | "dequalified" | "excluded" | "bonuses" | "all";
export type BreakdownView = "athletes" | "events";
export type BreakdownAthleteSort = "name" | "drops" | "time" | "swims";
export interface CoachSelection {
  meet: string;
  view: CoachView;
  search: string;
  group: string;
  event: string;
  percent: number;
  alreadyIn: boolean;
  athlete: string | null;
  generated: boolean;
  breakdownView: BreakdownView;
  athleteSort: BreakdownAthleteSort;
  expandedEvent: string | null;
}

const views: CoachView[] = ["qualified", "close", "dequalified", "excluded", "bonuses", "all"];
export function readCoachSelection(params: URLSearchParams, defaultMeet: string, defaultPercent = 3): CoachSelection {
  const rawMeet = params.get("meet") || defaultMeet;
  const rawView = params.get("view") as CoachView;
  const rawPercent = Number(params.get("close"));
  const rawSort = params.get("sort") as BreakdownAthleteSort;
  return {
    meet: rawMeet && !rawMeet.includes(":") ? `report:${rawMeet}` : rawMeet,
    view: views.includes(rawView) ? rawView : "qualified",
    search: params.get("q") || "",
    group: params.get("group") || "",
    event: params.get("event") || "",
    percent: [1, 3, 5].includes(rawPercent) ? rawPercent : defaultPercent,
    alreadyIn: params.get("alreadyIn") === "1",
    athlete: params.get("athlete") || null,
    generated: params.get("report") === "1",
    breakdownView: params.get("breakdown") === "events" ? "events" : "athletes",
    athleteSort: ["drops", "time", "swims"].includes(rawSort) ? rawSort : "name",
    expandedEvent: params.get("raceEvent") || null,
  };
}

/** Keep unrelated query parameters while giving each report view a complete shareable URL. */
export function writeCoachSelection(params: URLSearchParams, value: CoachSelection) {
  const next = new URLSearchParams(params);
  const values: Record<string, string | null> = {
    meet: value.meet || null,
    view: value.view === "qualified" ? null : value.view,
    q: value.search || null,
    group: value.group || null,
    event: value.event || null,
    close: String(value.percent),
    alreadyIn: value.alreadyIn ? "1" : null,
    athlete: value.athlete,
    report: value.generated ? "1" : null,
    breakdown: value.breakdownView === "events" ? "events" : null,
    sort: value.athleteSort === "name" ? null : value.athleteSort,
    raceEvent: value.expandedEvent,
  };
  for (const [key, text] of Object.entries(values)) {
    if (text === null) next.delete(key);
    else next.set(key, text);
  }
  return next;
}
