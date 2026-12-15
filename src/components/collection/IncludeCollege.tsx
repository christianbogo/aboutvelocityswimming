"use client";

import { useSyncExternalStore } from "react";
import s from "./IncludeCollege.module.css";

const key = "velocity-include-college";
let fallback: boolean | undefined;

function subscribe(notify: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key === key || event.key === null) {
      fallback = undefined;
      notify();
    }
  };
  window.addEventListener(key, notify);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(key, notify);
    window.removeEventListener("storage", sync);
  };
}

function readPreference() {
  try {
    return fallback ?? localStorage.getItem(key) === "true";
  } catch {
    return fallback ?? false;
  }
}

export function useIncludeCollege() {
  return useSyncExternalStore(subscribe, readPreference, () => false);
}

export default function IncludeCollege({
  onChange,
}: {
  onChange?: () => void;
}) {
  const enabled = useIncludeCollege();
  function toggle() {
    try {
      localStorage.setItem(key, String(!enabled));
      fallback = undefined;
    } catch {
      fallback = !enabled;
    }
    window.dispatchEvent(new Event(key));
    onChange?.();
  }
  return (
    <button
      type="button"
      className={s.toggle}
      role="switch"
      aria-checked={enabled}
      onClick={toggle}
    >
      <span aria-hidden="true" />
      Include College
    </button>
  );
}
