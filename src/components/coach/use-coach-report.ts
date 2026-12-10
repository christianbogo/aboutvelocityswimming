"use client";

import { useEffect, useState } from "react";
import type { CoachResponse } from "@/lib/coach/types";

/** Reports are kept only in the authenticated workspace; a page reload reads fresh results. */
export function useCoachReport(meetId: string, enabled: boolean) {
  const [reports, setReports] = useState<Record<string, CoachResponse>>({});
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ meetId: string; attempt: number; message: string }>();
  const data = reports[meetId];
  const generated = Boolean(data?.report);
  const error = enabled && failure?.meetId === meetId && failure.attempt === attempt ? failure.message : "";
  useEffect(() => {
    if (!meetId || !enabled || generated) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/coach?meet=${encodeURIComponent(meetId)}`, { cache: "no-store", signal: controller.signal });
        if (response.status === 403 || response.status === 401) {
          if (!controller.signal.aborted) setReports({});
          throw new Error("Coach access is required. Sign in again.");
        }
        if (!response.ok) throw new Error("Could not load the report. Try again.");
        const next = await response.json() as CoachResponse;
        if (!next.report || next.selectedMeetId !== meetId) throw new Error("This report is unavailable. Try again.");
        if (!controller.signal.aborted) {
          setReports(previous => ({ ...previous, [meetId]: next }));
          setFailure(undefined);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setFailure({ meetId, attempt, message: cause instanceof Error ? cause.message : "Could not load the report." });
      }
    }
    void load();
    return () => controller.abort();
  }, [meetId, enabled, generated, attempt]);
  return { data: enabled ? data : undefined, reports, error, pending: enabled && !generated && !error, retry: () => setAttempt(value => value + 1) };
}
