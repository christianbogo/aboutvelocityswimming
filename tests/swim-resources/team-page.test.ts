// @vitest-environment jsdom
import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TeamData } from "@/components/collection/team-data";
import TeamPage from "@/components/collection/TeamPage";

const standards = vi.hoisted(() => ({
  sets: [],
  loading: false,
  error: "",
  retry: vi.fn(),
}));
vi.mock("@/components/collection/use-standards", () => ({
  useStandards: () => standards,
}));
const meets = ["latest", "older", "oldest"].map((id) => ({
  id,
  name: id,
  start: "2026-11-01",
  date: "2026-11-01",
}));
const data: TeamData = {
  asOf: "2026-11-27",
  seasonStart: "2026-09-01",
  seasonSwims: [],
  roster: [
    { id: "member", name: "Taylor Swimmer", group: "Prep", athleteId: null },
  ],
  bests: [],
  meets,
  meet: meets[0],
  before: [],
  swims: [],
};
const fetchMock = vi.fn();
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function openTeam() {
  render(createElement(TeamPage));
  await screen.findByRole("heading", { name: "Rank Counts" });
}
beforeEach(() => {
  standards.error = "";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(respond(data));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("switches rank views and focuses the window without fetching again", async () => {
  await openTeam();
  fireEvent.click(screen.getByRole("button", { name: "Competitive Profile" }));
  expect(screen.getByText("10&U")).toBeTruthy();
  expect(screen.getByText("15&O")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Season Progress" }));
  expect(screen.getByText(/since September 1, 2026/)).toBeTruthy();
  fireEvent(window, new Event("focus"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("keeps meet breakdowns off Team while preserving rank views", async () => {
  await openTeam();
  expect(screen.queryByRole("combobox", { name: "Meet" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Meet Breakdown" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Athlete Highlights" })).toBeTruthy();
});

it("preserves data and expanded roster on failed background refresh", async () => {
  await openTeam();
  const group = screen.getByText("Prep").closest("details")!;
  group.open = true;
  const pending = deferred();
  fetchMock.mockReturnValueOnce(pending.promise);
  fireEvent(window, new Event("ies-times-changed"));
  fireEvent(window, new Event("ies-times-changed"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(group.open).toBe(true);
  await act(async () => pending.resolve(respond({ error: "Refresh unavailable" }, 503)));
  expect(screen.getByRole("heading", { name: "Rank Counts" })).toBeTruthy();
  expect(group.open).toBe(true);
  fetchMock.mockResolvedValueOnce(respond(data));
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByText("Prep").closest("details")).toBe(group);
});

it("does not present zero ranks when standards failed to load without a cached copy", async () => {
  standards.error = "Standards unavailable";
  render(createElement(TeamPage));
  await screen.findByText("Standards unavailable");
  expect(screen.queryByRole("heading", { name: "Rank Counts" })).toBeNull();
});
