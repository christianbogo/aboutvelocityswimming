import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, List, Plus, Search, Trash2 } from "lucide-react";
import { draftIssues, MAX_DRAFTS, resolveDraft, type Content, type Draft } from "@/lib/email/campaign";
import { AddRecipients } from "./Recipients";
import { Composer } from "./Composer";
import styles from "./Email.module.css";

export function Messages({ content, edit }: {
  content: Content; edit: (update: (value: Content) => Content) => void;
}) {
  const { drafts, shared } = content;
  const [selected, setSelected] = useState(drafts[0]?.id);
  const [sharedMode, setSharedMode] = useState(!shared.body && !drafts.some((draft) => draft.body));
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [pinned, setPinned] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const done = drafts.filter((draft) => draft.done).length;
  const all = drafts.map((draft, index) => {
    const incomplete = Object.keys(draftIssues(resolveDraft(shared, draft))).length > 0;
    return { draft, index, incomplete };
  });
  function matching(query: string, view: string, pin?: string) {
    const term = query.trim().toLowerCase();
    return all.filter(({ draft, incomplete }) => draft.id === pin || (
      (view === "all" || (view === "done" ? draft.done : view === "check" ? incomplete : !draft.done)) &&
      (!term || [draft.name, draft.to].some((value) => value.toLowerCase().includes(term)))));
  }
  const rows = matching(search, filter, pinned);
  const position = Math.max(0, rows.findIndex((row) => row.draft.id === selected));
  const current = rows[position]?.draft;
  const isShared = sharedMode || drafts.length === 0;

  useEffect(() => {
    const viewport = list.current;
    const active = viewport?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (!active || !viewport) return;
    const observer = new ResizeObserver(() => {
      const top = active.offsetTop;
      const bottom = top + active.offsetHeight;
      if (top < viewport.scrollTop) viewport.scrollTop = top;
      if (bottom > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = bottom - viewport.clientHeight;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [current?.id, expanded, isShared, position, rows.length]);

  function select(id: string) {
    setPinned(undefined);
    setSelected(id);
    setSharedMode(false);
    setExpanded(false);
  }

  function narrow(query: string, view: string) {
    const matches = matching(query, view);
    setPinned(undefined);
    setSearch(query);
    setFilter(view);
    setSelected((matches.find((row) => row.draft.id === current?.id) ?? matches[0])?.draft.id);
  }

  function add(newDrafts: Draft[]) {
    edit((before) => ({ ...before, drafts: [...before.drafts, ...newDrafts] }));
    setAdding(false);
    setFilter("all");
    setSearch("");
    select(newDrafts[0].id);
  }

  function changeDraft(update: (draft: Draft) => Draft) {
    // Editing the searched address or fixing the last issue must not move the
    // rest of the user's keystrokes into a different recipient's message.
    setPinned(current.id);
    setSelected(current.id);
    edit((before) => ({
      ...before, drafts: before.drafts.map((draft) => draft.id === current?.id ? update(draft) : draft),
    }));
  }

  function remove() {
    if (!current || !window.confirm("Remove this draft from the campaign? This cannot be undone.")) return;
    edit((before) => ({ ...before, drafts: before.drafts.filter((draft) => draft.id !== current.id) }));
    setSelected((rows[position + 1] ?? rows[position - 1])?.draft.id);
  }

  return (
    <section aria-label="Campaign drafts" className={styles.workspace}>
      <aside className={styles.rail} data-expanded={expanded}>
        <div className={styles.railHeader}>
          <h2>Drafts <span>{drafts.length}</span></h2>
          <button className={styles.toggle} type="button" aria-label="Browse drafts" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            <List size={17} aria-hidden /> Drafts ({drafts.length}) <ChevronDown size={14} aria-hidden />
          </button>
          <button className={styles.textButton} type="button" disabled={drafts.length >= MAX_DRAFTS} onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden /> Add recipients
          </button>
        </div>
        <div className={styles.railBody}>
          {drafts.length ? (
            <>
              <div className={styles.search}>
                <Search size={16} aria-hidden />
                <input type="search" aria-label="Search drafts" placeholder="Name or address" value={search} autoComplete="off"
                  onChange={(event) => narrow(event.target.value, filter)} />
              </div>
              <div className={styles.filter}>
                <select aria-label="Filter drafts" value={filter} onChange={(event) => narrow(search, event.target.value)}>
                  <option value="all">All drafts</option>
                  <option value="open">To do</option>
                  <option value="check">Needs info</option>
                  <option value="done">Done</option>
                </select>
                <span>{done} of {drafts.length} done</span>
              </div>
              <div className={styles.list} ref={list} role="group" aria-label="Recipients">
                {rows.map(({ draft, index, incomplete }) => (
                  <button key={draft.id} type="button" aria-current={!isShared && draft.id === current?.id}
                    className={styles.recipient} onClick={() => select(draft.id)}>
                    <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
                    <span>
                      <strong>{draft.name.trim() || draft.to || "New recipient"}</strong>
                      {draft.name.trim() && <small>{draft.to || "Add address"}</small>}
                    </span>
                    {incomplete ? <CircleAlert size={15} role="img" aria-label="Needs info" className={styles.warning} /> :
                      draft.done ? <Check size={16} role="img" aria-label="Done" className={styles.complete} /> : null}
                  </button>
                ))}
                {!rows.length && <p className={styles.empty}>No matching drafts</p>}
              </div>
            </>
          ) : <p className={styles.empty}>Add a recipient or paste a list to create drafts from your shared message.</p>}
        </div>
      </aside>

      <div className={styles.panel}>
        <div className={styles.panelHead}>
          <div className={styles.mode} role="group" aria-label="Editing scope">
            <button type="button" aria-pressed={!isShared} disabled={!drafts.length} onClick={() => setSharedMode(false)}>Draft</button>
            <button type="button" aria-pressed={isShared} onClick={() => setSharedMode(true)}>Shared message</button>
          </div>
          {!isShared && current && (
            <div className={styles.pager}>
              <button className={styles.icon} type="button" aria-label="Previous draft" disabled={position === 0}
                onClick={() => select(rows[position - 1].draft.id)}><ChevronLeft size={17} aria-hidden /></button>
              <span>{position + 1} / {rows.length}</span>
              <button className={styles.icon} type="button" aria-label="Next draft" disabled={position === rows.length - 1}
                onClick={() => select(rows[position + 1].draft.id)}><ChevronRight size={17} aria-hidden /></button>
            </div>
          )}
        </div>
        {current || isShared ? (
          <Composer key={isShared ? "shared" : current.id} content={content}
            draft={isShared ? undefined : current} changeDraft={changeDraft}
            changeShared={(key, value) => edit((before) => ({ ...before, shared: { ...before.shared, [key]: value } }))}
            footer={isShared ? (
              <button type="button" className={styles.primary} onClick={() => {
                if (!drafts.length) setAdding(true);
                else { setSearch(""); setFilter("all"); select(current?.id ?? drafts[0].id); }
              }}>
                {drafts.length ? "Review drafts" : "Add recipients"} <ChevronRight size={16} aria-hidden />
              </button>
            ) : (
              <button type="button" className={styles.remove} aria-label="Remove draft" title="Remove draft" onClick={remove}>
                <Trash2 size={16} aria-hidden />
              </button>
            )}
          />
        ) : (
          <div className={styles.empty}>
            <p>No drafts match this view.</p>
            <button type="button" className={styles.textButton} onClick={() => narrow("", "all")}>Show all drafts</button>
          </div>
        )}
      </div>
      {adding && <AddRecipients existing={drafts} add={add} close={() => setAdding(false)} />}
    </section>
  );
}
