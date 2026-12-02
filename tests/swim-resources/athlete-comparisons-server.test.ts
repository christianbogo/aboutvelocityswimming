import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  rpc: vi.fn(),
  abort: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
import { readAthleteComparisons } from "@/lib/times/comparisons";
const snapshot = { status: "ready", topEvents: [], nemeses: [] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-fixture");
  mocks.createClient.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockReturnValue({ abortSignal: mocks.abort });
  mocks.abort.mockResolvedValue({ data: snapshot, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses a publishable read-only RPC and rereads the durable snapshot after invalidation", async () => {
  expect(await readAthleteComparisons("a", "ALL")).toEqual(snapshot);
  mocks.abort.mockResolvedValue({
    data: { ...snapshot, status: "pending" },
    error: null,
  });
  expect(await readAthleteComparisons("a", "ALL")).toMatchObject({
    status: "pending",
  });
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.rpc).toHaveBeenCalledWith("athlete_comparisons", {
    athlete_id: "a",
    selected_course: "ALL",
  });
  const [url, key, options] = mocks.createClient.mock.calls[0];
  expect([url, key]).toEqual([
    "https://fixture.supabase.co",
    "publishable-fixture",
  ]);
  expect(options.auth.persistSession).toBe(false);
  const fetch = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", fetch);
  await options.global.fetch(
    "https://fixture.supabase.co/rest/v1/rpc/athlete_comparisons",
    { cache: "force-cache" },
  );
  expect(fetch.mock.lastCall?.[1].cache).toBe("no-store");
});

it("propagates cancellation and rejects errors or missing snapshots", async () => {
  const controller = new AbortController();
  await readAthleteComparisons("a", "SCY", controller.signal);
  const signal = mocks.abort.mock.lastCall?.[0] as AbortSignal;
  expect(signal.aborted).toBe(false);
  controller.abort();
  expect(signal.aborted).toBe(true);
  mocks.abort.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
  await expect(readAthleteComparisons("a", "SCY")).rejects.toEqual({
    code: "57014",
  });
  mocks.abort.mockResolvedValueOnce({ data: null, error: null });
  await expect(readAthleteComparisons("a", "SCY")).rejects.toThrow(
    "Invalid athlete comparison response",
  );
});
