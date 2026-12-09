import { useSyncExternalStore } from "react";
import {
  isMastersAgeGroup,
  mastersAgeGroups,
} from "@/features/swimming/domain/masters-records";
import { ageGroups } from "@/features/swimming/domain/times";

interface RecordsSelection {
  course: "SCY" | "LCM" | "SCM";
  ageGroup: string;
  mobileGender: "F" | "M";
  showAll: boolean;
  relay: boolean;
  mixed: boolean;
}

function selectionStore(masters: boolean) {
  const storageKey = masters
    ? "velocity:masters:records-selection:v1"
    : "velocity:times:records-selection:v1";
  const changedEvent = masters
    ? "velocity-masters-records-selection"
    : "velocity-records-selection";
  const defaultSelection: RecordsSelection = {
    course: "SCY",
    ageGroup: masters ? "18-24" : "13-14",
    mobileGender: "F",
    showAll: false,
    relay: false,
    mixed: false,
  };
  let cachedSelection = defaultSelection;
  let cachedStoredValue: string | null | undefined;

  function readSelection() {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored !== cachedStoredValue) {
        cachedStoredValue = stored;
        cachedSelection = defaultSelection;
        if (stored) {
          const value: unknown = JSON.parse(stored);
          if (value && typeof value === "object" && !Array.isArray(value)) {
            const selection = value as Record<string, unknown>;
            const course =
              selection.course === "LCM"
                ? "LCM"
                : masters && selection.course === "SCM"
                  ? "SCM"
                  : "SCY";
            const relay = masters && selection.relay === true;
            const groups = masters
              ? mastersAgeGroups(course, relay)
              : ageGroups.map(([key]) => key);
            cachedSelection = {
              course,
              ageGroup: (
                masters
                  ? isMastersAgeGroup(String(selection.ageGroup), course, relay)
                  : groups.includes(String(selection.ageGroup))
              )
                ? String(selection.ageGroup)
                : masters
                  ? groups[0]
                  : defaultSelection.ageGroup,
              mobileGender: selection.mobileGender === "M" ? "M" : "F",
              showAll: selection.showAll === true,
              relay,
              mixed: relay && selection.mixed === true,
            };
          }
        }
      }
    } catch {
      // Keep the current selection usable when browser storage is unavailable.
    }
    return cachedSelection;
  }

  function subscribe(onChange: () => void) {
    window.addEventListener("storage", onChange);
    window.addEventListener(changedEvent, onChange);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener(changedEvent, onChange);
    };
  }

  function serverSelection() {
    return defaultSelection;
  }

  function updateSelection(update: Partial<RecordsSelection>) {
    cachedSelection = { ...readSelection(), ...update };
    if (
      masters &&
      (update.course !== undefined || update.relay !== undefined)
    ) {
      const groups = mastersAgeGroups(
        cachedSelection.course,
        cachedSelection.relay,
      );
      if (
        !isMastersAgeGroup(
          cachedSelection.ageGroup,
          cachedSelection.course,
          cachedSelection.relay,
        )
      )
        cachedSelection.ageGroup = groups[0];
    }
    try {
      const stored = JSON.stringify(cachedSelection);
      window.localStorage.setItem(storageKey, stored);
      cachedStoredValue = stored;
    } catch {
      // The in-memory selection still persists across page navigation.
    }
    window.dispatchEvent(new Event(changedEvent));
  }

  return { subscribe, readSelection, serverSelection, updateSelection };
}

const clubStore = selectionStore(false);
const mastersStore = selectionStore(true);

export function useRecordsSelection(masters = false) {
  const store = masters ? mastersStore : clubStore;
  return [
    useSyncExternalStore(
      store.subscribe,
      store.readSelection,
      store.serverSelection,
    ),
    store.updateSelection,
  ] as const;
}
