"use client";

import { useEffect, useState } from "react";
import {
  IncompleteRaceHistoryError,
  loadRaceHistory,
  type RaceHistoryQuery,
} from "./race-view-data";
import type { Race } from "@/features/swimming/domain/times";
import { useIncludeCollege } from "./IncludeCollege";

type HistoryState = {
  key: string;
  races: Race[] | null;
  loaded: number;
  total: number | null;
  error: string;
};
const initial: HistoryState = {
  key: "",
  races: null,
  loaded: 0,
  total: null,
  error: "",
};

export function useRaceHistory(query: RaceHistoryQuery | null) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(initial);
  const includeCollege = useIncludeCollege();
  const serialized = query
    ? JSON.stringify(
        "event" in query
          ? { ...query, includeCollege: includeCollege || undefined }
          : query,
      )
    : "";
  const key = `${serialized}|${attempt}`;
  useEffect(() => {
    if (!serialized) return;
    const controller = new AbortController();
    void loadRaceHistory(
      JSON.parse(serialized),
      controller.signal,
      (loaded, total) => {
        if (!controller.signal.aborted) {
          setState({ key, races: null, loaded, total, error: "" });
        }
      },
    ).then(
      (races) => {
        if (!controller.signal.aborted) {
          setState({
            key,
            races,
            loaded: races.length,
            total: races.length,
            error: "",
          });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState((current) => ({
            ...(current.key === key ? current : initial),
            key,
            races: null,
            error:
              error instanceof IncompleteRaceHistoryError
                ? error.message
                : "We couldn’t load the complete race history. Please try again.",
          }));
        }
      },
    );
    return () => controller.abort();
  }, [serialized, key]);
  useEffect(() => {
    const invalidate = () => setAttempt((value) => value + 1);
    window.addEventListener("ies-times-changed", invalidate);
    return () => window.removeEventListener("ies-times-changed", invalidate);
  }, []);
  const current = state.key === key ? state : initial;
  return {
    ...current,
    loading: Boolean(query && !current.races && !current.error),
    retry: () => setAttempt((value) => value + 1),
  };
}
