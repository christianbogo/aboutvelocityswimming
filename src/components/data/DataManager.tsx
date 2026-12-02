"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import type { ManagedRecord, RecordKind } from "@/lib/results/types";
import { formatSwimTime } from "@/features/swim-resources/lib/domain/swim-time";
import { blankRecord, label, requestData } from "./data-api";
import RecordEditor from "./RecordEditor";
import ImportFile from "./ImportFile";
import RecordFilters from "./RecordFilters";
import { Plus, Search } from "lucide-react";
import {
  confirmDataNavigation,
  idleDataNavigation,
  type DataNavigationState,
} from "./use-data-navigation";
import FlaggedResults from "@/components/collection/FlaggedResults";
import s from "./DataManager.module.css";
const sections = [
  ["results", "Results"],
  ["athletes", "Swimmers"],
  ["meets", "Meets"],
  ["standards", "Standards"],
  ["import", "Import File"],
] as const;
export default function DataManager() {
  const params = useSearchParams(),
    router = useRouter();
  const section = sections.some(([id]) => id === params.get("view"))
    ? params.get("view")!
    : "results";
  const [resultKind, setResultKind] = useState<RecordKind>("swim");
  const [navigation, setNavigation] = useState(idleDataNavigation);
  const kind: RecordKind =
    section === "athletes"
      ? "athlete"
      : section === "meets"
        ? "meet"
        : section === "standards"
          ? "standard"
          : resultKind;
  return (
    <main className={s.page} aria-label="Data management">
      <nav aria-label="Data sections" className={s.tabs}>
        {sections.map(([id, title]) => (
          <button
            key={id}
            type="button"
            disabled={navigation.busy}
            aria-current={section === id ? "page" : undefined}
            onClick={() => {
              if (section === id || !confirmDataNavigation(navigation)) return;
              router.replace(`/tools/data?view=${id}`);
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      {navigation.busy && (
        <p role="status">
          Wait for the save or import to finish before leaving.
        </p>
      )}
      {section === "import" ? (
        <ImportFile onNavigationChange={setNavigation} />
      ) : (
        <RecordBrowser
          key={`${section}:${kind}`}
          kind={kind}
          section={section}
          onKindChange={setResultKind}
          onNavigationChange={setNavigation}
        />
      )}
    </main>
  );
}

// A record kind owns its rows, draft, and pending requests. Changing sections
// remounts this browser, so an old response cannot become a different record form.
function RecordBrowser({
  kind,
  section,
  onKindChange,
  onNavigationChange,
}: {
  kind: RecordKind;
  section: string;
  onKindChange: (kind: RecordKind) => void;
  onNavigationChange: (state: DataNavigationState) => void;
}) {
  const [rows, setRows] = useState<ManagedRecord[]>([]),
    [query, setQuery] = useState(""),
    [filters, setFilters] = useState<Record<string, string>>({}),
    [offset, setOffset] = useState(0),
    [more, setMore] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<ManagedRecord | null>(null),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setBusy(true);
      const params = new URLSearchParams({
        kind,
        search: query,
        offset: String(offset),
      });
      for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, value);
      }
      requestData(`/api/times/manage?${params}`, undefined, controller.signal)
        .then((r) => {
          if (controller.signal.aborted) return;
          setRows(r.rows);
          setMore(r.hasMore);
          setError("");
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setError(e.message);
            setRows([]);
            setMore(false);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, query, filters, offset, revision]);
  const selectionRequest = useRef<AbortController | null>(null);
  useEffect(() => () => selectionRequest.current?.abort(), []);
  function cancelSelection() {
    selectionRequest.current?.abort();
    selectionRequest.current = null;
  }
  function changeFilter(key: string, value: string) {
    cancelSelection();
    setFilters((current) => ({ ...current, [key]: value }));
    setOffset(0);
    setBusy(true);
  }
  const filterCount =
    Object.values(filters).filter(Boolean).length + (query ? 1 : 0);
  async function edit(id: string) {
    cancelSelection();
    const controller = new AbortController();
    selectionRequest.current = controller;
    setError("");
    try {
      const record: ManagedRecord = await requestData(
        `/api/times/manage?kind=${kind}&id=${encodeURIComponent(id)}`,
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) setSelected(record);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error ? error.message : "Unable to load record.",
        );
    } finally {
      if (selectionRequest.current === controller)
        selectionRequest.current = null;
    }
  }
  return (
    <>
      {selected ? (
        <RecordEditor
          key={`${kind}:${selected.id}:${selected.version}`}
          kind={kind}
          record={selected}
          onNavigationChange={onNavigationChange}
          onCancel={() => {
            setSelected(null);
            setRevision((r) => r + 1);
          }}
          onSaved={() => {
            setSelected(null);
            setRevision((r) => r + 1);
            setMessage("Changes saved.");
          }}
        />
      ) : (
        <>
          <div className={s.toolbar}>
            {section === "results" && (
              <label className={s.resultType}>
                Result type
                <select
                  value={kind}
                  onChange={(e) => {
                    cancelSelection();
                    onKindChange(e.target.value as RecordKind);
                  }}
                >
                  <option value="swim">Individual results</option>
                  <option value="relay">Relays</option>
                </select>
              </label>
            )}
            <label className={s.search}>
              Search
              <span className={s.searchField}>
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  placeholder={
                    section === "results" ? "Swimmer or meet name" : "Name"
                  }
                  value={query}
                  onChange={(e) => {
                    cancelSelection();
                    setQuery(e.target.value);
                    setOffset(0);
                    setBusy(true);
                  }}
                />
              </span>
            </label>
            <button
              className={s.primary}
              onClick={() => {
                cancelSelection();
                setSelected(blankRecord(kind));
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Add{" "}
              {kind === "athlete"
                ? "swimmer"
                : kind === "swim"
                  ? "result"
                  : kind}
            </button>
          </div>
          <section className={s.filterPanel} aria-label="Filters">
            <div className={s.filterHeader}>
              <span>
                Filters{filterCount > 0 ? ` · ${filterCount} active` : ""}
              </span>
              <button
                type="button"
                disabled={!filterCount}
                onClick={() => {
                  cancelSelection();
                  setQuery("");
                  setFilters({});
                  setOffset(0);
                  setBusy(true);
                }}
              >
                Clear filters
              </button>
            </div>
            <RecordFilters
              kind={kind}
              values={filters}
              onChange={changeFilter}
            />
          </section>
          {message && <p role="status">{message}</p>}
          {error && (
            <p role="alert" className={s.error}>
              {error}
            </p>
          )}
          <div className={s.scroll} aria-busy={busy}>
            <table
              aria-label={`${sections.find(([id]) => id === section)?.[1] ?? "Data"} records`}
            >
              <thead>
                <tr>
                  <th>
                    {kind === "swim" || kind === "relay" ? "Result" : "Name"}
                  </th>
                  <th>Details</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {!rows.length && (
                  <tr>
                    <td colSpan={3} className={s.empty}>
                      {busy
                        ? "Loading…"
                        : filterCount
                          ? "No records match these filters."
                          : "No records found."}
                    </td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{label(kind, r.data)}</strong>
                    </td>
                    <td>
                      {kind === "swim" || kind === "relay" ? (
                        <>
                          {r.data.status === "OK"
                            ? formatSwimTime(Number(r.data.timeMs))
                            : String(r.data.status)}{" "}
                          ·{" "}
                          {String(
                            (r.data.meet as { date?: string })?.date ?? "",
                          )}
                          <br />
                          <span className={s.muted}>
                            {String(
                              (r.data.meet as { name?: string })?.name ?? "",
                            )}
                          </span>
                        </>
                      ) : kind === "athlete" ? (
                        String(r.data.status ?? "")
                      ) : kind === "standard" ? (
                        String(r.data.seasonYears ?? "")
                      ) : (
                        String(
                          r.data.startsOn ??
                            (r.data.dates as { startDate?: string })
                              ?.startDate ??
                            "",
                        )
                      )}
                    </td>
                    <td>
                      <button disabled={busy} onClick={() => void edit(r.id)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={s.actions}>
            <button
              disabled={!offset || busy}
              onClick={() => {
                setOffset(offset - 50);
                setBusy(true);
              }}
            >
              Previous
            </button>
            <span>
              {rows.length ? `${offset + 1}–${offset + rows.length}` : "0"}{" "}
              records
            </span>
            <button
              disabled={!more || busy}
              onClick={() => {
                setOffset(offset + 50);
                setBusy(true);
              }}
            >
              Next
            </button>
          </div>
          {section === "results" && (
            <details className={s.moderation}>
              <summary>Flagged and restored results</summary>
              <FlaggedResults />
            </details>
          )}
        </>
      )}
    </>
  );
}
