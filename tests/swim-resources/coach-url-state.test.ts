import { describe, expect, it } from "vitest";
import { readCoachSelection, writeCoachSelection } from "@/lib/coach/url-state";

describe("Coach URL state", () => {
  it("round trips the entire shareable report and preserves other query parameters", () => {
    const selection = {
      meet: "report:wa-open-2027", view: "close" as const, search: "Avery & Blake", group: "Age Groupers",
      event: "50-free", percent: 5, alreadyIn: true, athlete: "athlete/id", generated: true,
      breakdownView: "athletes" as const, athleteSort: "name" as const, expandedEvent: null,
    };
    const params = writeCoachSelection(new URLSearchParams("other=preserved"), selection);
    expect(readCoachSelection(params, "report:default")).toEqual(selection);
    expect(params.get("other")).toBe("preserved");
  });
  it("uses safe defaults for retired views and unsupported thresholds", () => {
    expect(readCoachSelection(new URLSearchParams("view=review&close=99&alreadyIn=false"), "report:next", 5)).toMatchObject({
      meet: "report:next", view: "qualified", percent: 5, alreadyIn: false, generated: false,
    });
  });
  it("retains past-meet and athlete deep links and accepts legacy meet IDs", () => {
    expect(readCoachSelection(new URLSearchParams("meet=past:meet-id&athlete=one"), "")).toMatchObject({ meet: "past:meet-id", athlete: "one" });
    expect(readCoachSelection(new URLSearchParams("meet=wa-open-2027"), "").meet).toBe("report:wa-open-2027");
  });
  it("round trips event breakdowns, athlete sort and search without changing qualification filters", () => {
    const params = new URLSearchParams("meet=past:meet-id&breakdown=events&raceEvent=200_FR%3ASCY&sort=time&q=free&view=close&event=50-free");
    const selection = readCoachSelection(params, "");
    expect(selection).toMatchObject({ breakdownView: "events", expandedEvent: "200_FR:SCY", athleteSort: "time", search: "free", view: "close", event: "50-free" });
    expect(readCoachSelection(writeCoachSelection(params, selection), "")).toEqual(selection);
    expect(readCoachSelection(new URLSearchParams("breakdown=unknown&sort=unknown"), "")).toMatchObject({ breakdownView: "athletes", athleteSort: "name", expandedEvent: null });
  });
});
