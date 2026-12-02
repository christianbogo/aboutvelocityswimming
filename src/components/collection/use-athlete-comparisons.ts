"use client";

import { useEffect, useRef, useState } from "react";
import type {
  AthleteComparisons,
  ComparisonEvent,
  NemesisMatch,
  ComparisonCourse,
} from "@/features/swimming/domain/athlete-comparisons";

type ComparisonState = {
  key: string;
  data: AthleteComparisons | null;
  error: boolean;
};
const initial: ComparisonState = { key: "", data: null, error: false };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isEvent(value: unknown): value is ComparisonEvent {
  return (
    isObject(value) &&
    typeof value.event === "string" &&
    value.event.length > 0 &&
    ["SCY", "LCM", "SCM"].includes(value.course as string)
  );
}
function isMatch(value: unknown): value is NemesisMatch {
  if (!isObject(value)) return false;
  const closest = value.closestEvent;
  return (
    typeof value.athleteId === "string" &&
    value.athleteId.length > 0 &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    typeof value.qualityScore === "number" &&
    Number.isFinite(value.qualityScore) &&
    value.qualityScore >= 0 &&
    value.qualityScore <= 100 &&
    isCount(value.sharedEvents) &&
    value.sharedEvents > 0 &&
    value.sharedEvents <= 3 &&
    typeof value.averageGapPercent === "number" &&
    Number.isFinite(value.averageGapPercent) &&
    value.averageGapPercent >= 0 &&
    isObject(closest) &&
    isEvent(closest) &&
    isCount(closest.yourTime) &&
    closest.yourTime > 0 &&
    isCount(closest.theirTime) &&
    closest.theirTime > 0
  );
}
function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
function isComparisons(value: unknown): value is AthleteComparisons {
  return (
    isObject(value) &&
    typeof value.athleteId === "string" &&
    ["SCY", "LCM", "SCM", "ALL"].includes(value.course as string) &&
    (value.status === "ready" || value.status === "pending") &&
    (value.updatedAt === null || isDate(value.updatedAt)) &&
    Array.isArray(value.topEvents) &&
    value.topEvents.length <= 3 &&
    value.topEvents.every(isEvent) &&
    Array.isArray(value.nemeses) &&
    value.nemeses.every(isMatch)
  );
}

/** Only read the saved comparison once this section approaches the viewport. */
export function useAthleteComparisons(
  athleteId: string,
  course: ComparisonCourse,
) {
  const section = useRef<HTMLElement>(null);
  const [nearby, setNearby] = useState(false);
  const [visible, setVisible] = useState(true);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(initial);
  const key = JSON.stringify([athleteId, course, revision]);

  useEffect(() => {
    const element = section.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      // Older browsers still defer the optional section until after paint.
      const timer = setTimeout(() => setNearby(true), 0);
      return () => clearTimeout(timer);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setNearby(entry.isIntersecting);
        if (entry.isIntersecting) setRevision((value) => value + 1);
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const visibility = () => {
      const next = document.visibilityState !== "hidden";
      setVisible(next);
      if (next) setRevision((value) => value + 1);
    };
    const invalidate = () => setRevision((value) => value + 1);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("ies-times-changed", invalidate);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("ies-times-changed", invalidate);
    };
  }, []);

  useEffect(() => {
    if (
      !nearby ||
      !visible ||
      !athleteId ||
      document.visibilityState === "hidden"
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const url = `/api/times/comparisons?${new URLSearchParams({ athlete: athleteId, course })}`;
    async function load() {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Comparison request failed");
        const data: unknown = await response.json();
        if (
          !isComparisons(data) ||
          data.athleteId !== athleteId ||
          data.course !== course
        )
          throw new Error("Comparison selection changed");
        if (controller.signal.aborted) return;
        setState({ key, data, error: false });
        // A cold cache is prepared by the background worker. Recheck slowly;
        // this request never runs the calculation or warms other Times views.
        timer = setTimeout(
          () => void load(),
          data.status === "pending" ? 60000 : 300000,
        );
      } catch {
        if (!controller.signal.aborted)
          setState({ key, data: null, error: true });
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [athleteId, course, key, nearby, visible]);

  const current = state.key === key ? state : initial;
  return {
    section,
    data: current.data,
    error: current.error,
    loading: nearby && visible && !current.data && !current.error,
    retry: () => setRevision((value) => value + 1),
  };
}
