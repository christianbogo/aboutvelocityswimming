// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccountEditor } from "@/features/workshare/components/admin/AccountEditor";
import { emptyAccount, saveWorkshareAccount, type WorkshareAccount } from "@/features/workshare/lib/accounts";
import { searchAccountAthletes } from "@/lib/account-athletes";
import { searchMastersAthletes } from "@/features/workshare/lib/masters-athletes";

vi.mock("@/features/workshare/lib/accounts", async original => ({
  ...(await original<object>()), saveWorkshareAccount: vi.fn(),
}));
vi.mock("@/lib/account-athletes", () => ({ searchAccountAthletes: vi.fn() }));
vi.mock("@/features/workshare/lib/masters-athletes", () => ({ searchMastersAthletes: vi.fn() }));
vi.stubGlobal("React", React);
vi.stubGlobal("matchMedia", () => ({ matches: false }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("links both careers to one athlete and unlinks either without clearing the other", async () => {
  const account: WorkshareAccount = {
    ...emptyAccount(), id: "account", fullName: "Dual Career Account", updatedAt: "2026-12-08T10:00:00Z",
    athletes: [{ id: "athlete", fullName: "Dual Career", trainingGroup: "Other", timesAthleteId: null, mastersAthleteId: null, isArchived: false }],
  };
  vi.mocked(searchAccountAthletes).mockResolvedValue([{ id: "club-one", name: "Club Swimmer", teamName: "Velocity" }]);
  vi.mocked(searchMastersAthletes).mockResolvedValue([{ id: "usms-one", name: "Masters Swimmer", teamName: "Velocity Masters" }]);
  vi.mocked(saveWorkshareAccount).mockImplementation(async input => ({ ...input, updatedAt: "2026-12-08T10:00:01Z" }));
  const onClose = vi.fn();
  render(React.createElement(AccountEditor, {
    account, onSaved: vi.fn(), onClose, summaryLoading: false, onRequirementsSaved: vi.fn(),
    onAddTicket: vi.fn(), onReuse: vi.fn(), ticketRevision: 0, onTicketsChanged: vi.fn(),
    allAccounts: [], onTicketEditingChange: vi.fn(), switching: false, ref: React.createRef(),
    initialView: { settings: false, athletes: [true], tickets: false },
  }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search Club database" }), { target: { value: "Club" } });
  fireEvent.click(await screen.findByRole("button", { name: /Club Swimmer/ }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search Masters database" }), { target: { value: "Masters" } });
  fireEvent.click(await screen.findByRole("button", { name: /Masters Swimmer/ }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(vi.mocked(saveWorkshareAccount).mock.lastCall?.[0].athletes[0]).toMatchObject({ timesAthleteId: "club-one", mastersAthleteId: "usms-one" });

  fireEvent.click(screen.getByRole("button", { name: "Unlink Club profile" }));
  expect(screen.getByRole("button", { name: "Unlink Masters profile" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(vi.mocked(saveWorkshareAccount).mock.lastCall?.[0].athletes[0])
    .toMatchObject({ timesAthleteId: null, mastersAthleteId: "usms-one" }));
  fireEvent.click(screen.getByRole("button", { name: "Unlink Masters profile" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(vi.mocked(saveWorkshareAccount).mock.lastCall?.[0].athletes[0])
    .toMatchObject({ timesAthleteId: null, mastersAthleteId: null }));
});
