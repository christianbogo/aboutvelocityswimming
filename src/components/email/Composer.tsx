import { useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Check, ChevronDown, RotateCcw, UserRoundPen } from "lucide-react";
import {
  draftIssues, fieldLabels, limits, resolveDraft, variables,
  type Content, type Draft, type Message, type Shared,
} from "@/lib/email/campaign";
import { CopyButton } from "./Controls";
import styles from "./Email.module.css";

type Header = Exclude<keyof Message, "body">;
const headers: Header[] = ["from", "to", "cc", "bcc", "subject"];
const hints = {
  from: "Sender address", to: "Recipient address", cc: "Optional", bcc: "Optional", subject: "Subject line",
};

export function Composer({ content, draft, changeDraft, changeShared, footer }: {
  content: Content;
  draft?: Draft;
  changeDraft: (update: (draft: Draft) => Draft) => void;
  changeShared: (key: keyof Shared, value: string) => void;
  footer: ReactNode;
}) {
  const { drafts, shared } = content;
  const message = draft ? resolveDraft(shared, draft) : { ...shared, to: "" };
  const problems = draft ? draftIssues(message) : {};
  const custom = drafts.filter((row) => Object.keys(shared).some((key) => row[key as keyof Shared] !== undefined)).length;
  const body = useRef<HTMLTextAreaElement>(null);
  const subject = useRef<HTMLTextAreaElement>(null);
  const target = useRef<"body" | "subject">("body");

  function insert(token: string) {
    const key = target.current;
    const node = key === "body" ? body.current : subject.current;
    if (!node) return;
    const start = node.selectionStart ?? node.value.length;
    const end = node.selectionEnd ?? start;
    const value = node.value.slice(0, start) + token + node.value.slice(end);
    if (value.length > limits[key]) return;
    // Move the caret before the next keystroke, including fast keyboard input.
    flushSync(() => changeShared(key, value));
    node.focus();
    node.setSelectionRange(start + token.length, start + token.length);
  }

  function set(key: keyof Message, value: string) {
    if (draft) changeDraft((row) => ({ ...row, [key]: value }));
    else if (key !== "to") changeShared(key, value);
  }

  function restore(key: keyof Shared) {
    if (draft?.[key] === undefined) return null;
    const label = "Use shared " + fieldLabels[key].toLowerCase();
    return (
      <button type="button" aria-label={label} title={label} className={styles.restore} onClick={() => {
        changeDraft((row) => {
          const next = { ...row };
          delete next[key];
          return next;
        });
      }}>
        <RotateCcw size={14} aria-hidden />
        <span>Use shared</span>
      </button>
    );
  }

  return (
    <div className={styles.composer}>
      {draft ? (
        <details className={styles.personal}>
          <summary>
            <UserRoundPen size={16} aria-hidden />
            <span>{draft.name.trim() || "Name and personal note"}</span>
            <ChevronDown size={15} aria-hidden />
          </summary>
          <div>
            <label className={styles.label}>Name
              <input autoComplete="off" maxLength={limits.name} value={draft.name}
                onChange={(e) => { const name = e.target.value; changeDraft((row) => ({ ...row, name })); }} />
            </label>
            <label className={styles.label}>Personal note
              <textarea rows={3} aria-label="Personal note" maxLength={limits.note} value={draft.note}
                onChange={(e) => { const note = e.target.value; changeDraft((row) => ({ ...row, note })); }} />
            </label>
            <p>The note appears wherever you insert <code>{"{{note}}"}</code> in the shared message. Choose Use shared to restore a customized field.</p>
          </div>
        </details>
      ) : (
        <p className={styles.scope}>
          Changes apply to {drafts.length ? "all " + drafts.length + (drafts.length === 1 ? " draft" : " drafts") : "every new draft"}.
          {custom ? " Customized fields stay as written in " + custom + (custom === 1 ? " draft." : " drafts.") : ""}
        </p>
      )}
      <div className={styles.headers}>
        {headers.map((key) => {
          if (!draft && key === "to") return null;
          const label = fieldLabels[key];
          return (
            <div key={key} className={styles.headerField}>
              <label>
                <span>{label}</span>
                <textarea rows={1} aria-label={label} ref={key === "subject" ? subject : undefined} placeholder={hints[key]}
                  autoComplete="off" spellCheck={key === "subject"} maxLength={limits[key]}
                  aria-invalid={!!problems[key]} value={message[key]}
                  onFocus={() => { if (key === "subject") target.current = "subject"; }}
                  onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
                  onChange={(e) => set(key, e.target.value.replace(/[\p{Cc}\u2028\u2029]+/gu, " "))} />
              </label>
              {key !== "to" && restore(key)}
              {draft && <CopyButton label={label} value={message[key]} disabled={!!problems[key]} />}
            </div>
          );
        })}
      </div>
      {!draft && (
        <div className={styles.tokens}>
          <span>Insert</span>
          {variables.map((token) => (
            <button key={token} type="button" onClick={() => insert(token)}>{token}</button>
          ))}
        </div>
      )}
      <textarea ref={body} aria-label="Body" className={styles.body} value={message.body} aria-invalid={!!problems.body}
        placeholder={draft ? "Write a message for this recipient…" : "Write the message everyone will receive…"}
        maxLength={limits.body} rows={10} onFocus={() => { target.current = "body"; }}
        onChange={(e) => set("body", e.target.value)} />
      {draft && (
        <div className={styles.scope}>
          {draft.body !== undefined ? <>Custom body {restore("body")}</> : "Edits here affect only this draft."}
        </div>
      )}
      {Object.keys(problems).length > 0 && (
        <p className={styles.issues} role="status">{[...new Set(Object.values(problems))].join(" ")}</p>
      )}
      <div className={styles.bottom}>
        {footer}
        {draft && (
          <>
            <button type="button" aria-pressed={!!draft.done} className={styles.secondary}
              disabled={!draft.done && !!Object.keys(problems).length}
              onClick={() => changeDraft((row) => ({ ...row, done: !row.done }))}>
              <Check size={16} aria-hidden /> {draft.done ? "Done" : "Mark done"}
            </button>
            <CopyButton value={message.body} label="body" showLabel disabled={!!problems.body} />
          </>
        )}
      </div>
    </div>
  );
}
