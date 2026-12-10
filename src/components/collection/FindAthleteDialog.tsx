"use client";

import { LoaderCircle, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  searchAccountAthletes,
  type AccountAthlete,
} from "@/lib/account-athletes";
import s from "./FindAthleteDialog.module.css";

export default function FindAthleteDialog({
  onSelect,
  onClose,
}: {
  onSelect: (athlete: AccountAthlete) => void;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    term: string;
    attempt: number;
    athletes: AccountAthlete[];
    failed?: boolean;
  }>();
  const term = query.trim();
  const canSearch = term.length >= 2;
  const current =
    result?.term === term && result.attempt === attempt ? result : undefined;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    search.current?.focus();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!canSearch) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      void searchAccountAthletes(term, controller.signal).then(
        (athletes) => {
          if (!controller.signal.aborted)
            setResult({ term, attempt, athletes });
        },
        () => {
          if (!controller.signal.aborted)
            setResult({ term, attempt, athletes: [], failed: true });
        },
      );
    }, 250);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [term, attempt, canSearch]);

  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { top, right, bottom, left } =
          event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < left ||
          event.clientX > right ||
          event.clientY < top ||
          event.clientY > bottom
        )
          onClose();
      }}
    >
      <div className={s.header}>
        <h2 id={`${id}-title`}>Find athlete</h2>
        <button
          type="button"
          className={s.close}
          aria-label="Close athlete search"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <label htmlFor={`${id}-search`} className="sr-only">
        Search athletes by name
      </label>
      <div className={s.search}>
        <Search size={18} aria-hidden="true" />
        <input
          ref={search}
          id={`${id}-search`}
          type="search"
          autoComplete="off"
          maxLength={100}
          placeholder="Search athletes by name"
          aria-describedby={`${id}-hint`}
          aria-controls={canSearch ? `${id}-results` : undefined}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p id={`${id}-hint`} className={s.hint}>
        Enter at least 2 characters, then select an athlete to view their times.
      </p>
      {canSearch && (
        <div id={`${id}-results`} className={s.results}>
          {!current ? (
            <p role="status" className={s.message}>
              <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              Searching athletes…
            </p>
          ) : current.failed ? (
            <div className={s.failure}>
              <p role="alert">Athlete search is unavailable. Please try again.</p>
              <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                Retry search
              </button>
            </div>
          ) : current.athletes.length ? (
            <>
              <p role="status" className="sr-only">
                {current.athletes.length} athletes found.
              </p>
              <ul aria-label="Athlete search results" className={s.options}>
                {current.athletes.map((athlete, index) => (
                  <li key={athlete.id}>
                    <button
                      type="button"
                      aria-label={`Select ${athlete.name}`}
                      aria-describedby={
                        [
                          athlete.teamName ? `${id}-team-${index}` : "",
                          athlete.swimCount != null ? `${id}-count-${index}` : "",
                        ].filter(Boolean).join(" ") || undefined
                      }
                      onClick={() => onSelect(athlete)}
                    >
                      <span className={s.athlete}>
                        <strong>{athlete.name}</strong>
                        {athlete.teamName && <span id={`${id}-team-${index}`}>{athlete.teamName}</span>}
                      </span>
                      {athlete.swimCount != null && (
                        <span id={`${id}-count-${index}`} className={s.count}>
                          {athlete.swimCount.toLocaleString()} {athlete.swimCount === 1 ? "swim" : "swims"}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {current.athletes.length >= 20 && (
                <p className={s.hint}>Keep typing to narrow your results.</p>
              )}
            </>
          ) : (
            <p role="status" className={s.message}>
              No athletes found. Try another name.
            </p>
          )}
        </div>
      )}
    </dialog>
  );
}
