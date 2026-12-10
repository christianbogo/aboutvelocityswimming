"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useStandards } from "@/components/collection/use-standards";
import { orderedStandards, standardStatus } from "@/components/collection/standards-data";
import { useUpdateBlocker } from "@/hooks/useUpdateBlocker";
import {
  isStandardVisible,
  loadStandardVisibility,
  saveStandardVisibility,
  type StandardVisibility,
} from "@/lib/standards/visibility";
import s from "./SettingsPanel.module.css";

export function SettingsPanel({
  onBusyChange,
}: {
  onBusyChange: (busy: boolean) => void;
}) {
  const standards = useStandards();
  const [visibility, setVisibility] = useState<StandardVisibility[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState("");
  const mounted = useRef(false);
  const saving = useRef(false);
  const id = useId();
  const busy = pending !== null;
  useUpdateBlocker(busy);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onBusyChange(false);
    };
  }, [onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    void loadStandardVisibility(controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return;
        setVisibility(rows);
        setLoadError("");
        setSaveError("");
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setLoadError(cause instanceof Error ? cause.message : "Could not load website settings.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  function reload() {
    if (saving.current) return;
    setLoading(true);
    setLoadError("");
    setSaved("");
    setRevision((value) => value + 1);
    if (standards.error) standards.retry();
  }

  async function changeVisibility(standardId: string, name: string) {
    if (saving.current || loading || loadError || saveError || standards.loading || standards.error) return;
    saving.current = true;
    const visible = !isStandardVisible(standardId, visibility);
    setPending(standardId);
    setSaved("");
    setSaveError("");
    onBusyChange(true);
    try {
      const row = await saveStandardVisibility(standardId, visible);
      if (!mounted.current) return;
      setVisibility((previous) => [
        ...previous.filter((item) => item.standard_id !== standardId),
        row,
      ]);
      setSaved(`${name} is now ${row.visible ? "shown on" : "hidden from"} the website.`);
    } catch (cause) {
      if (mounted.current)
        setSaveError(cause instanceof Error ? cause.message : "Could not confirm the visibility change.");
    } finally {
      saving.current = false;
      if (mounted.current) {
        setPending(null);
        onBusyChange(false);
      }
    }
  }

  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const sets = orderedStandards(standards.sets, day);
  const error = loadError || standards.error;
  const ready = !loading && !standards.loading && !error;

  return (
    <section className={s.settings} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>Settings</h2>
      <section className={s.card} aria-labelledby={`${id}-standards`} aria-busy={loading || standards.loading || busy}>
        <header className={s.header}>
          <h3 id={`${id}-standards`}>Time standards</h3>
          <p>Choose which standard groups appear in the website’s Standards picker. Changes save automatically.</p>
          <p className={s.note}>Hidden groups remain available for rankings and coach reports.</p>
        </header>
        {error ? (
          <div className={s.message} role="alert">
            <p>{error}</p>
            <button type="button" onClick={reload}>Retry settings</button>
          </div>
        ) : !ready ? (
          <p className={s.message} role="status">Loading time standard settings…</p>
        ) : sets.length === 0 ? (
          <p className={s.message}>No approved time standard groups are available yet.</p>
        ) : (
          <>
            <div className={s.listHeading} aria-hidden="true">
              <span>Standard group</span>
              <span>Show on website</span>
            </div>
            <ul className={s.list}>
              {sets.map((set, index) => {
                const visible = isStandardVisible(set.id, visibility);
                const nameId = `${id}-standard-${index}`;
                return (
                  <li key={set.id} className={s.row}>
                    <div className={s.details}>
                      <span id={nameId} className={s.name}>{set.name}</span>
                      <span className={s.meta}>{standardStatus(set, day)}{set.seasonYears ? ` · ${set.seasonYears}` : ""}</span>
                    </div>
                    <div className={s.control}>
                      <span className={s.state} aria-hidden="true">{pending === set.id ? "Saving…" : visible ? "Shown" : "Hidden"}</span>
                      <button
                        type="button"
                        role="switch"
                        className={s.switch}
                        aria-checked={visible}
                        aria-labelledby={`${id}-show ${nameId}`}
                        disabled={busy || !!saveError}
                        onClick={() => void changeVisibility(set.id, set.name)}
                      >
                        <span aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <span id={`${id}-show`} className="sr-only">Show on website:</span>
          </>
        )}
        {saveError && (
          <div className={s.message} role="alert">
            <p>{saveError}</p>
            <button type="button" onClick={reload} disabled={loading}>Reload settings</button>
          </div>
        )}
        <p className={s.feedback} role="status" aria-live="polite">{busy ? "Saving visibility…" : saved}</p>
      </section>
    </section>
  );
}
