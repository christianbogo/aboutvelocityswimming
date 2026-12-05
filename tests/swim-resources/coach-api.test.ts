import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ serverClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }) }));
import { GET } from "@/app/api/coach/route";
import { coachMeets } from "@/lib/coach/meets";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getUser.mockResolvedValue({ data: { user: { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: { athletes: [], swims: [], latestSwimDate: null }, error: null });
});
afterEach(() => vi.restoreAllMocks());

describe("Coach API defense in depth", () => {
  it("requires verified allowed identity even without the proxy", async () => {
    for (const user of [null, { email: "admin@example.com", email_confirmed_at: "2026-12-01" }, { email: "coach@velocity-swimming.com" }, { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01", is_anonymous: true }]) {
      mocks.getUser.mockResolvedValue({ data: { user }, error: null });
      const response = await GET(new Request("https://velocity.test/api/coach"));
      expect(response.status).toBe(user ? 403 : 401);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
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
  it("returns the scheduled championship tab without reading athlete results", async () => {
    const meet = coachMeets.find(candidate => candidate.state === "scheduled");
    expect(meet).toBeDefined();
    const response = await GET(new Request(`https://velocity.test/api/coach?meet=${meet!.id}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ selectedMeetId: meet!.id, report: null });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not query the database for unknown meet IDs", async () => {
    expect((await GET(new Request("https://velocity.test/api/coach?meet=missing"))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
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
