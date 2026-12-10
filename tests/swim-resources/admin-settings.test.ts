// @vitest-environment jsdom

import { createElement } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsPanel } from "@/features/workshare/components/admin/SettingsPanel";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import type { StandardVisibility } from "@/lib/standards/visibility";

const mocks = vi.hoisted(() => ({
  standards: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  blocker: vi.fn(),
}));

vi.mock("@/components/collection/use-standards", () => ({ useStandards: mocks.standards }));
vi.mock("@/hooks/useUpdateBlocker", () => ({ useUpdateBlocker: mocks.blocker }));
vi.mock("@/lib/standards/visibility", () => ({
  loadStandardVisibility: mocks.load,
  saveStandardVisibility: mocks.save,
  isStandardVisible: (id: string, rows: StandardVisibility[]) => rows.find((row) => row.standard_id === id)?.visible ?? true,
}));

const current: StandardSet = {
  id: "current",
  name: "Current motivational standards",
  governingBody: "USA_Swimming",
  category: "motivational",
  seasonYears: "2024–2028",
  effectiveDate: "2024-09-01",
  expirationDate: "2028-08-31",
  cuts: {},
};
const historical: StandardSet = {
  ...current,
  id: "historical",
  name: "Historical standards",
  effectiveDate: "2020-09-01",
  expirationDate: "2024-08-31",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.standards.mockReturnValue({ sets: [current, historical], loading: false, error: "", retry: vi.fn() });
  mocks.load.mockResolvedValue([{ standard_id: historical.id, visible: false }]);
});
afterEach(cleanup);

it("lists every standard group while applying saved visibility and defaulting new groups to shown", async () => {
  const screen = render(createElement(SettingsPanel, { onBusyChange: vi.fn() }));
  const shown = await screen.findByRole("switch", { name: `Show on website: ${current.name}` });
  const hidden = screen.getByRole("switch", { name: `Show on website: ${historical.name}` });
  expect(shown.getAttribute("aria-checked")).toBe("true");
  expect(hidden.getAttribute("aria-checked")).toBe("false");
  expect(mocks.standards).toHaveBeenCalledWith();
});

it("waits for save confirmation and prevents repeated toggle writes while pending", async () => {
  const save = deferred<StandardVisibility>();
  mocks.save.mockReturnValue(save.promise);
  const busy = vi.fn();
  const screen = render(createElement(SettingsPanel, { onBusyChange: busy }));
  const toggle = await screen.findByRole("switch", { name: `Show on website: ${current.name}` });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(current.id, false);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(mocks.blocker).toHaveBeenLastCalledWith(true);
  await act(async () => save.resolve({ standard_id: current.id, visible: false }));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect((toggle as HTMLButtonElement).disabled).toBe(false);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(screen.getByText(`${current.name} is now hidden from the website.`)).toBeTruthy();
});

it("keeps confirmed state after an uncertain save and reloads before permitting more writes", async () => {
  mocks.save.mockRejectedValue(new Error("Could not confirm this change. Reload settings before trying again."));
  const screen = render(createElement(SettingsPanel, { onBusyChange: vi.fn() }));
  const toggle = await screen.findByRole("switch", { name: `Show on website: ${current.name}` });
  fireEvent.click(toggle);
  await screen.findByRole("alert");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  mocks.load.mockResolvedValue([{ standard_id: current.id, visible: false }]);
  fireEvent.click(screen.getByRole("button", { name: "Reload settings" }));
  const reloaded = await screen.findByRole("switch", { name: `Show on website: ${current.name}` });
  expect(reloaded.getAttribute("aria-checked")).toBe("false");
  expect((reloaded as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not expose unconfirmed toggles on load failure and retries independently", async () => {
  mocks.load.mockRejectedValueOnce(new Error("Visibility settings unavailable."));
  const screen = render(createElement(SettingsPanel, { onBusyChange: vi.fn() }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("switch")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry settings" }));
  await screen.findByRole("switch", { name: `Show on website: ${current.name}` });
  expect(mocks.load).toHaveBeenCalledTimes(2);
});

it("releases the busy flag on unmount and ignores a later save response", async () => {
  const save = deferred<StandardVisibility>();
  mocks.save.mockReturnValue(save.promise);
  const busy = vi.fn();
  const screen = render(createElement(SettingsPanel, { onBusyChange: busy }));
  fireEvent.click(await screen.findByRole("switch", { name: `Show on website: ${current.name}` }));
  screen.unmount();
  expect(busy).toHaveBeenLastCalledWith(false);
  const calls = busy.mock.calls.length;
  await act(async () => save.resolve({ standard_id: current.id, visible: false }));
  await waitFor(() => expect(busy).toHaveBeenCalledTimes(calls));
});
