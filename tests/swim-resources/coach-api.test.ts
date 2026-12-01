import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ serverClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }) }));
import { GET } from "@/app/api/coach/route";
import { coachMeets } from "@/lib/coach/meets";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: { athletes: [], swims: [], latestSwimDate: null }, error: null });
});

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
    expect(mocks.rpc).toHaveBeenCalledWith("coach_snapshot", { meet_date: coachMeets[0].startDate, qualification_start: coachMeets[0].qualificationStart, qualification_end: coachMeets[0].qualificationEnd });
  });
  it("does not query the database for unknown meet IDs", async () => {
    expect((await GET(new Request("https://velocity.test/api/coach?meet=missing"))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("fails closed with no stale report on a database or identity failure", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "private schema detail" } });
    let response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private schema detail");
    mocks.getUser.mockRejectedValue(new Error("Auth unavailable"));
    response = await GET(new Request("https://velocity.test/api/coach"));
    expect(response.status).toBe(503);
  });
});
