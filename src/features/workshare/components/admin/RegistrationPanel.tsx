"use client";

import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/shared/Button";
import { useUpdateBlocker } from "@/hooks/useUpdateBlocker";
import type {
  RegistrationChange,
  RegistrationReview,
} from "../../lib/registration";

const endpoint = "/api/workshare/registration";
const lists = ["pending", "archived", "declined"] as const;
type List = (typeof lists)[number];

async function response<T>(result: Response): Promise<T> {
  const body = await result.json();
  if (!result.ok)
    throw new Error(body.error || "Unable to load registration changes.");
  return body.data;
}
async function getReview(signal?: AbortSignal) {
  return response<RegistrationReview>(
    await fetch(endpoint, { cache: "no-store", signal }),
  );
}

export function RegistrationPanel({
  onApproved,
  onOpenAccount,
  onBusyChange,
}: {
  onBusyChange: (busy: boolean) => void;
  onApproved: () => void;
  onOpenAccount: (id: string) => void;
}) {
  const [review, setReview] = useState<RegistrationReview>();
  const [list, setList] = useState<List>("pending");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  useUpdateBlocker(busy);
  useEffect(() => {
    const controller = new AbortController();
    getReview(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setReview(data);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [attempt]);

  async function act(action: string, change?: RegistrationChange, file?: File) {
    if (!review || lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusyChange(true);
    setMessage("");
    setError("");
    try {
      let source;
      if (file) {
        if (
          file.size > 8 * 1024 * 1024 ||
          !file.name.toLowerCase().endsWith(".xlsx")
        )
          throw new Error(
            "Choose a TeamUnify .xlsx workbook smaller than 8 MB.",
          );
        const { parseRegistrationWorkbook } =
          await import("../../lib/registration-workbook");
        source = parseRegistrationWorkbook(
          new Uint8Array(await file.arrayBuffer()),
          file.name,
        );
      }
      await response(
        await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            key: change?.key,
            revision: review.revision,
            expected: change?.decision ?? (list === "pending" ? null : list),
            source,
          }),
        }),
      );
      if (action === "approve") onApproved();
      if (file) setList("pending");
      setMessage(
        file
          ? "Export ready for review."
          : action === "approve"
            ? "Roster change applied."
            : action === "always_declined"
              ? "These exact changes will be automatically declined in future exports."
              : action === "restore" && change?.decision === "always_declined"
                ? "Always decline removed. Matching changes can be reviewed again."
                : "Review updated.",
      );
      setReview(await getReview());
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to process this registration update.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
      onBusyChange(false);
      if (input.current) input.current.value = "";
    }
  }
  const items = review?.[list] ?? [];
  return (
    <section className="max-w-4xl space-y-5" aria-label="Registration updates">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Update Accounts / Athletes</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Upload a full TeamUnify registration export. Review additions,
            edits, and missing registrations before applying them.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Always decline remembers these exact changes for the same account or
            athlete in future exports. Undo it from the Declined list.
          </p>
        </div>
        <input
          ref={input}
          type="file"
          accept=".xlsx"
          hidden
          aria-label="TeamUnify registration export"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void act("upload", undefined, file);
          }}
        />
        <Button
          type="button"
          disabled={busy || !review}
          onClick={() => input.current?.click()}
        >
          <Upload aria-hidden="true" className="mr-2 size-4" />
          Upload export
        </Button>
      </div>
      {review?.revision && (
        <p className="text-sm">
          <strong>{review.filename}</strong> · {review.rowCount} registration
          rows · {review.accountCount} accounts
        </p>
      )}
      <div className="flex flex-wrap gap-2" aria-label="Review status">
        {lists.map((key) => (
          <Button
            key={key}
            size="sm"
            variant={key === list ? "primary" : "outline"}
            aria-pressed={key === list}
            disabled={busy}
            onClick={() => setList(key)}
          >
            {
              {
                pending: "Pending",
                archived: "Archived for manual fixing",
                declined: "Declined",
              }[key]
            }{" "}
            {review && `(${review[key].length})`}
          </Button>
        ))}
      </div>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {error}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setError("");
              setAttempt((v) => v + 1);
            }}
          >
            Refresh review
          </Button>
        </div>
      )}
      <p role="status" className="text-sm text-text-secondary">
        {busy
          ? "Updating review…"
          : message || (!review && !error ? "Loading review…" : "")}
      </p>
      {review && !items.length && (
        <p className="text-sm text-text-secondary">
          {!review.revision
            ? "Choose an export to compare it with the team roster."
            : list === "pending"
              ? "No pending registration changes."
              : list === "archived"
                ? "No changes archived for manual fixing."
                : "No declined changes."}
        </p>
      )}
      <ul className="space-y-3">
        {items.map((change) => (
          <li
            key={change.key}
            className="space-y-3 rounded-xl border border-border bg-surface p-4"
          >
            <div>
              <p className="text-xs text-text-secondary">
                {change.accountName}
                {change.rows.length
                  ? ` · Export row${change.rows.length > 1 ? "s" : ""} ${change.rows.join(", ")}`
                  : ""}
              </p>
              <h3 className="font-semibold">{change.title}</h3>
              {change.decision === "always_declined" && (
                <p className="mt-1 text-xs font-semibold text-text-secondary">
                  Always declined
                </p>
              )}
            </div>
            {change.manual && <p className="text-sm">{change.manual}</p>}
            <table className="w-full table-fixed text-left text-xs">
              <thead className="text-text-secondary">
                <tr>
                  <th className="w-1/4 pb-1">Field</th>
                  <th>Site</th>
                  <th>TeamUnify / proposed</th>
                </tr>
              </thead>
              <tbody>
                {change.fields.map((f, i) => (
                  <tr key={i} className="border-t border-border align-top">
                    <th className="py-1 pr-2 font-medium">{f.label}</th>
                    <td className="whitespace-pre-line break-words py-1 pr-2">
                      {f.before || "—"}
                    </td>
                    <td className="whitespace-pre-line break-words py-1">
                      {f.after || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2">
              {list === "pending" ? (
                <>
                  {!change.manual && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void act("approve", change)}
                    >
                      Approve
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act("archived", change)}
                  >
                    Archive for manual fixing
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void act("declined", change)}
                  >
                    Decline
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      change.current
                        ? "restore"
                        : list === "archived"
                          ? "resolve"
                          : "restore",
                      change,
                    )
                  }
                >
                  {change.decision === "always_declined"
                    ? "Stop always declining"
                    : change.current
                      ? "Return to pending"
                      : list === "archived"
                        ? "Mark resolved"
                        : "Clear decision"}
                </Button>
              )}
              {!change.manual && change.decision !== "always_declined" &&
                (list === "pending" ||
                  change.current ||
                  !!change.ruleKeys?.length) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act("always_declined", change)}
                  >
                    Always decline
                  </Button>
                )}
              {change.accountId && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onOpenAccount(change.accountId!)}
                >
                  Open account
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
