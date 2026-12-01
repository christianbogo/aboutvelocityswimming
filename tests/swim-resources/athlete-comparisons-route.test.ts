import { beforeEach, expect, it, vi } from "vitest";
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/times/comparisons", () => ({ readAthleteComparisons: read }));
import { GET } from "@/app/api/times/comparisons/route";
import { canAccessToolsPath } from "@/lib/tools-access";

const request = (query: string) =>
  new Request(`https://example.test/api/times/comparisons?${query}`);
const pending = {
  athleteId: "a",
  course: "ALL",
  status: "pending",
  updatedAt: null,
  windowStart: "2024-12-01",
  windowEnd: "2026-12-01",
  similar: [],
  nemeses: [],
};
beforeEach(() => vi.resetAllMocks());

it("allows verified Times users through the existing route access boundary", () => {
  expect(canAccessToolsPath("/api/times/comparisons", null)).toBe(false);
  expect(
    canAccessToolsPath("/api/times/comparisons", {
      email: "member@example.test",
      emailVerified: true,
      staff: false,
    }),
  ).toBe(true);
});

it("rejects invalid selections without touching the database", async () => {
  for (const query of [
    "",
    "athlete=",
    "athlete=%20",
    "athlete=%00",
    `athlete=${"a".repeat(1501)}`,
    "athlete=a&course=yards",
    "athlete=a&course=",
  ]) {
    const response = await GET(request(query));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
  expect(read).not.toHaveBeenCalled();
});

it("reads only the snapshot for each course and returns cold status without computing", async () => {
  for (const course of ["ALL", "SCY", "LCM", "SCM"]) {
    read.mockResolvedValue({ ...pending, course });
    const req = request(
      `athlete=%20a%20&course=${course}&team=private&refresh=true`,
    );
    const response = await GET(req);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(read).toHaveBeenLastCalledWith("a", course, req.signal);
    expect(await response.json()).toEqual({ ...pending, course });
  }
  read.mockResolvedValue(pending);
  await GET(request("athlete=a"));
  expect(read.mock.lastCall?.slice(0, 2)).toEqual(["a", "ALL"]);
});

it("isolates failures, excludes internal details, and allows a later successful read", async () => {
  read.mockRejectedValueOnce(new Error("private SQL details"));
  const response = await GET(request("athlete=a"));
  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("60");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).not.toContain("private SQL");
  read.mockResolvedValueOnce(pending);
  expect((await GET(request("athlete=a"))).status).toBe(200);
});
