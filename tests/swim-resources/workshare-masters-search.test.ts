import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), from: vi.fn(), ilike: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  serverClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc, from: mocks.from }),
}));
import { GET } from "@/app/api/workshare/athletes/route";

const request = (query: string) => new Request(`https://velocity.example/api/workshare/athletes?mastersSearch=${encodeURIComponent(query)}`);
describe("staff Masters profile search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "staff", email_confirmed_at: "2026-12-08" } } });
    mocks.rpc.mockResolvedValue({ data: true });
    const chain = {
      select: vi.fn().mockReturnThis(), ilike: mocks.ilike.mockReturnThis(),
      order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [{ id: "usms-A1234", name: "Example Swimmer" }] }),
    };
    mocks.from.mockReturnValue(chain);
  });

  it("searches only Masters identities and keeps wildcard input literal", async () => {
    const response = await GET(request(" Example_100% "));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith("masters_athletes");
    expect(mocks.ilike).toHaveBeenCalledWith("name", "%Example\\_100\\%%");
    expect(await response.json()).toEqual({ data: [{
      id: "usms-A1234", name: "Example Swimmer", teamName: "Velocity Swimming Masters",
    }] });
  });

  it.each(["", "a", "a".repeat(101)])("bounds the query before database search: %s", async query => {
    expect((await GET(request(query))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("requires staff access before profile lookup", async () => {
    mocks.rpc.mockResolvedValue({ data: false });
    expect((await GET(request("Example"))).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
