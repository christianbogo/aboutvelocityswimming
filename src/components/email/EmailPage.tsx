"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, FolderOpen, LockKeyhole, Pencil, Plug, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "@/features/auth/context";
import type { Draft } from "@/lib/email/campaign";
import { Connection } from "./Connection";
import { Dialog } from "./Controls";
import { Messages } from "./Messages";
import { NewCampaign } from "./Recipients";
import { useCampaigns } from "./use-campaigns";
import styles from "./Email.module.css";

export default function EmailPage() {
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const hide = () => setDenied(true);
    window.addEventListener("velocity-email-access-lost", hide);
    return () => window.removeEventListener("velocity-email-access-lost", hide);
  }, []);
  if (denied) return (
    <main className="p-12 text-center" role="alert">
      <p>Your Email session has ended.</p>
      <a className="underline" href="/login">Sign in again</a>
    </main>
  );
  return <Workspace />;
}

function Workspace() {
  const { user } = useAuth();
  const workspace = useCampaigns();
  const { current, library, dirty, saving, loading, loadError, error, conflict, edit, load } = workspace;
  const [dialog, setDialog] = useState<"connect" | "new" | "rename" | null>(null);
  const [name, setName] = useState("");
  const close = () => setDialog(null);
  const busy = loading || dirty || saving;

  function create(title: string, drafts: Draft[]) {
    workspace.create({
      name: title,
      shared: { from: user?.email ?? "", cc: "", bcc: "", subject: "", body: "" },
      drafts,
    });
    close();
  }

  return (
    <main className={styles.page} aria-labelledby="email-heading">
      <div className={styles.inner}>
        <header className={styles.top}>
          <div className={styles.heading}>
            <h1 id="email-heading">Email</h1>
            <span><LockKeyhole size={13} aria-hidden /> Private drafts</span>
          </div>
          <div className={styles.actions}>
            {!current && !loading && !loadError && (
              <button type="button" aria-label="Refresh campaigns" title="Refresh campaigns"
                className={styles.icon} onClick={workspace.refresh}>
                <RefreshCw size={16} aria-hidden />
              </button>
            )}
            <button type="button" className={styles.secondary} onClick={() => setDialog("connect")}>
              <Plug size={17} aria-hidden /> Connect Codex
            </button>
            {current && <button type="button" className={styles.primary} disabled={busy} onClick={() => setDialog("new")}>
              <Plus size={17} aria-hidden /> New campaign
            </button>}
          </div>
        </header>

        {loadError && <div className={styles.alert} role="alert">
          <p>{loadError}</p><button type="button" onClick={() => load(current?.id)} disabled={busy}>Retry</button>
        </div>}
        {!loading && !loadError && !conflict && (workspace.newer || workspace.refreshError) && (
          <div className={styles.notice} role="status">
            <span>{workspace.refreshError ? "Couldn’t check for changes." :
              current ? "This campaign has a newer version." : "A saved campaign is available."}</span>
            <button type="button" className={styles.textButton} disabled={saving} onClick={() => {
              if (current || window.confirm("Load the latest campaign and discard any unfinished setup here?")) load(current?.id);
            }}>Load latest</button>
          </div>
        )}
        {!current && loading && <p role="status">Loading campaigns…</p>}
        {!current && !loading && !loadError && <NewCampaign create={create} />}
        {current && (
          <>
            <div className={styles.campaignBar}>
              <div className={styles.campaignName}>
                <label className={styles.select}>
                  <FolderOpen size={18} aria-hidden />
                  <select value={current.id} aria-label="Campaign" onChange={(e) => load(e.target.value)} disabled={busy}>
                    {!library.some((item) => item.id === current.id) && <option value={current.id}>{current.content.name}</option>}
                    {library.map((row) => <option value={row.id} key={row.id}>{row.id === current.id ? current.content.name : row.name}</option>)}
                  </select>
                  <ChevronDown size={16} aria-hidden />
                </label>
                <button type="button" className={styles.icon} title="Rename campaign" aria-label="Rename campaign" disabled={loading}
                  onClick={() => { setName(current.content.name); setDialog("rename"); }}>
                  <Pencil size={15} aria-hidden />
                </button>
              </div>
              <span className={styles.status} role="status">
                {loading ? "Loading…" : error ? "Unsaved" : saving || dirty ? "Saving…" : <><Check size={15} aria-hidden /> Saved</>}
              </span>
              <button type="button" aria-label="Refresh campaigns" title="Refresh campaigns"
                className={styles.icon} disabled={busy} onClick={() => load(current.id)}>
                <RefreshCw size={16} aria-hidden />
              </button>
            </div>
            {error && <div className={styles.alert} role="alert">
              <p>{conflict ? "Another edit was saved first. Your changes are still here." : error}</p>
              {conflict ? (
                <>
                  <button type="button" disabled={loading} onClick={() => workspace.create({
                    ...current.content, name: current.content.name.slice(0, 112) + " (copy)",
                  })}>Save as copy</button>
                  <button type="button" disabled={loading} onClick={() => load(current.id)}>Load saved version</button>
                </>
              ) : <button type="button" disabled={loading} onClick={workspace.retry}>Retry save</button>}
            </div>}
            <div inert={loading}>
              <Messages key={current.id} content={current.content} edit={edit} />
            </div>
          </>
        )}

        {dialog === "connect" && <Connection close={close} />}
        {dialog === "new" && <NewCampaign close={close} create={create} />}
        {dialog === "rename" && <Dialog title="Rename campaign" onClose={close}>
          <form className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) {
              edit((content) => ({ ...content, name: name.trim() }));
              close();
            }
          }}>
            <label className={styles.label}>Campaign name
              <input value={name} required maxLength={120} onChange={(event) => setName(event.target.value)} />
            </label>
            <div className={styles.actions}><button className={styles.primary} disabled={!name.trim()}>Rename</button></div>
          </form>
        </Dialog>}
      </div>
    </main>
  );
}
