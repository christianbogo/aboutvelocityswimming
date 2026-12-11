"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/shared/Button";
import styles from "./CoachPage.module.css";

export default function CopyReportButton({ label, getText, disabled = false, title, iconOnly = false, buttonText = label, textLabel = "Report text", className }: {
  label: string;
  getText: () => string;
  disabled?: boolean;
  title?: string;
  iconOnly?: boolean;
  buttonText?: string;
  textLabel?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (fallback !== null) {
      if (!dialog.current?.open) dialog.current?.showModal();
      textArea.current?.focus();
      textArea.current?.select();
    } else if (dialog.current?.open) dialog.current.close();
  }, [fallback]);
  async function copy() {
    const text = getText();
    setCopying(true);
    setCopied(false);
    if (timer.current) clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      setFallback(text);
    } finally { setCopying(false); }
  }
  return <>
    {iconOnly ? <button type="button" className={styles.copyIcon} aria-label={label} title={copied ? "Copied" : title ?? label} disabled={disabled || copying} onClick={() => void copy()}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}</button>
      : <Button type="button" variant="outline" size="sm" className={className} aria-label={label} title={title} disabled={disabled || copying} onClick={() => void copy()}>{copying ? "Copying…" : copied ? "Copied" : buttonText}</Button>}
    <span className="sr-only" role="status">{copied ? `${label}: copied to clipboard.` : ""}</span>
    <dialog ref={dialog} className={styles.copyDialog} aria-label={label} onCancel={() => setFallback(null)} onClose={() => setFallback(null)}>
      <div className={styles.detailHeading}><h3>{label}</h3><Button type="button" variant="outline" size="sm" onClick={() => setFallback(null)}>Close</Button></div>
      <p>Automatic copying is unavailable. Select and copy the text below.</p>
      <textarea ref={textArea} aria-label={textLabel} readOnly value={fallback ?? ""} />
      <Button type="button" variant="outline" size="sm" onClick={() => { textArea.current?.focus(); textArea.current?.select(); }}>Select text</Button>
    </dialog>
  </>;
}
