import { describe, expect, it } from "vitest";
import { readCoachSelection, writeCoachSelection } from "@/lib/coach/url-state";

describe("Coach URL state", () => {
  it("round trips the entire shareable report and preserves other query parameters", () => {
    const selection = {
      meet: "report:wa-open-2027", view: "close" as const, search: "Avery & Blake", group: "Age Groupers",
      event: "50-free", alreadyIn: true, athlete: "athlete/id", generated: true,
      breakdownView: "athletes" as const, athleteSort: "name" as const, expandedEvent: null,
    };
    const params = writeCoachSelection(new URLSearchParams("other=preserved"), selection);
    expect(readCoachSelection(params, "report:default")).toEqual(selection);
    expect(params.get("other")).toBe("preserved");
  });
  it("defaults retired views and drops legacy thresholds without changing the close view", () => {
    expect(readCoachSelection(new URLSearchParams("view=review&alreadyIn=false"), "report:next")).toMatchObject({
      meet: "report:next", view: "qualified", alreadyIn: false, generated: false,
    });
    const params = new URLSearchParams("view=close&close=1&alreadyIn=1");
    const selection = readCoachSelection(params, "report:next");
    expect(selection).toEqual(readCoachSelection(new URLSearchParams("view=close&alreadyIn=1"), "report:next"));
    const next = writeCoachSelection(params, selection);
    expect(next.has("close")).toBe(false);
    expect(next.get("view")).toBe("close");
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
