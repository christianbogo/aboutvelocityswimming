"use client";
import { useEffect, useState } from "react";
import { browserClient, hasBackendConfiguration } from "@/lib/supabase/client";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import {
  isStandardVisible,
  loadStandardVisibility,
  STANDARD_VISIBILITY_EVENT,
  STANDARD_VISIBILITY_STORAGE_KEY,
} from "@/lib/standards/visibility";

const cachedStandards = new Map<
  string,
  { sets: StandardSet[]; expiresAt: number }
>();

export function useStandards(enabled = true, refreshOnFocus = true, publicOnly = false) {
  const cacheKey = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const [sets, setSets] = useState<StandardSet[]>(
    () => publicOnly ? [] : cachedStandards.get(cacheKey)?.sets ?? [],
  );
  const [loading, setLoading] = useState(
    () =>
      hasBackendConfiguration &&
      (publicOnly || !((cachedStandards.get(cacheKey)?.expiresAt ?? 0) > Date.now())),
  );
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!hasBackendConfiguration || !enabled) return;
    let alive = true;
    let version = 0;
    async function load() {
      const request = ++version;
      setLoading(true);
      setError("");
      // Public choices must wait for current visibility settings; cached
      // calculation data includes every edition, including hidden ones.
      if (publicOnly) setSets([]);
      try {
        const [{ data, error }, visibility] = await Promise.all([
          browserClient().from("standards").select("id,data").order("id"),
          publicOnly ? loadStandardVisibility() : Promise.resolve([]),
        ]);
        if (error) throw error;
        if (alive && request === version) {
          const next = (data ?? []).map((row) => ({
            ...(row.data as unknown as StandardSet),
            id: row.id,
          }));
          if (!publicOnly) {
            cachedStandards.set(cacheKey, {
              sets: next,
              expiresAt: Date.now() + 60000,
            });
          }
          setSets(publicOnly ? next.filter((set) => isStandardVisible(set.id, visibility)) : next);
        }
      } catch {
        if (alive && request === version)
          setError("Could not load approved standards. Please try again.");
      } finally {
        if (alive && request === version) setLoading(false);
      }
    }
    // Paint the last known layout immediately, then refresh its public data.
    void load();
    const refresh = () => {
      void load();
    };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === STANDARD_VISIBILITY_STORAGE_KEY) refresh();
    };
    window.addEventListener("ies-times-changed", refresh);
    if (publicOnly) {
      window.addEventListener(STANDARD_VISIBILITY_EVENT, refresh);
      window.addEventListener("storage", storageChanged);
    }
    if (refreshOnFocus) window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.removeEventListener("ies-times-changed", refresh);
      window.removeEventListener(STANDARD_VISIBILITY_EVENT, refresh);
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, revision, cacheKey, refreshOnFocus, publicOnly]);
  return {
    sets,
    loading: enabled && loading,
    error: enabled ? error : "",
    retry: () => setRevision((value) => value + 1),
  };
}
