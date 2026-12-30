"use client";

import { useEffect, useState } from "react";
import { useDataNavigation } from "@/components/data/use-data-navigation";
import { reopenChanged, summary, type Campaign, type Content, type Summary } from "@/lib/email/campaign";

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function requestEmail<T>(path = "", init?: RequestInit): Promise<T> {
  const response = await fetch("/api/email" + path, {
    cache: "no-store", signal: AbortSignal.timeout(30_000), ...init,
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      window.dispatchEvent(new Event("velocity-email-access-lost"));
    }
    const data = await response.json().catch(() => null);
    throw new RequestError(response.status, data?.error ?? "Email is unavailable.");
  }
  return response.json();
}

type Editor = {
  campaign: Campaign;
  dirty: boolean;
  saving: boolean;
  error?: string;
  conflict?: boolean;
};

const open = (campaign: Campaign, dirty = false): Editor => ({ campaign, dirty, saving: false });

async function readCampaign(id?: string) {
  const { campaigns } = await requestEmail<{ campaigns: Summary[] }>();
  const selected = id ?? campaigns[0]?.id;
  const campaign = selected ? await requestEmail<Campaign>("?id=" + selected) : null;
  return { campaigns, campaign };
}

export function useCampaigns() {
  const [library, setLibrary] = useState<Summary[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshError, setRefreshError] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [selection, setSelection] = useState<{ id?: string }>({});
  const current = editor?.campaign;
  const dirty = !!editor?.dirty;
  const saving = !!editor?.saving;
  useDataNavigation({ dirty, busy: saving });

  function load(id?: string) {
    if (loading || saving || (dirty && !window.confirm("Discard your unsaved changes and load the saved version?"))) return;
    setLoading(true);
    setLoadError("");
    setRefreshError(false);
    setSelection({ id });
  }

  useEffect(() => {
    let active = true;
    readCampaign(selection.id).then(({ campaigns, campaign }) => {
      if (!active) return;
      setLibrary(campaigns);
      setEditor(campaign && open(campaign));
    }).catch(() => {
      if (active) setLoadError("Couldn’t load your campaigns. Check your connection and try again.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [selection]);

  // Check for Codex edits on return without replacing an open recipient form,
  // an unsaved paste, or the message the owner is in the middle of copying.
  useEffect(() => {
    if (loading) return;
    let active = true;
    async function refresh() {
      try {
        const { campaigns } = await requestEmail<{ campaigns: Summary[] }>();
        if (!active) return;
        setRefreshError(false);
        setLibrary(campaigns);
      } catch {
        if (active) setRefreshError(true);
      }
    }
    if (refreshCount && !current) void refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [current, loading, refreshCount]);

  // Serialize writes. Typing during a save keeps the newer content and adopts
  // only the server revision, so the next save can never roll the editor back.
  useEffect(() => {
    if (!editor?.dirty || editor.saving || editor.error || loading) return;
    const sent = editor.campaign;
    const timer = setTimeout(async () => {
      setEditor((state) => state && { ...state, saving: true });
      try {
        const saved = await requestEmail<Campaign>("", {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: sent.id, revision: sent.revision, content: sent.content }),
        });
        setLibrary((rows) => [summary(saved), ...rows.filter((row) => row.id !== saved.id)]);
        setEditor((state) => state && state.campaign !== sent
          ? open({ ...saved, content: state.campaign.content }, true)
          : open(saved));
      } catch (error) {
        setEditor((state) => state && {
          ...state, saving: false, conflict: error instanceof RequestError && error.status === 409,
          error: error instanceof RequestError ? error.message : "Couldn’t save. Your edits are still here.",
        });
      }
    }, sent.revision ? 550 : 0);
    return () => clearTimeout(timer);
  }, [editor, loading]);

  function create(content: Content) {
    if (loading || saving) return;
    setLoadError("");
    setEditor(open({ id: crypto.randomUUID(), revision: 0, updatedAt: "", content }, true));
  }

  function edit(update: (content: Content) => Content) {
    setEditor((state) => {
      if (!state) return state;
      const { campaign } = state;
      const content = reopenChanged(campaign.content, update(campaign.content));
      return {
        ...state, campaign: { ...campaign, content }, dirty: true,
        error: state.conflict ? state.error : undefined,
      };
    });
  }

  function retry() {
    setEditor((state) => state && { ...state, error: undefined });
  }

  const newer = current ? library.some((row) => row.id === current.id && row.revision > current.revision)
    : library.length > 0;
  return { current, library, loading, loadError, refreshError, newer, dirty, saving, error: editor?.error,
    conflict: editor?.conflict, load, create, edit, retry, refresh: () => setRefreshCount((count) => count + 1) };
}
