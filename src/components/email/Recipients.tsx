import { useState, type FormEvent } from "react";
import { Check, ClipboardPaste, Plus } from "lucide-react";
import { useDataNavigation } from "@/components/data/use-data-navigation";
import { addresses, MAX_DRAFTS, type Draft } from "@/lib/email/campaign";
import { parseRecipients } from "@/lib/email/paste";
import { Dialog } from "./Controls";
import styles from "./Email.module.css";

type Row = Omit<Draft, "id" | "done">;
const example = "Name\tTo\tNote\nAlex\talex@example.com\tYour warm-up starts at 8.";

function RecipientForm({ existing, onSubmit, initial }: {
  existing: Draft[]; onSubmit: (name: string, recipients: Draft[]) => void;
  initial?: boolean;
}) {
  const [name, setName] = useState("");
  const [paste, setPaste] = useState("");
  useDataNavigation({ dirty: !!(name || paste), busy: false });
  const result = paste.trim() ? parseRecipients(paste) : { rows: [] as Row[] };
  const used = new Set(existing.flatMap((draft) => addresses(draft.to.toLowerCase())));
  const duplicate = result.rows.some((row) => addresses(row.to.toLowerCase()).some((address) => used.has(address)));
  const count = result.rows.length;
  const error = result.error ?? (count + existing.length > MAX_DRAFTS ? "A campaign can have up to 200 drafts."
    : duplicate ? "An address in this list already has a draft in this campaign." : "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (error || (initial && !name.trim()) || (!initial && !count)) return;
    onSubmit(name.trim(), result.rows.map((row) => ({ ...row, id: crypto.randomUUID() })));
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      {initial && (
        <label className={styles.label}>
          Campaign name
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Weekend meet reminders" autoComplete="off" />
        </label>
      )}
      <label className={styles.label}>
        <span>Paste recipients {initial && <span className={styles.muted}>(optional)</span>}</span>
        <textarea rows={initial ? 5 : 7} aria-label="Paste recipients" value={paste}
          placeholder={example} autoComplete="off" spellCheck={false} maxLength={3_000_000}
          onChange={(e) => setPaste(e.target.value)} />
      </label>
      <p className={styles.help}>Paste addresses or spreadsheet rows with name, email and personal note. Each row becomes a separate draft.</p>
      <details className={styles.format}>
        <summary>More paste options</summary>
        <p>Use tabs or CSV. With headings, you can include Name, To, From, Cc, Bcc, Subject, Body and Note in any order. Only To is required. Blank Cc or Bcc cells clear the shared list.</p>
        <p>For a single draft to multiple people, use a To heading and separate the addresses in that cell with semicolons. A plain list creates one draft per address.</p>
      </details>
      <div aria-live="polite">
        {error ? <p className={styles.error}>{error}</p> : count > 0 && (
          <p className={styles.valid}><Check size={16} aria-hidden />{count} {count === 1 ? "draft" : "drafts"} ready to add</p>
        )}
      </div>
      <div className={styles.actions}>
        {!initial &&
          <button type="button" className={styles.secondary} disabled={!!paste.trim()}
            onClick={() => onSubmit("", [{ id: crypto.randomUUID(), name: "", to: "", note: "" }])}>
            <Plus size={16} aria-hidden /> Blank draft
          </button>}
        <button className={styles.primary} disabled={!!error || (initial ? !name.trim() : !count)}>
          {initial ? <Plus size={17} aria-hidden /> : <ClipboardPaste size={16} aria-hidden />}
          {initial ? "Create campaign" : "Add drafts"}
        </button>
      </div>
    </form>
  );
}

export function NewCampaign({ create, close }: {
  create: (name: string, drafts: Draft[]) => void; close?: () => void;
}) {
  const form = <RecipientForm initial existing={[]} onSubmit={create} />;
  if (close) return <Dialog title="New campaign" onClose={close}>{form}</Dialog>;
  return (
    <section className={styles.start}>
      <h2>Start a campaign</h2>
      <p>Write the shared message once. Personalize each draft, then copy it into your email app.</p>
      {form}
    </section>
  );
}

export function AddRecipients({ existing, add, close }: {
  existing: Draft[]; add: (drafts: Draft[]) => void; close: () => void;
}) {
  return (
    <Dialog title="Add recipients" onClose={close}>
      <RecipientForm existing={existing} onSubmit={(_, drafts) => add(drafts)} />
    </Dialog>
  );
}
