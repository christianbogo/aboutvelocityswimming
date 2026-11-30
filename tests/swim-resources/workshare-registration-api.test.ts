import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  serverClient: async () => ({
    rpc: mocks.rpc,
    auth: { getUser: mocks.getUser },
  }),
}));
import { GET, POST } from "@/app/api/workshare/registration/route";
import { emptyAccount } from "@/features/workshare/lib/accounts";
import type { RegistrationChange } from "@/features/workshare/lib/registration";

const url = "http://localhost/api/workshare/registration";
const revision = "61bb818d-e1ec-44dd-b422-c6153063fe52";
const row = {
  row: 2,
  accountName: "Household",
  primaryEmail: "parent@example.test",
  emails: ["parent@example.test"],
  athleteName: "Team Member",
  group: "Prep",
  accountArchived: false,
  athleteArchived: false,
};
const account = {
  ...emptyAccount(),
  id: "family",
  updatedAt: "2026-11-30T18:00:00+00:00",
  emails: row.emails,
  fullName: row.accountName,
  athletes: [
    {
      id: "athlete",
      fullName: row.athleteName,
      trainingGroup: "Other",
      timesAthleteId: "linked",
      isArchived: false,
    },
  ],
};
const decisions: Record<
  string,
  { status: string; change: RegistrationChange }
> = {};
beforeEach(() => {
  vi.resetAllMocks();
  for (const key of Object.keys(decisions)) delete decisions[key];
  mocks.getUser.mockResolvedValue({
    data: { user: { email_confirmed_at: "verified" } },
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: (
      {
        is_workshare_staff: true,
        list_workshare_accounts: [account],
        read_workshare_registration: {
          revision,
          source: { filename: "export.xlsx", rows: [row] },
          decisions,
        },
        review_workshare_registration: null,
      } as Record<string, unknown>
    )[name],
  }));
});
function post(body: object, origin = "http://localhost") {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { origin, host: "localhost" },
      body: JSON.stringify(body),
    }),
  );
}
async function load() {
  return (await (await GET(new Request(url))).json()).data;
}
it("accepts only same-origin staff writes and rejects stale export reviews", async () => {
  expect((await post({}, "https://example.test")).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(
    (
      await post({
        action: "upload",
        revision: null,
        source: { filename: "example.xlsx", rows: [row] },
      })
    ).status,
  ).toBe(409);
  expect(mocks.rpc).not.toHaveBeenCalledWith(
    "review_workshare_registration",
    expect.anything(),
  );
  mocks.rpc.mockResolvedValueOnce({ data: false });
  expect((await GET(new Request(url))).status).toBe(403);
});
it("sends only the reviewed roster change to the transactional writer", async () => {
  const change = (await load()).pending[0];
  expect(change).not.toHaveProperty("save");
  expect(
    (
      await post({
        action: "approve",
        revision,
        key: change.key,
        expected: null,
        save: { fullName: "Unreviewed edit" },
      })
    ).status,
  ).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("review_workshare_registration", {
    input: expect.objectContaining({
      versions: { family: account.updatedAt },
      save: {
        id: "family",
        updatedAt: account.updatedAt,
        fullName: account.fullName,
        isArchived: false,
        emails: account.emails,
        athletes: [{ ...account.athletes[0], trainingGroup: "Prep" }],
      },
    }),
  });
});
it("retains archived proposals for manual fixing and detects a second reviewer's decision", async () => {
  const change = (await load()).pending[0];
  decisions[change.key] = { status: "archived", change };
  const review = await load();
  expect(review.pending).toEqual([]);
  expect(review.archived[0]).toMatchObject({ ...change, current: true });
  expect(
    (
      await post({
        action: "approve",
        revision,
        key: change.key,
        expected: null,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await post({
        action: "resolve",
        revision,
        key: change.key,
        expected: "archived",
      })
    ).status,
  ).toBe(409);
});
