export const MAX_DRAFTS = 200;
export const limits = {
  from: 320, to: 2000, cc: 2000, bcc: 2000, subject: 500, body: 30000,
  name: 150, note: 10000,
} as const;

export type Shared = {
  from: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
};

// Omitted fields inherit. An explicit empty Cc or Bcc clears that shared list.
export type Draft = Partial<Shared> & {
  id: string;
  name: string;
  to: string;
  note: string;
  done?: boolean;
};

export type Content = { name: string; shared: Shared; drafts: Draft[] };
export type Revision = { id: string; revision: number };
export type Campaign = Revision & { updatedAt: string; content: Content };
export type Summary = Revision & { updatedAt: string; name: string; count: number };

export function summary({ id, revision, updatedAt, content }: Campaign): Summary {
  return { id, revision, updatedAt, name: content.name, count: content.drafts.length };
}

export function isAddress(value: string) {
  if (value.length > 254) return false;
  const [local, domain, extra] = value.split("@");
  if (!local || local.length > 64 || !domain || extra !== undefined) return false;
  const labels = domain.split(".");
  return local.split(".").every((part) => /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i.test(part)) &&
    labels.length > 1 && labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

export function addresses(value: string) {
  return value.split(/[,;]/).map((address) => address.trim()).filter(Boolean);
}

export const variables = ["{{name}}", "{{firstName}}", "{{note}}"] as const;

function render(template: string, draft: Draft) {
  const name = draft.name.trim();
  let remaining = limits.body - template.length;
  return template.replace(/\{\{\s*(name|firstName|note)\s*\}\}/g, (token, key) => {
    const value = key === "note" ? draft.note : key === "name" ? name : name.split(/\s+/)[0];
    // Leave missing fields visible so an incomplete draft is never mistaken for a finished one.
    if (!value.trim() || value.length - token.length > remaining) return token;
    remaining -= value.length - token.length;
    return value;
  });
}

export function resolveDraft(shared: Shared, draft: Draft) {
  return {
    from: draft.from ?? shared.from,
    to: draft.to,
    cc: draft.cc ?? shared.cc,
    bcc: draft.bcc ?? shared.bcc,
    subject: render(draft.subject ?? shared.subject, draft),
    body: render(draft.body ?? shared.body, draft),
  };
}

export type Message = ReturnType<typeof resolveDraft>;
export const fieldLabels = {
  from: "From", to: "To", cc: "Cc", bcc: "Bcc", subject: "Subject", body: "Body",
} as const;

export function draftIssues(message: Message) {
  const issues: Partial<Record<keyof Message, string>> = {};
  if (!isAddress(message.from.trim())) issues.from = "Enter one sender address.";
  const seen = new Map<string, "to" | "cc" | "bcc">();
  for (const field of ["to", "cc", "bcc"] as const) {
    if (field !== "to" && !message[field].trim()) continue;
    for (const part of message[field].split(/[,;]/)) {
      const address = part.trim().toLowerCase();
      const prior = seen.get(address);
      if (!isAddress(address)) issues[field] = "Check the " + fieldLabels[field] + " address.";
      else if (prior) {
        // A blind-copy address repeated in a visible field must block both copies.
        issues[prior] = issues[field] = "Remove the duplicate recipient in " +
          (prior === field ? fieldLabels[field] : fieldLabels[prior] + " and " + fieldLabels[field]) + ".";
      }
      seen.set(address, field);
    }
  }
  for (const field of ["subject", "body"] as const) {
    if (!message[field].trim()) issues[field] = "Add a " + field + ".";
    else if (/\{\{|\}\}/.test(message[field])) issues[field] = "Fill in the missing " + field + " fields.";
  }
  if (/[\p{Cc}\u2028\u2029]/u.test(message.subject)) issues.subject = "Keep the subject on one line.";
  if (message.subject.length > limits.subject) issues.subject = "Shorten the subject.";
  return issues;
}

// Edits only reopen the affected messages, including edits to shared text.
export function reopenChanged(previous: Content, next: Content): Content {
  const before = new Map(previous.drafts.map((draft) => [draft.id, draft]));
  const drafts = next.drafts.map((draft) => {
    const old = before.get(draft.id);
    if (!draft.done || !old?.done) return draft;
    const was = resolveDraft(previous.shared, old);
    const now = resolveDraft(next.shared, draft);
    return Object.keys(was).some((key) => was[key as keyof Message] !== now[key as keyof Message])
      ? { ...draft, done: false }
      : draft;
  });
  return { ...next, drafts };
}
