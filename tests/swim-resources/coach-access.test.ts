import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { canAccessToolsPath, getToolsCapabilities, isCoach } from "@/lib/tools-access";
import { getAvailableTools } from "@/lib/tool-directory";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }) }));
import { config, proxy } from "@/proxy";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://backend.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-key");
});

describe("Coach identity and navigation", () => {
  it.each(["christiancutter02@gmail.com", "coachchristian@velocity-swimming.com", "COACH@VELOCITY-SWIMMING.COM"])("permits the verified identity %s", (email) => {
    expect(isCoach(email, true)).toBe(true);
    expect(isCoach(email, false)).toBe(false);
    const identity = { email, emailVerified: true, staff: false };
    expect(canAccessToolsPath("/tools/coach", identity)).toBe(true);
    expect(canAccessToolsPath("/api/coach", identity)).toBe(true);
  });
  it.each(["coach@velocity-swimming.com.evil.test", "coach@sub.velocity-swimming.com", "coach@@velocity-swimming.com", "christiancutter02+coach@gmail.com", "admin@example.com"])("denies unrelated staff or lookalike %s", (email) => {
    const identity = { email, emailVerified: true, staff: true, workshareStaff: true };
    expect(canAccessToolsPath("/tools/coach", identity)).toBe(false);
    expect(getAvailableTools(getToolsCapabilities(identity)).map(([id]) => id)).not.toContain("coach");
  });
  it("places Coach immediately after Admin without exposing Data to domain coaches", () => {
    const ids = getAvailableTools(getToolsCapabilities({ email: "coach@velocity-swimming.com", emailVerified: true, staff: false, workshareStaff: true })).map(([id]) => id);
    expect(ids[ids.indexOf("admin") + 1]).toBe("coach");
    expect(ids).not.toContain("data");
  });
});

describe("Coach proxy", () => {
  it.each(["/tools/coach", "/api/coach"])("guards direct and prefetched access to %s", async (path) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })).toBe(true);
    const request = new NextRequest(`https://velocity.test${path}`, { headers: { rsc: "1", "next-router-prefetch": "1" } });
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const denied = await proxy(request);
    expect(denied.status).toBe(path.startsWith("/api/") ? 401 : 307);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    mocks.getUser.mockResolvedValue({ data: { user: { email: "coach@velocity-swimming.com", email_confirmed_at: "2026-12-01" } }, error: null });
    expect((await proxy(request)).headers.get("x-middleware-next")).toBe("1");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.getUser.mockResolvedValue({ data: { user: { email: "admin@example.com", email_confirmed_at: "2026-12-01", user_metadata: { email: "coach@velocity-swimming.com" } } }, error: null });
    expect((await proxy(request)).status).toBe(path.startsWith("/api/") ? 403 : 307);
  });
});
