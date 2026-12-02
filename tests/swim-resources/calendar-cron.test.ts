import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sync: vi.fn(), read: vi.fn(), invalidate: vi.fn() }));
vi.mock("@/lib/calendar-sync", () => ({ syncCalendar: mocks.sync }));
vi.mock("@/lib/calendar-server", () => ({
  CALENDAR_CACHE_TAG: "velocity-calendar-snapshot", getMonthCalendar: mocks.read,
}));
vi.mock("next/cache", () => ({ revalidateTag: mocks.invalidate }));
import { GET as cron } from "@/app/api/cron/calendar/route";
import { GET as calendar } from "@/app/api/calendar/route";

function request(authorization?: string) {
  return new Request("https://example.test/api/cron/calendar", {
    headers: authorization === undefined ? {} : { authorization },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "calendar-test-secret");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("rejects missing, incorrect, and differently sized credentials without doing any work", async () => {
  for (const authorization of [undefined, "", "calendar-test-secret", "Bearer wrong", "Bearer calendar-test-secret-extra"]) {
    const response = await cron(request(authorization));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.invalidate).not.toHaveBeenCalled();
});

it("fails closed if the deployment has no cron secret", async () => {
  vi.stubEnv("CRON_SECRET", undefined);
  expect((await cron(request("Bearer undefined"))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await cron(request("Bearer "))).status).toBe(401);
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("expires cached months only after a successful authorized sync", async () => {
  const result = { status: "synced", syncedAt: "2026-12-02T18:00:00Z", months: 37 };
  mocks.sync.mockResolvedValue(result);
  const response = await cron(request("Bearer calendar-test-secret"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(result);
  expect(mocks.sync).toHaveBeenCalledOnce();
  expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith("velocity-calendar-snapshot", { expire: 0 });
  expect(mocks.sync.mock.invocationCallOrder[0]).toBeLessThan(mocks.invalidate.mock.invocationCallOrder[0]);
});

it("does not invalidate saved events when a concurrent lease or backoff skips the job", async () => {
  mocks.sync.mockResolvedValue({ status: "skipped" });
  const response = await cron(request("Bearer calendar-test-secret"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "skipped" });
  expect(mocks.invalidate).not.toHaveBeenCalled();
});

it("keeps cached events and returns a safe failure response when synchronization fails", async () => {
  mocks.sync.mockRejectedValue(new Error("Private database diagnostics"));
  const response = await cron(request("Bearer calendar-test-secret"));
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "Calendar sync failed; saved events retained." });
  expect(mocks.invalidate).not.toHaveBeenCalled();
});

it("returns saved events and freshness metadata through the public calendar endpoint", async () => {
  const result = { events: [], syncedAt: "2026-12-02T18:00:00Z", stale: false };
  mocks.read.mockResolvedValue(result);
  const response = await calendar(new Request("https://example.test/api/calendar?month=2026-12"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith("2026-12");
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("rejects invalid months before reading storage and retains historical navigation", async () => {
  for (const query of ["", "?month=2026-13", "?month=1899-12", "?month=2100-01", "?month=2026-1"]) {
    expect((await calendar(new Request(`https://example.test/api/calendar${query}`))).status).toBe(400);
  }
  expect(mocks.read).not.toHaveBeenCalled();
  mocks.read.mockResolvedValue({ events: [], syncedAt: "2026-12-02T18:00:00Z", stale: true });
  expect((await calendar(new Request("https://example.test/api/calendar?month=1900-01"))).status).toBe(200);
  expect((await calendar(new Request("https://example.test/api/calendar?month=2099-12"))).status).toBe(200);
  expect(mocks.read.mock.calls).toEqual([["1900-01"], ["2099-12"]]);
});

it("does not start a Google synchronization when saved storage is unavailable", async () => {
  mocks.read.mockRejectedValue(new Error("Private database diagnostics"));
  const response = await calendar(new Request("https://example.test/api/calendar?month=2026-12"));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("Private database diagnostics");
  expect(mocks.sync).not.toHaveBeenCalled();
});
