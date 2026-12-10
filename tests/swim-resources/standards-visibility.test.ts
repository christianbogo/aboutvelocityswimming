// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStandards } from "@/components/collection/use-standards";
import { useTimeStandardsSelection } from "@/components/collection/TimeStandards";
import {
  isStandardVisible,
  saveStandardVisibility,
  STANDARD_VISIBILITY_EVENT,
  STANDARD_VISIBILITY_STORAGE_KEY,
  type StandardVisibility,
} from "@/lib/standards/visibility";
import { updatesBlocked } from "@/lib/update-safety";

const mocks = vi.hoisted(() => ({
  standards: vi.fn(),
  visibility: vi.fn(),
  write: vi.fn(),
  save: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/supabase/client", () => ({
  hasBackendConfiguration: true,
  browserClient: () => ({
    from: (table: string) => table === "standards" ? {
      select: () => ({ order: mocks.standards }),
    } : {
      select: mocks.visibility,
      upsert: (...args: unknown[]) => {
        mocks.write(...args);
        return { select: () => ({ single: mocks.save }) };
      },
    },
  }),
}));

const editions = ["motivational", "meet"].map((id) => ({
  id,
  data: {
    id,
    name: id,
    category: id === "motivational" ? "motivational" : "championship",
    effectiveDate: "2024-01-01",
    expirationDate: "2099-12-31",
    cuts: {},
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/standards");
  localStorage.clear();
  mocks.standards.mockResolvedValue({ data: editions, error: null });
  mocks.visibility.mockResolvedValue({ data: [], error: null });
});
afterEach(cleanup);

it("keeps editions visible unless an explicit setting hides them", () => {
  const rows = [{ standard_id: "hidden", visible: false }];
  expect(isStandardVisible("hidden", rows)).toBe(false);
  expect(isStandardVisible("new-edition", rows)).toBe(true);
});

it("keeps the complete canonical editions available to rankings and reports", async () => {
  mocks.visibility.mockResolvedValue({ data: [{ standard_id: "motivational", visible: false }], error: null });
  const { result } = renderHook(() => useStandards());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sets.map((set) => set.id)).toEqual(["motivational", "meet"]);
  expect(mocks.visibility).not.toHaveBeenCalled();
});

it("excludes a hidden edition even when it is selected in a shared URL", async () => {
  window.history.replaceState({}, "", "/standards?standard=motivational");
  mocks.visibility.mockResolvedValue({ data: [{ standard_id: "motivational", visible: false }], error: null });
  const { result } = renderHook(() => {
    const query = useStandards(true, true, true);
    return { query, selection: useTimeStandardsSelection(query.sets) };
  });
  await waitFor(() => expect(result.current.query.loading).toBe(false));
  expect(result.current.query.sets.map((set) => set.id)).toEqual(["meet"]);
  expect(result.current.selection.set?.id).toBe("meet");
});

it("does not reuse calculation data while waiting for public visibility", async () => {
  const privateQuery = renderHook(() => useStandards());
  await waitFor(() => expect(privateQuery.result.current.loading).toBe(false));
  privateQuery.unmount();
  let resolve!: (value: object) => void;
  mocks.visibility.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const { result } = renderHook(() => useStandards(true, true, true));
  expect(result.current.sets).toEqual([]);
  expect(result.current.loading).toBe(true);
  await act(async () => resolve({ data: [{ standard_id: "motivational", visible: false }], error: null }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sets.map((set) => set.id)).toEqual(["meet"]);
});

it("shows no editions when every edition is hidden", async () => {
  mocks.visibility.mockResolvedValue({ data: editions.map(({ id }) => ({ standard_id: id, visible: false })), error: null });
  const { result } = renderHook(() => useStandards(true, true, true));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sets).toEqual([]);
  expect(result.current.error).toBe("");
});

it("fails closed when visibility cannot load, then recovers on retry", async () => {
  mocks.visibility.mockResolvedValueOnce({ data: null, error: { code: "503" } });
  const { result } = renderHook(() => useStandards(true, true, true));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sets).toEqual([]);
  expect(result.current.error).not.toBe("");
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.sets).toHaveLength(2));
  expect(result.current.error).toBe("");
});

it("refreshes an open public picker after a visibility save in another tab", async () => {
  const { result } = renderHook(() => useStandards(true, true, true));
  await waitFor(() => expect(result.current.sets).toHaveLength(2));
  mocks.visibility.mockResolvedValue({ data: [{ standard_id: "meet", visible: false }], error: null });
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: STANDARD_VISIBILITY_STORAGE_KEY })));
  await waitFor(() => expect(result.current.sets.map((set) => set.id)).toEqual(["motivational"]));
});

it("does not allow an older refresh to restore a hidden set", async () => {
  let resolve!: (value: object) => void;
  mocks.visibility.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const { result } = renderHook(() => useStandards(true, true, true));
  mocks.visibility.mockResolvedValue({ data: [{ standard_id: "meet", visible: false }], error: null });
  act(() => window.dispatchEvent(new Event(STANDARD_VISIBILITY_EVENT)));
  await waitFor(() => expect(result.current.sets.map((set) => set.id)).toEqual(["motivational"]));
  await act(async () => resolve({ data: [], error: null }));
  expect(result.current.sets.map((set) => set.id)).toEqual(["motivational"]);
});

it("publishes a visibility change only after the database confirms the save", async () => {
  let resolve!: (value: { data: StandardVisibility; error: null }) => void;
  mocks.save.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const changed = vi.fn();
  window.addEventListener(STANDARD_VISIBILITY_EVENT, changed);
  try {
    const pending = saveStandardVisibility("meet", false);
    expect(updatesBlocked()).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    resolve({ data: { standard_id: "meet", visible: false }, error: null });
    await expect(pending).resolves.toEqual({ standard_id: "meet", visible: false });
    expect(mocks.write).toHaveBeenCalledWith({ standard_id: "meet", visible: false }, { onConflict: "standard_id" });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STANDARD_VISIBILITY_STORAGE_KEY)).not.toBeNull();
    expect(updatesBlocked()).toBe(false);
  } finally {
    window.removeEventListener(STANDARD_VISIBILITY_EVENT, changed);
  }
});

it("does not publish a rejected save and releases the update hold", async () => {
  mocks.save.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  const changed = vi.fn();
  window.addEventListener(STANDARD_VISIBILITY_EVENT, changed);
  try {
    await expect(saveStandardVisibility("meet", false)).rejects.toThrow("Admin access");
    expect(changed).not.toHaveBeenCalled();
    expect(localStorage.getItem(STANDARD_VISIBILITY_STORAGE_KEY)).toBeNull();
    expect(updatesBlocked()).toBe(false);
  } finally {
    window.removeEventListener(STANDARD_VISIBILITY_EVENT, changed);
  }
});
