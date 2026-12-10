import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  serverClient: async () => ({
    rpc: mocks.rpc,
    auth: { getUser: mocks.getUser },
  }),
}));
import { GET, POST } from "@/app/api/workshare/registration/route";
import { emptyAccount, type WorkshareAccount } from "@/features/workshare/lib/accounts";
import type {
  Decision,
  RegistrationChange,
  RegistrationFile,
  RegistrationReview,
} from "@/features/workshare/lib/registration";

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
  { status: Decision; change: RegistrationChange }
> = {};
let source: RegistrationFile;
let accounts: WorkshareAccount[];
let currentRevision: string;
interface ReviewCommand {
  action: string;
  source?: RegistrationFile;
  key?: string;
  change?: RegistrationChange;
  save?: WorkshareAccount;
}
beforeEach(() => {
  vi.resetAllMocks();
  for (const key of Object.keys(decisions)) delete decisions[key];
  source = structuredClone({ filename: "export.xlsx", rows: [row] });
  accounts = structuredClone([account]);
  currentRevision = revision;
  mocks.getUser.mockResolvedValue({
    data: { user: { email_confirmed_at: "verified" } },
  });
  mocks.rpc.mockImplementation(async (name: string, args?: { input: ReviewCommand }) => {
    if (name === "review_workshare_registration") {
      const command = args!.input;
      if (command.action === "upload") {
        source = structuredClone(command.source!);
        currentRevision = "54b70e46-4fe1-4acd-a8d6-b1ce399aeb73";
      } else if (["archived", "declined", "always_declined"].includes(command.action)) {
        decisions[command.key!] = {
          status: command.action as Decision,
          change: structuredClone(command.change!),
        };
      } else if (command.action === "approve") {
        accounts = accounts.map((item) => item.id === command.save!.id
          ? { ...item, ...structuredClone(command.save!) }
          : item);
        delete decisions[command.key!];
      } else {
        delete decisions[command.key!];
      }
      return { data: null };
    }
    return { data: structuredClone(({
        is_workshare_staff: true,
        list_workshare_accounts: accounts,
        read_workshare_registration: {
          revision: currentRevision,
          source,
          decisions,
        },
      } as Record<string, unknown>)[name]) };
  });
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
async function load(): Promise<RegistrationReview> {
  return (await (await GET(new Request(url))).json()).data;
}

it("requires a resolved identity before always declining a manual match", async () => {
  accounts.push({ ...structuredClone(account), id: "other-family" });
  const change = (await load()).pending[0];
  expect(change.manual).toBeTruthy();
  expect((await post({
    action: "always_declined",
    revision,
    key: change.key,
    expected: null,
  })).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalledWith("review_workshare_registration", expect.anything());
});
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
      expectedDecisions: {},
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

it("persists server-generated Always decline rules across uploads and preserves names on later approvals", async () => {
  const sibling = {
    id: "sibling",
    fullName: "Other Member",
    trainingGroup: row.group,
    timesAthleteId: null,
    isArchived: false,
  };
  accounts[0].athletes = [
    { ...account.athletes[0], trainingGroup: row.group },
    sibling,
  ];
  source.rows = [
    { ...row, accountName: "household", athleteName: "team member" },
    { ...row, row: 3, accountName: "household", athleteName: sibling.fullName },
  ];
  const changes = (await load()).pending;
  expect(changes).toHaveLength(2);
  for (const change of changes) {
    expect(change.ruleKeys).toHaveLength(1);
    const expectedDecisions = structuredClone(decisions);
    expect((await post({
      action: "always_declined",
      revision,
      key: change.key,
      expected: null,
      change: { ...change, ruleKeys: ["attacker-rule"], fields: [] },
      ruleKeys: ["attacker-rule"],
      expectedDecisions: { tampered: true },
    })).status).toBe(200);
    expect(mocks.rpc).toHaveBeenLastCalledWith("review_workshare_registration", {
      input: {
        action: "always_declined",
        revision,
        key: change.key,
        expected: null,
        expectedDecisions,
        change,
      },
    });
  }
  expect((await load()).pending).toEqual([]);
  expect((await load()).declined).toEqual(changes.map((change) => ({
    ...change,
    decision: "always_declined",
    current: true,
  })));

  const reorderedRows = source.rows.toReversed().map((item, index) => ({ ...item, row: index + 20 }));
  expect((await post({
    action: "upload",
    revision,
    source: { filename: "next-export.xlsx", rows: reorderedRows },
  })).status).toBe(200);
  const reloaded = await load();
  expect(reloaded.pending).toEqual([]);
  expect(reloaded.declined).toHaveLength(2);
  expect(reloaded.declined.every((change) => change.current && change.decision === "always_declined")).toBe(true);
  expect(reloaded.declined.find((change) => change.title === "Update team member")!.rows).toEqual([21]);

  expect((await post({
    action: "upload",
    revision: reloaded.revision,
    source: {
      filename: "changed-group.xlsx",
      rows: reorderedRows.map((item) => item.athleteName === "team member" ? { ...item, group: "Juniors" } : item),
    },
  })).status).toBe(200);
  const groupReview = await load();
  expect(groupReview.pending).toHaveLength(1);
  expect(groupReview.pending[0].fields).toEqual([
    { label: "Practice group", before: "Prep", after: "Juniors" },
  ]);
  const expectedDecisions = structuredClone(decisions);
  expect((await post({
    action: "approve",
    revision: groupReview.revision,
    key: groupReview.pending[0].key,
    expected: null,
  })).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("review_workshare_registration", {
    input: expect.objectContaining({
      expectedDecisions,
      save: expect.objectContaining({
        fullName: "Household",
        athletes: [
          { ...account.athletes[0], trainingGroup: "Juniors" },
          sibling,
        ],
      }),
    }),
  });
  expect((await load()).pending).toEqual([]);
});

it("restores Always decline decisions and rejects stale expected statuses", async () => {
  const change = (await load()).pending[0];
  expect((await post({ action: "always_declined", revision, key: change.key, expected: null })).status).toBe(200);
  const expectedDecisions = structuredClone(decisions);
  mocks.rpc.mockClear();
  for (const expected of [null, "declined"]) {
    expect((await post({ action: "restore", revision, key: change.key, expected })).status).toBe(409);
  }
  expect((await post({ action: "always_declined", revision, key: change.key, expected: "always_declined" })).status).toBe(409);
  expect(mocks.rpc).not.toHaveBeenCalledWith("review_workshare_registration", expect.anything());

  expect((await post({ action: "restore", revision, key: change.key, expected: "always_declined" })).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("review_workshare_registration", {
    input: {
      action: "restore",
      revision,
      key: change.key,
      expected: "always_declined",
      expectedDecisions,
    },
  });
  const review = await load();
  expect(review.pending).toEqual([change]);
  expect(review.declined).toEqual([]);
});

it("upgrades a current legacy decline using regenerated rules instead of caller-supplied rules", async () => {
  const change = (await load()).pending[0];
  const legacy = { ...change };
  delete legacy.ruleKeys;
  decisions[change.key] = { status: "declined", change: legacy };
  const expectedDecisions = structuredClone(decisions);
  expect((await load()).declined[0]).toMatchObject({ current: true, decision: "declined" });
  expect((await post({
    action: "always_declined",
    revision,
    key: change.key,
    expected: "declined",
    change: { ruleKeys: ["attacker-rule"] },
  })).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("review_workshare_registration", {
    input: {
      action: "always_declined",
      revision,
      key: change.key,
      expected: "declined",
      expectedDecisions,
      change,
    },
  });
  expect((await load()).declined[0].decision).toBe("always_declined");
});

it("rejects a legacy decline upgrade when its original request no longer matches", async () => {
  const change = (await load()).pending[0];
  const legacy = { ...change };
  delete legacy.ruleKeys;
  decisions[change.key] = { status: "declined", change: legacy };
  source.rows[0].group = "Juniors";
  expect((await post({
    action: "always_declined",
    revision,
    key: change.key,
    expected: "declined",
    change,
  })).status).toBe(409);
  expect(mocks.rpc).not.toHaveBeenCalledWith("review_workshare_registration", expect.anything());
});

it("retains ordinary decline decisions without turning them into field rules", async () => {
  const change = (await load()).pending[0];
  expect((await post({ action: "declined", revision, key: change.key, expected: null })).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("review_workshare_registration", {
    input: {
      action: "declined",
      revision,
      key: change.key,
      expected: null,
      expectedDecisions: {},
      change,
    },
  });
  expect((await post({
    action: "upload",
    revision,
    source: { filename: "later-export.xlsx", rows: [{ ...row, row: 33 }] },
  })).status).toBe(200);
  const review = await load();
  expect(review.pending).toEqual([]);
  expect(review.declined[0]).toMatchObject({ decision: "declined", current: true, rows: [33] });
  source.rows[0].athleteName = "team member";
  const changed = await load();
  expect(changed.pending[0].fields.map((field) => field.label)).toEqual(["Name", "Practice group"]);
  expect(changed.declined[0].current).toBe(false);
});
