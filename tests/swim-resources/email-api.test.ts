import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), anonymousRpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  serverClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: mocks.anonymousRpc }) }));
import { GET, PUT } from "@/app/api/email/route";
import * as connection from "@/app/api/email/connection/route";
import { POST as mcp } from "@/app/api/mcp/email/route";

const owner = { email: "christiancutter02@gmail.com", email_confirmed_at: "2026-01-01" };
const token = "vem_" + "x".repeat(43);
const campaign = {
  id: "00000000-0000-4000-8000-000000000001",
  revision: 3,
  content: {
    name: "Fixture",
    shared: { from: "coach@example.test", cc: "", bcc: "", subject: "Hi", body: "Private text" },
    drafts: [],
  },
};
function request(method: string, body?: string, headers: Record<string, string> = {}, path = "/api/email") {
  return new Request("https://velocity.test" + path, {
    method, body,
    headers: { host: "velocity.test", origin: "https://velocity.test", "content-type": "application/json", ...headers },
  });
}
const keyRequest = (method: string, headers?: Record<string, string>) =>
  request(method, undefined, headers, "/api/email/connection");
function expectPrivate(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: owner }, error: null });
});
afterEach(() => vi.restoreAllMocks());

describe("Email cookie routes independent of the proxy", () => {
  it.each([{ name: "AuthRetryableFetchError" }, { status: 429 }, { status: 503 }])(
    "retains unsaved work when authentication is temporarily unavailable, case %#", async (error) => {
      mocks.getUser.mockResolvedValue({ data: { user: null }, error });
      expectPrivate(await PUT(request("PUT", JSON.stringify(campaign))), 503);
      expectPrivate(await connection.POST(keyRequest("POST")), 503);
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { ...owner, email_confirmed_at: null },
    { ...owner, is_anonymous: true },
    { ...owner, email: "christiancuttero2@gmail.com" },
    { ...owner, email: "coach@velocity-swimming.com", staff: true, user_metadata: owner },
  ])("requires the verified owner for reads, writes and key management, case %#", async (user) => {
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    const status = user ? 403 : 401;
    expectPrivate(await GET(request("GET")), status);
    expectPrivate(await PUT(request("PUT", JSON.stringify(campaign))), status);
    expectPrivate(await connection.GET(keyRequest("GET")), status);
    expectPrivate(await connection.POST(keyRequest("POST")), status);
    expectPrivate(await connection.DELETE(keyRequest("DELETE")), status);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects foreign origins and malformed or unsafe saves before storage", async () => {
    const foreign = { origin: "https://outside.test" };
    expectPrivate(await PUT(request("PUT", JSON.stringify(campaign), foreign)), 403);
    expectPrivate(await connection.POST(keyRequest("POST", foreign)), 403);
    expectPrivate(await connection.DELETE(keyRequest("DELETE", foreign)), 403);
    expectPrivate(await PUT(request("PUT", "{")), 400);
    expectPrivate(await PUT(request("PUT", "{}", { "content-type": "text/plain" })), 415);
    expectPrivate(await PUT(request("PUT", "{}", { "content-length": "9999999" })), 413);
    const shared = { ...campaign.content.shared, subject: "Hello\r\nBcc: hidden@example.test" };
    for (const bad of [{ ...campaign, send: true }, { ...campaign, content: { ...campaign.content, shared } }]) {
      expectPrivate(await PUT(request("PUT", JSON.stringify(bad))), 400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("passes the original revision, reports conflicts and withholds sensitive errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [code, status] of [["40001", 409], ["42501", 403], ["57014", 503]] as const) {
      mocks.rpc.mockResolvedValueOnce({ data: null, error: { code, message: token + campaign.content.shared.body } });
      const response = await PUT(request("PUT", JSON.stringify(campaign)));
      expectPrivate(response, status);
      expect(await response.text()).not.toMatch(/vem_|Private text/);
    }
    expect(mocks.rpc).toHaveBeenCalledWith("email_workspace", {
      p_action: "save", p_id: campaign.id, p_revision: campaign.revision, p_content: campaign.content,
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/vem_|Private text/);
  });

  it("displays a key once, sends only its digest to storage and supports explicit revocation", async () => {
    const expiresAt = "2027-01-30T00:00:00Z";
    mocks.rpc.mockResolvedValue({ data: { expiresAt }, error: null });
    const rotation = await connection.POST(keyRequest("POST"));
    expectPrivate(rotation, 200);
    const { token: issued } = await rotation.json();
    expect(issued).toMatch(/^vem_[A-Za-z0-9_-]{43}$/);
    expect(mocks.rpc).toHaveBeenCalledWith("email_connection", {
      p_action: "rotate", p_hash: createHash("sha256").update(issued).digest("hex"),
    });
    const status = await connection.GET(keyRequest("GET"));
    expectPrivate(status, 200);
    expect(await status.json()).toEqual({ expiresAt });
    mocks.rpc.mockResolvedValue({ data: { expiresAt: null }, error: null });
    const revoke = await connection.DELETE(keyRequest("DELETE"));
    expectPrivate(revoke, 200);
    expect(await revoke.json()).toEqual({ expiresAt: null });
    expect(mocks.rpc).toHaveBeenLastCalledWith("email_connection", { p_action: "revoke" });
  });

  it("does not revoke a credential when Next delegates HEAD to the GET handler", async () => {
    mocks.rpc.mockResolvedValue({ data: { expiresAt: null }, error: null });
    expectPrivate(await connection.GET(keyRequest("HEAD")), 200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("email_connection", { p_action: "status" });
  });

  it("withholds the generated credential if the rotation fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: token } });
    const response = await connection.POST(keyRequest("POST"));
    expectPrivate(response, 503);
    expect(await response.text()).not.toContain("vem_");
  });
});

describe("Email MCP authentication", () => {
  it("rejects cookie-only, malformed and cross-origin access before a database call", async () => {
    const bearer = "Bearer " + token;
    const post = (headers: Record<string, string>) => mcp(request("POST", "{}", headers, "/api/mcp/email"));
    expectPrivate(await post({ cookie: "session=owner" }), 401);
    expectPrivate(await post({ authorization: bearer + "x" }), 401);
    expectPrivate(await post({ authorization: bearer, origin: "https://outside.test" }), 403);
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.anonymousRpc).not.toHaveBeenCalled();
  });

  it("rechecks the scoped key with an anonymous client even for protocol requests", async () => {
    const message = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
    const post = () => mcp(new Request("https://velocity.test/api/mcp/email", {
      method: "POST", body: message,
      headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream" },
    }));
    mocks.anonymousRpc.mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "42501", message: token } });
    expectPrivate(await post(), 200);
    const denied = await post();
    expectPrivate(denied, 401);
    expect(denied.headers.get("www-authenticate")).toContain("Bearer");
    expect(await denied.text()).not.toContain(token);
    expect(mocks.anonymousRpc).toHaveBeenCalledTimes(2);
    expect(mocks.anonymousRpc).toHaveBeenCalledWith("email_workspace", { p_action: "authorize", p_token: token });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
