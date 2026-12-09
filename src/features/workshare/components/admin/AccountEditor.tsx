"use client";

import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { Plus, Pencil } from "lucide-react";
import { Input } from "@/components/shared/Input";
import { Button } from "@/components/shared/Button";
import { useUpdateBlocker } from "@/hooks/useUpdateBlocker";
import { searchAccountAthletes } from "@/lib/account-athletes";
import { searchMastersAthletes } from "../../lib/masters-athletes";
import {
  emptyAccount,
  type RosterAthlete,
  type WorkshareAccount,
} from "../../lib/accounts";
import { fixedGroupNames } from "../../lib/athletes";
import { useAccountAutosave } from "../../lib/use-account-autosave";
import {
  type AccountSeasonSummary,
  type SeasonRequirements,
  type WorkshareSeason,
  type WorkshareTicket,
} from "../../lib/tickets";
import {
  RequirementsEditor,
  type RequirementsHandle,
} from "./RequirementsEditor";
import { TicketsPanel } from "./TicketsPanel";
import styles from "./Accounts.module.css";

const defaultPracticeGroups = [...fixedGroupNames];

function CareerLink({
  career,
  value,
  onChange,
}: {
  career: "Club" | "Masters";
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    query: string;
    matches: { id: string; name: string; teamName: string | null }[];
    failed?: boolean;
  }>();
  const term = query.trim();
  useEffect(() => {
    if (term.length < 2 || value) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      const search = career === "Masters" ? searchMastersAthletes : searchAccountAthletes;
      void search(term, controller.signal)
        .then((matches) => {
          if (!controller.signal.aborted) setResult({ query: term, matches });
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setResult({ query: term, matches: [], failed: true });
        });
    }, 250);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [term, career, value]);
  const current = result?.query === term ? result : undefined;
  if (value)
    return (
      <div className="flex min-h-11 items-center gap-2 text-xs">
        <span className="break-all">{career} ID: {value}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Unlink ${career} profile`}
          onClick={() => {
            setQuery("");
            onChange(null);
          }}
        >
          Unlink
        </Button>
      </div>
    );
  return (
    <div className="space-y-2">
      <Input
        aria-label={`Search ${career} database`}
        type="search"
        maxLength={100}
        value={query}
        placeholder={`Find ${career.toLowerCase()} swimmer…`}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
          if (event.key === "Escape") setQuery("");
        }}
      />
      {term.length >= 2 && (
        <div
          className="max-h-44 overflow-y-auto rounded-lg border border-border bg-surface text-xs"
          aria-live="polite"
        >
          {!current ? (
            <p className="p-3">Searching…</p>
          ) : current.failed ? (
            <p role="alert" className="p-3">
              {career} search unavailable. Edit the search to retry.
            </p>
          ) : current.matches.length === 0 ? (
            <p className="p-3">No swimmers found.</p>
          ) : (
            <ul aria-label={`${career} swimmer matches`}>
              {current.matches.map((athlete) => (
                <li key={athlete.id}>
                  <button
                    type="button"
                    className="w-full p-3 text-left hover:bg-bg focus-visible:outline-accent"
                    onClick={() => {
                      onChange(athlete.id);
                      setQuery("");
                    }}
                  >
                    <span className="block font-semibold">{athlete.name}</span>
                    <span>
                      {athlete.teamName || "No team listed"} · {athlete.id}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export interface AccountEditorView {
  settings: boolean;
  athletes: boolean[];
  tickets: boolean;
}

export interface AccountEditorHandle {
  getView: () => AccountEditorView;
  flush: () => Promise<boolean>;
}

export function AccountEditor({
  account,
  onSaved,
  onClose,
  season,
  summary,
  summaryLoading,
  summaryError,
  onRequirementsSaved,
  onAddTicket,
  onReuse,
  ticketRevision,
  onTicketsChanged,
  allAccounts,
  practiceGroups = defaultPracticeGroups,
  onTicketEditingChange,
  ref,
  switching,
  initialView,
}: {
  account: WorkshareAccount;
  onSaved: (account: WorkshareAccount) => void;
  onClose: () => void;
  season?: WorkshareSeason;
  summary?: AccountSeasonSummary;
  summaryLoading: boolean;
  summaryError?: string;
  onRequirementsSaved: (requirements: SeasonRequirements) => void;
  onAddTicket: (accountId: string) => void;
  onReuse: (ticket: WorkshareTicket) => void;
  ticketRevision: number;
  onTicketsChanged: () => void;
  allAccounts: WorkshareAccount[];
  practiceGroups?: string[];
  onTicketEditingChange: (editing: boolean) => void;
  ref: Ref<AccountEditorHandle>;
  switching: boolean;
  initialView?: AccountEditorView;
}) {
  const {
    draft,
    athleteKey,
    setDraft,
    emails,
    setEmails,
    busy,
    dirty,
    error,
    saved,
    reloadRequired,
    flush,
    reset,
  } = useAccountAutosave(account, onSaved);
  const [requirementsDraft, setRequirementsDraft] =
    useState<SeasonRequirements>();
  const displayedRequirements =
    requirementsDraft?.seasonId === season?.id
      ? requirementsDraft
      : summary?.requirements;
  const [settingsOpen, setSettingsOpen] = useState(initialView?.settings ?? !account.id);
  const [loadAccountTickets, setLoadAccountTickets] = useState(initialView?.tickets ?? false);
  const [athleteSettings, setAthleteSettings] = useState<
    Record<number, boolean>
  >(() => Object.fromEntries(draft.athletes.map((athlete, index) =>
    [athleteKey(athlete), initialView?.athletes[index] ?? false],
  )));
  const [closing, setClosing] = useState(false);
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const initialFocus = useRef(
    account.id ? "[data-edit-account]" : "[data-account-name]",
  );
  const requirementsEditor = useRef<RequirementsHandle>(null);
  const reloadRequested = useRef(false);
  useEffect(() => {
    const panel = form.current?.closest("aside");
    if (panel) panel.scrollTop = 0;
    form.current
      ?.querySelector<HTMLElement>(initialFocus.current)
      ?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 900px)").matches)
      form.current?.scrollIntoView({ block: "start" });
  }, []);
  useUpdateBlocker(dirty || busy);
  useEffect(() => {
    if (!dirty && !busy) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!reloadRequested.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, busy]);
  async function flushAll() {
    const results = await Promise.all([
      flush(),
      requirementsEditor.current?.flush() ?? Promise.resolve(true),
    ]);
    if (results.some((result) => !result)) {
      setSettingsOpen(true);
      setAthleteSettings(
        Object.fromEntries(
          draft.athletes.map((athlete) => [athleteKey(athlete), true]),
        ),
      );
      form.current?.reportValidity();
      form.current
        ?.querySelector<HTMLElement>('[role="alert"]')
        ?.scrollIntoView({ block: "nearest" });
      return false;
    }
    return true;
  }
  useImperativeHandle(ref, () => ({ flush: flushAll, getView: () => ({
    settings: settingsOpen,
    athletes: draft.athletes.map((athlete) => !!athleteSettings[athleteKey(athlete)]),
    tickets: loadAccountTickets,
  }) }));
  const changeAthlete = (index: number, changes: Partial<RosterAthlete>) =>
    setDraft((previous) => ({
      ...previous,
      athletes: previous.athletes.map((athlete, i) =>
        i === index ? { ...athlete, ...changes } : athlete,
      ),
    }));
  async function close() {
    if (closing || switching) return;
    setClosing(true);
    try {
      if (await flushAll()) onClose();
    } finally {
      setClosing(false);
    }
  }
  return (
    <form
      ref={form}
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void Promise.all([flush(), requirementsEditor.current?.flush()]);
      }}
      className={styles.editorForm}
      aria-label={account.id ? `Edit ${account.fullName}` : "New account"}
    >
      <div className={styles.editorHeader}>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            disabled={closing || switching || reloadRequired}
            onClick={() => void close()}
          >
            {closing ? "Finishing…" : "Done"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={closing || switching}
            onClick={() => {
              setSettingsOpen(true);
              setAthleteSettings(
                Object.fromEntries(
                  draft.athletes.map((athlete) => [athleteKey(athlete), true]),
                ),
              );
              setLoadAccountTickets(true);
            }}
          >
            Open All
          </Button>
          {settingsOpen && draft.id && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || closing || switching || reloadRequired}
              onClick={() =>
                setDraft({ ...draft, isArchived: !draft.isArchived })
              }
            >
              {draft.isArchived ? "Unarchive account" : "Archive account"}
            </Button>
          )}
          {!draft.id && !reloadRequired && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || closing || switching}
              onClick={() => {
                reset(emptyAccount());
                onClose();
              }}
            >
              Cancel
            </Button>
          )}
          {error && !reloadRequired && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || closing || switching}
              onClick={() => void flush()}
            >
              Retry save
            </Button>
          )}
          {reloadRequired && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                reloadRequested.current = true;
                window.location.reload();
              }}
            >
              Reload accounts
            </Button>
          )}
          <p role="status" className="text-xs text-text-secondary">
            {busy
              ? "Saving…"
              : error
                ? "Changes not saved"
                : dirty
                  ? "Waiting to save…"
                  : saved
                    ? "All changes saved"
                    : ""}
          </p>
        </div>
      </div>
      <fieldset
        disabled={closing || switching}
        className="space-y-5 disabled:opacity-60"
      >
        <section
          className={styles.profileCard}
          aria-label="Registration account"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={styles.cardLabel}>
                Account · {draft.isArchived ? "Archived" : "Active"}
              </p>
              <h2 className="text-lg font-semibold">
                {draft.fullName || "New account"}
              </h2>
            </div>
            <button
              type="button"
              data-edit-account
              className={styles.editIcon}
              aria-label="Edit account details"
              aria-expanded={settingsOpen}
              aria-controls={`${formId}-settings`}
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </button>
          </div>
          {!settingsOpen && (
            <div
              className={styles.cardSummary}
              aria-label="Account settings summary"
            >
              <p>
                {emails
                  .split(/[\n;,]+/)
                  .map((email) => email.trim())
                  .filter(Boolean)
                  .join(" · ") || "No emails"}
              </p>
              <p>
                {draft.requireWorkshare === false
                  ? "Workshare not required"
                  : "Workshare required"}
              </p>
              {season && !summaryLoading && !summaryError ? (
                <div className="mt-2 border-t border-border pt-3">
                  <p className="mb-2">
                    {season.name} · Hours completed / required
                  </p>
                  <dl className="flex flex-wrap gap-x-5 gap-y-2">
                    {(
                      [
                        ["General", "general", "generalHoursRequired"],
                        ["Starlight", "starlight", "starlightHoursRequired"],
                        [
                          "Apple Capital",
                          "appleCapital",
                          "appleCapitalHoursRequired",
                        ],
                      ] as const
                    ).map(([label, completed, required]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd className="font-semibold tabular-nums text-text-primary">
                          {summary?.completed[completed] ?? 0} /{" "}
                          {draft.requireWorkshare === false
                            ? 0
                            : (displayedRequirements?.[required] ?? "unset")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : (
                <p>
                  {!season
                    ? "No season selected"
                    : summaryLoading
                      ? "Loading hours…"
                      : "Hours unavailable"}
                </p>
              )}
              {draft.workshareNote && (
                <p className="whitespace-pre-line">
                  Note: {draft.workshareNote}
                </p>
              )}
            </div>
          )}
          <div
            id={`${formId}-settings`}
            hidden={!settingsOpen}
            className="space-y-4"
          >
            <label className="grid w-full min-w-0 max-w-xs content-start gap-1 text-xs font-semibold leading-4">
              <span>Account full name</span>
              <Input
                required
                data-account-name
                maxLength={200}
                value={draft.fullName}
                onChange={(event) =>
                  setDraft({ ...draft, fullName: event.target.value })
                }
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid w-full min-w-0 max-w-sm content-start gap-1 text-xs font-semibold leading-4">
                <span>Account / athlete emails</span>
                <textarea
                  rows={3}
                  className="block w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal"
                  value={emails}
                  placeholder="One email per line"
                  onChange={(event) => setEmails(event.target.value)}
                />
              </label>
            </div>
            <section
              aria-label="Workshare settings"
              className="space-y-3 border-t border-border pt-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">Require Workshare</h3>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Require Workshare"
                  aria-checked={draft.requireWorkshare !== false}
                  className={styles.requireToggle}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      requireWorkshare: draft.requireWorkshare === false,
                    })
                  }
                >
                  <span aria-hidden="true" className={styles.switchTrack}>
                    <span />
                  </span>
                  {draft.requireWorkshare === false ? "No" : "Yes"}
                </button>
              </div>

              {season && draft.id && !summaryLoading && !summaryError ? (
                <RequirementsEditor
                  key={`${season.id}-${draft.id}`}
                  ref={requirementsEditor}
                  requirements={
                    summary?.requirements ?? {
                      accountId: draft.id,
                      seasonId: season.id,
                      generalHoursRequired: null,
                      starlightHoursRequired: null,
                      appleCapitalHoursRequired: null,
                      updatedAt: null,
                    }
                  }
                  onSaved={onRequirementsSaved}
                  onDraftChange={setRequirementsDraft}
                />
              ) : (
                <p className="text-xs text-text-secondary">
                  {!season
                    ? "Select a season to set hours."
                    : summaryError
                      ? "Hours unavailable. Retry above."
                      : summaryLoading
                        ? "Loading hours…"
                        : "Save the account to set hours."}
                </p>
              )}
              <label className="grid gap-1 text-xs font-semibold">
                <span>Note to Account</span>
                <textarea
                  rows={3}
                  maxLength={2000}
                  aria-label="Note to Account"
                  className="w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal"
                  value={draft.workshareNote ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, workshareNote: event.target.value })
                  }
                />
              </label>
            </section>
          </div>
        </section>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Athletes</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const athlete: RosterAthlete = {
                  fullName: "",
                  trainingGroup: "",
                  timesAthleteId: null,
                  mastersAthleteId: null,
                  isArchived: false,
                };
                setAthleteSettings((previous) => ({
                  ...previous,
                  [athleteKey(athlete)]: true,
                }));
                setDraft((previous) => ({
                  ...previous,
                  athletes: [...previous.athletes, athlete],
                }));
              }}
            >
              <Plus className="mr-1 size-3" aria-hidden="true" />
              Add athlete
            </Button>
          </div>
          {draft.athletes.map((athlete, index) => (
            <div key={athleteKey(athlete)} className={styles.profileCard}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-semibold">
                    {athlete.fullName || "New athlete"}
                  </h4>
                  {!athleteSettings[athleteKey(athlete)] && (
                    <div
                      aria-label={`Settings summary: ${athlete.fullName || "New athlete"}`}
                      className={styles.cardSummary}
                    >
                      <p>
                        <span className={styles.groupChip}>
                          {athlete.trainingGroup || "Unassigned"}
                        </span>{" "}
                        · {athlete.isArchived ? "Archived" : "Active"}
                      </p>
                      <p>
                        {athlete.timesAthleteId
                          ? `Club ID: ${athlete.timesAthleteId}`
                          : "Club not linked"}
                      </p>
                      <p>
                        {athlete.mastersAthleteId
                          ? `Masters ID: ${athlete.mastersAthleteId}`
                          : "Masters not linked"}
                      </p>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={styles.editIcon}
                  aria-label={`Edit athlete details: ${athlete.fullName || "New athlete"}`}
                  aria-expanded={!!athleteSettings[athleteKey(athlete)]}
                  aria-controls={`${formId}-athlete-${index}`}
                  onClick={() =>
                    setAthleteSettings((previous) => ({
                      ...previous,
                      [athleteKey(athlete)]: !previous[athleteKey(athlete)],
                    }))
                  }
                >
                  <Pencil className="size-4" aria-hidden="true" />
                </button>
              </div>
              <div
                id={`${formId}-athlete-${index}`}
                hidden={!athleteSettings[athleteKey(athlete)]}
                className="space-y-3"
              >
                <label className="grid w-full min-w-0 max-w-xs content-start gap-1 text-xs font-semibold leading-4">
                  <span>Athlete full name</span>
                  <Input
                    required
                    maxLength={200}
                    value={athlete.fullName}
                    onChange={(event) =>
                      changeAthlete(index, { fullName: event.target.value })
                    }
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 shrink-0"
                  aria-label={`${athlete.isArchived ? "Unarchive" : "Archive"} athlete: ${athlete.fullName}`}
                  onClick={() =>
                    changeAthlete(index, {
                      isArchived: !athlete.isArchived,
                      trainingGroup: "",
                    })
                  }
                >
                  {athlete.isArchived ? "Unarchive" : "Archive"}
                </Button>
                <fieldset className="space-y-2" disabled={athlete.isArchived}>
                  <legend className="text-xs font-semibold">
                    Practice group
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {[
                      "",
                      ...new Set(
                        [...practiceGroups, athlete.trainingGroup].filter(
                          Boolean,
                        ),
                      ),
                    ].map((group) => (
                      <label key={group} className="cursor-pointer">
                        <input
                          type="radio"
                          className="peer sr-only"
                          name={`${formId}-practice-group-${index}`}
                          value={group}
                          checked={athlete.trainingGroup === group}
                          onChange={() =>
                            changeAthlete(index, { trainingGroup: group })
                          }
                        />
                        <span className="block rounded-lg border border-border px-3 py-2 text-xs peer-checked:border-accent peer-checked:bg-accent peer-checked:text-primary-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                          {group || "None"}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="grid w-full min-w-0 max-w-sm content-start gap-1">
                  <p className="text-xs font-semibold leading-4">
                    Club profile
                  </p>
                  <CareerLink
                    career="Club"
                    value={athlete.timesAthleteId}
                    onChange={(timesAthleteId) =>
                      changeAthlete(index, { timesAthleteId })
                    }
                  />
                  <p className="mt-3 text-xs font-semibold leading-4">
                    Masters profile
                  </p>
                  <CareerLink
                    career="Masters"
                    value={athlete.mastersAthleteId ?? null}
                    onChange={(mastersAthleteId) =>
                      changeAthlete(index, { mastersAthleteId })
                    }
                  />
                  <p className="text-xs text-text-secondary">
                    Link either or both careers. Results stay separate.
                  </p>
                </div>
                <div className="w-fit space-y-2 sm:pt-5">
                  {!athlete.id && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          athletes: previous.athletes.filter(
                            (_, i) => i !== index,
                          ),
                        }))
                      }
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
          {draft.athletes.length === 0 && (
            <p className="text-xs text-text-secondary">
              No athletes on this account.
            </p>
          )}
        </div>

        {season && draft.id && (
          <section
            aria-label="Tickets and work completed"
            className="space-y-3 border-t border-border pt-4"
          >
            <h3 className="text-sm font-semibold">Tickets</h3>
            <TicketsPanel
              loadAccountTickets={loadAccountTickets}
              season={season}
              accounts={allAccounts}
              accountId={draft.id}
              revision={ticketRevision}
              onChanged={onTicketsChanged}
              onAdd={() => onAddTicket(draft.id!)}
              onReuse={onReuse}
              onEditingChange={onTicketEditingChange}
            />
          </section>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
      </fieldset>
    </form>
  );
}
