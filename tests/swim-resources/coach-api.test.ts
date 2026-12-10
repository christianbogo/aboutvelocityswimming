import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), in: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ serverClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc, from: mocks.from }) }));
import { GET } from "@/app/api/coach/route";
import { coachMeets } from "@/lib/coach/meets";
import { readCoachSnapshot } from "@/lib/coach/server";
import type { MeetDefinition } from "@/lib/coach/types";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getUser.mockResolvedValue({ data: { user: { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: { athletes: [], swims: [], latestSwimDate: null }, error: null });
  const query = { select: mocks.select, eq: mocks.eq, in: mocks.in };
  mocks.from.mockReturnValue(query);
  mocks.select.mockReturnValue(query);
  mocks.eq.mockReturnValue(query);
  mocks.in.mockResolvedValue({ data: [], error: null });
});
afterEach(() => vi.restoreAllMocks());

describe("Coach API defense in depth", () => {
  it("reads separate best-time snapshots when exclusion and entry windows differ", async () => {
    const base = coachMeets.find((item): item is MeetDefinition => item.state !== "scheduled")!;
    const meet: MeetDefinition = { ...base, qualificationStart: "2026-10-01", exclusion: {
      label: "Sectional standard", minAge: 15, qualificationStart: null, qualificationEnd: null, source: base.source,
      cuts: [{ gender: "F", eventCode: "50_FR_SCY", timeMs: 24000 }],
    } };
    const main = { athletes: [], swims: [{ id: "in-window-best" }], latestSwimDate: "2026-11-01" };
    const exclusion = { athletes: [], swims: [{ id: "all-history-best" }], latestSwimDate: "2026-11-01" };
    mocks.rpc.mockResolvedValueOnce({ data: main, error: null }).mockResolvedValueOnce({ data: exclusion, error: null });
    const client = { rpc: mocks.rpc } as unknown as Parameters<typeof readCoachSnapshot>[0];
    expect(await readCoachSnapshot(client, meet)).toEqual({ ...main, exclusionSwims: exclusion.swims });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "coach_snapshot", { meet_date: meet.startDate, qualification_start: "2026-10-01", qualification_end: null });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "coach_snapshot", { meet_date: meet.startDate, qualification_start: null, qualification_end: null });
    mocks.rpc.mockReset().mockResolvedValue({ data: main, error: null });
    await readCoachSnapshot(client, { ...meet, qualificationStart: null });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    mocks.rpc.mockReset().mockResolvedValueOnce({ data: main, error: null }).mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    await expect(readCoachSnapshot(client, meet)).rejects.toThrow("Coach results are unavailable");
  });
  it("requires verified allowed identity even without the proxy", async () => {
    for (const user of [null, { email: "admin@example.com", email_confirmed_at: "2026-12-01" }, { email: "coach@velocity-swimming.com" }, { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01", is_anonymous: true }]) {
      mocks.getUser.mockResolvedValue({ data: { user }, error: null });
      const response = await GET(new Request("https://velocity.test/api/coach"));
      expect(response.status).toBe(user ? 403 : 401);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    }
  });
  it("returns only each roster athlete's family emails, even with matching names or no Times profile", async () => {
    const person = { name: "Same Name", group: "Seniors", gender: "F", age: 15 };
    mocks.rpc.mockResolvedValue({ data: {
      athletes: [
        { ...person, id: "roster-first", athleteId: "times-profile" },
        { ...person, id: "roster-second", athleteId: null },
        { ...person, id: "roster-empty", athleteId: null },
      ], swims: [], latestSwimDate: null,
    }, error: null });
    mocks.in.mockResolvedValue({ data: [
      { id: "roster-first", account: { emails: [{ email: " PARENT@example.com " }, { email: "parent@example.com" }, { email: "other@example.com" }] } },
      { id: "roster-second", account: { emails: [{ email: "second-family@example.com" }] } },
      { id: "roster-empty", account: { emails: [] } },
    ], error: null });
    const response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.report.athletes.map(({ athlete }: { athlete: { id: string; familyEmails: string[] } }) => ({ id: athlete.id, emails: athlete.familyEmails })))
      .toEqual([
        { id: "roster-first", emails: ["other@example.com", "parent@example.com"] },
        { id: "roster-second", emails: ["second-family@example.com"] },
        { id: "roster-empty", emails: [] },
      ]);
    expect(mocks.from).toHaveBeenCalledWith("workshare_athletes");
    expect(mocks.in).toHaveBeenCalledWith("id", ["roster-first", "roster-second", "roster-empty"]);
    expect(mocks.eq).toHaveBeenCalledWith("is_archived", false);
    expect(mocks.eq).toHaveBeenCalledWith("account.is_archived", false);
  });
  it("does not return a partial contact list or leak database details when family email lookup fails", async () => {
    mocks.rpc.mockResolvedValue({ data: {
      athletes: [{ id: "roster", athleteId: null, name: "Swimmer", group: "Seniors", gender: "F", age: 15 }],
      swims: [], latestSwimDate: null,
    }, error: null });
    mocks.in.mockResolvedValue({ data: null, error: { code: "57014", message: "private family contact detail" } });
    const response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private family contact detail");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private family contact detail");
  });
  it("queries the live scoped snapshot for every report request", async () => {
    for (let call = 0; call < 2; call++) {
      const response = await GET(new Request(`https://velocity.test/api/coach?meet=${coachMeets[0].id}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const body = await response.json();
      expect(body.report.meetId).toBe(coachMeets[0].id);
      expect(body.meets).toHaveLength(coachMeets.length);
      expect(body.refreshedAt).toBeTruthy();
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    const meet = coachMeets[0];
    if (meet.state === "scheduled") throw new Error("Expected a reviewed default meet");
    expect(mocks.rpc).toHaveBeenCalledWith("coach_snapshot", { meet_date: meet.startDate, qualification_start: meet.qualificationStart, qualification_end: meet.qualificationEnd });
  });
  it("generates the reviewed championship tab from live results and opening-day ages", async () => {
    const meet = coachMeets.find(candidate => candidate.id === "ies-sc-champs-2027");
    expect(meet).toBeDefined();
    const response = await GET(new Request(`https://velocity.test/api/coach?meet=${meet!.id}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ selectedMeetId: meet!.id, report: { meetId: meet!.id } });
    expect(mocks.rpc).toHaveBeenCalledWith("coach_snapshot", {
      meet_date: "2027-02-26", qualification_start: null, qualification_end: null,
    });
  });
  it("does not query the database for unknown meet IDs", async () => {
    expect((await GET(new Request("https://velocity.test/api/coach?meet=missing"))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("requests the Kona regular-entry window from live results", async () => {
    const response = await GET(new Request("https://velocity.test/api/coach?meet=nw-speedo-sectionals-kona-2027"));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("coach_snapshot", {
      meet_date: "2027-03-18", qualification_start: "2025-12-01", qualification_end: "2027-03-10",
    });
    expect(await response.json()).toMatchObject({ report: { meetId: "nw-speedo-sectionals-kona-2027" } });
  });
  it("fails closed with no stale report on a database or identity failure", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "private schema detail" } });
    let response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private schema detail");
    expect(console.error).toHaveBeenCalledWith("[velocity:coach] report failed", {
      code: "57014", durationMs: expect.any(Number),
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private schema detail");
    mocks.getUser.mockRejectedValue(new Error("Auth unavailable"));
    response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(503);
  });
});
