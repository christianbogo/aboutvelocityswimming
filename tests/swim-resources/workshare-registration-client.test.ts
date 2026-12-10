// @vitest-environment jsdom

import { createElement } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RegistrationPanel } from "@/features/workshare/components/admin/RegistrationPanel";
import type {
  RegistrationChange,
  RegistrationReview,
} from "@/features/workshare/lib/registration";

vi.mock("@/hooks/useUpdateBlocker", () => ({ useUpdateBlocker: vi.fn() }));

const change: RegistrationChange = {
  key: "a".repeat(64),
  accountId: "family",
  accountName: "Example Family",
  title: "Update account",
  rows: [2],
  fields: [{ label: "Account name", before: "Example Family", after: "example family" }],
};
let review: RegistrationReview;
let post: ReturnType<typeof vi.fn<(body: unknown) => Promise<Response>>>;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

function result(data: unknown, status = 200) {
  return new Response(JSON.stringify(status === 200 ? { data } : { error: data }), { status });
}

beforeEach(() => {
  review = {
    revision: "export-revision",
    filename: "export.xlsx",
    accountCount: 1,
    rowCount: 1,
    pending: [change],
    archived: [],
    declined: [],
  };
  post = vi.fn<(body: unknown) => Promise<Response>>(async () => result(true));
  fetchMock = vi.fn<typeof fetch>(async (_url, options) => {
    if (options?.method === "POST") return post(JSON.parse(options.body as string));
    return result(review);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function panel(onBusyChange = vi.fn()) {
  return render(createElement(RegistrationPanel, {
    onBusyChange,
    onApproved: vi.fn(),
    onOpenAccount: vi.fn(),
  }));
}

it("always declines a pending change once and shows the saved preference in Declined", async () => {
  let finish!: (response: Response) => void;
  post.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
  const busy = vi.fn();
  const screen = panel(busy);
  const button = await screen.findByRole("button", { name: "Always decline" });
  expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(post).toHaveBeenCalledExactlyOnceWith({
    action: "always_declined",
    key: change.key,
    revision: review.revision,
    expected: null,
  });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(true);

  review = { ...review, pending: [], declined: [{ ...change, decision: "always_declined", current: true }] };
  await act(async () => finish(result(true)));
  await screen.findByText("No pending registration changes.");
  expect(screen.getByRole("status").textContent).toBe("These exact changes will be automatically declined in future exports.");
  expect(busy).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: "Declined (1)" }));
  expect(screen.getByText("Always declined")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Stop always declining" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Always decline" })).toBeNull();
});

it("sends the permanent decision status when stopping always decline", async () => {
  review = { ...review, pending: [], declined: [{ ...change, decision: "always_declined", current: true }] };
  const screen = panel();
  fireEvent.click(await screen.findByRole("button", { name: "Declined (1)" }));
  post.mockImplementationOnce(async () => {
    review = { ...review, pending: [change], declined: [] };
    return result(true);
  });
  fireEvent.click(screen.getByRole("button", { name: "Stop always declining" }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith({
    action: "restore",
    key: change.key,
    revision: review.revision,
    expected: "always_declined",
  }));
  await screen.findByText("No declined changes.");
  expect(screen.getByRole("status").textContent).toBe("Always decline removed. Matching changes can be reviewed again.");
  fireEvent.click(screen.getByRole("button", { name: "Pending (1)" }));
  expect(screen.getByRole("button", { name: "Always decline" })).toBeTruthy();
});

it("can upgrade an existing ordinary decline without returning it to pending first", async () => {
  review = { ...review, pending: [], declined: [{ ...change, decision: "declined", current: true }] };
  const screen = panel();
  fireEvent.click(await screen.findByRole("button", { name: "Declined (1)" }));
  fireEvent.click(screen.getByRole("button", { name: "Always decline" }));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith({
    action: "always_declined",
    key: change.key,
    revision: review.revision,
    expected: "declined",
  }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Always decline" }) as HTMLButtonElement).disabled).toBe(false));
});

it("keeps the pending proposal visible if saving always decline fails", async () => {
  post.mockResolvedValueOnce(result("This decision changed. Refresh the review.", 409));
  const screen = panel();
  fireEvent.click(await screen.findByRole("button", { name: "Always decline" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("This decision changed. Refresh the review.");
  expect(screen.getByRole("heading", { name: change.title })).toBeTruthy();
  expect(screen.queryByText("Always declined")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("requires ambiguous identities to be resolved before remembering a decline", async () => {
  review.pending = [{ ...change, manual: "Household identity needs a manual check." }];
  const screen = panel();
  await screen.findByText("Household identity needs a manual check.");
  expect(screen.queryByRole("button", { name: "Always decline" })).toBeNull();
  expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
});
