import { useEffect, useState } from "react";
import { KeyRound, Unplug } from "lucide-react";
import { useUpdateBlocker } from "@/hooks/useUpdateBlocker";
import { CopyButton, Dialog } from "./Controls";
import { requestEmail } from "./use-campaigns";
import styles from "./Email.module.css";

type KeyStatus = { expiresAt: string | null; token?: string };

const launch = "(read -rs 'key?Paste Email key and press Return: ' && echo && VELOCITY_EMAIL_TOKEN=\"$key\" codex)";

export function Connection({ close }: { close: () => void }) {
  const [status, setStatus] = useState<KeyStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useUpdateBlocker(busy || !!status?.token);
  const command = "codex mcp add velocity_email --url " + window.location.origin +
    "/api/mcp/email --bearer-token-env-var VELOCITY_EMAIL_TOKEN";

  useEffect(() => {
    let active = true;
    requestEmail<KeyStatus>("/connection").then((data) => {
      if (active) setStatus(data);
    }).catch(() => {
      if (active) setError("Couldn’t check the connection. Close this window and try again.");
    });
    return () => { active = false; };
  }, []);

  async function changeKey(method: "POST" | "DELETE") {
    if (status?.expiresAt && !window.confirm(method === "DELETE"
      ? "Disconnect Codex? The current key will stop working immediately."
      : "Replace the current key? The old key will stop working immediately.")) return;
    setBusy(true);
    setError("");
    try {
      setStatus(await requestEmail<KeyStatus>("/connection", { method }));
    } catch {
      setError("Couldn’t confirm the key change. Reopen this window to check its status.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Connect Codex" onClose={close} busy={busy}>
      <p>Codex can read and edit all your Email drafts through MCP. This connection can’t send email or access Gmail or the team directory.</p>
      <div className={styles.keyBox}>
        <div className={styles.row}>
          <strong>{!status ? "Checking access…" : status.expiresAt
            ? "Key expires " + new Date(status.expiresAt).toLocaleDateString()
            : "No active key"}</strong>
          {status?.expiresAt &&
            <button type="button" className={styles.textButton} disabled={busy} onClick={() => changeKey("DELETE")}>
              <Unplug size={15} aria-hidden /> Revoke key
            </button>}
        </div>
        {status?.token ? (
          <>
            <p>Save this key in your password manager before closing. It won’t be shown again. Keep it out of chat.</p>
            <div className={styles.secret}>
              <input aria-label="One-time key" type="password" readOnly autoComplete="off" value={status.token} onFocus={(e) => e.target.select()} />
              <CopyButton value={status.token} label="key" showLabel />
            </div>
          </>
        ) : (
          <button type="button" className={styles.secondary} disabled={!status || busy} onClick={() => changeKey("POST")}>
            <KeyRound size={16} aria-hidden /> {status?.expiresAt ? "Replace key" : "Create 30-day key"}
          </button>
        )}
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <details className={styles.setup} open={!status?.expiresAt || !!status.token}>
        <summary>Set up Codex in Terminal</summary>
        <ol className={styles.steps}>
          <li>With the Codex CLI installed, register the connection once.
            <div className={styles.command}><code>{command}</code><CopyButton label="command" value={command} /></div>
          </li>
          <li>On a Mac using zsh, run this to start a session. Paste your key at the hidden prompt.
            <div className={styles.command}><code>{launch}</code><CopyButton label="launch command" value={launch} /></div>
          </li>
        </ol>
      </details>
      <p>Try asking Codex, “Use Velocity Email to shorten the shared message in my latest campaign. Keep the individual notes.”</p>
    </Dialog>
  );
}
