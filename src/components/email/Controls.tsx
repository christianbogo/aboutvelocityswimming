import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Copy, X } from "lucide-react";
import styles from "./Email.module.css";

export function Dialog({ title, children, onClose, busy = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className={styles.row}>
        <h2 id={id}>{title}</h2>
        <button type="button" aria-label="Close" disabled={busy} className={styles.icon} onClick={onClose}>
          <X size={19} aria-hidden />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function CopyButton({ value, label, showLabel = false, disabled = false }: {
  value: string; label: string; showLabel?: boolean; disabled?: boolean;
}) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2300);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  const Icon = state === "copied" ? Check : Copy;
  return (
    <span className={styles.copy}>
      <button type="button" onClick={copy} title={"Copy " + label} aria-label={"Copy " + label}
        className={showLabel ? styles.primary : styles.icon} disabled={disabled || !value.trim()}>
        <Icon size={16} aria-hidden />
        {showLabel && (state === "copied" ? "Copied" : "Copy " + label)}
      </button>
      <span role="status" className={state === "failed" ? styles.copyError : "sr-only"}>
        {state === "failed" ? "Clipboard blocked. Select the text to copy it." : state ? label + " copied." : ""}
      </span>
    </span>
  );
}
