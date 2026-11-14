import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { saveDraft } from "./edit.mjs";

const PANEL = "notion";
type Fail = { ok: false; error: { code: string; message: string } };
type Res<T> = ({ ok: true } & T) | Fail;
type Status = { state: "connected" | "waiting" | "attention" | "disconnected" | "unavailable"; signInUrl: string | null };
type Hit = { id: string; title: string; url?: string; type?: string };
type Page = { page: string; title?: string; url?: string; text: string; content: string | null; truncated: boolean };

// Classes copied from @bb/shared-ui Button / Input so no UI package is added.
const BUTTON =
  "inline-flex h-8 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";
const PRIMARY = `${BUTTON} bg-foreground text-background hover:bg-foreground/90`;
const OUTLINE = `${BUTTON} border border-input bg-transparent hover:bg-state-hover hover:text-foreground`;
const GHOST = `${BUTTON} hover:bg-state-hover hover:text-foreground`;
const FIELD =
  "w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

/** RPC call that always resolves: transport/validation failures become a readable `Fail`. */
function useNotion() {
  const rpc = useRpc<any>();
  return useCallback(
    async <T,>(method: string, input: unknown): Promise<Res<T>> => {
      try {
        return (await rpc.call(method, input)) as Res<T>;
      } catch (e) {
        return { ok: false, error: { code: "failed", message: e instanceof Error && e.message ? e.message : "Couldn’t reach BB." } };
      }
    },
    [rpc],
  );
}

/** Connection status; re-read when the user returns from the sign-in tab. */
function useStatus() {
  const call = useNotion();
  const [status, setStatus] = useState<Res<Status> | null>(null);
  const refresh = useCallback(async () => setStatus(await call<Status>("status", null)), [call]);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  return { status, refresh };
}

const COPY: Record<Status["state"], { badge: string; text: string; action?: string; tone: string }> = {
  disconnected: { badge: "Not connected", text: "Give this BB server access to a Notion workspace through Notion’s official connection.", action: "Connect Notion", tone: "text-muted-foreground" },
  waiting: { badge: "Waiting for Notion", text: "A sign-in is in progress. Finish it in the browser where you started, or start again.", action: "Continue sign-in", tone: "text-warning-text" },
  connected: { badge: "Connected", text: "Notion approved access to the workspace you chose, and BB checked that it works.", tone: "text-success" },
  attention: { badge: "Not connected", text: "The last sign-in didn’t finish. Open the connection page to try again.", action: "Try again", tone: "text-destructive-text" },
  unavailable: { badge: "Unavailable", text: "BB needs an https app address (BB_APP_URL) before Notion can be connected.", tone: "text-muted-foreground" },
};

function Badge({ state }: { state: Status["state"] }) {
  const c = COPY[state];
  return (
    <span role="status" className={`inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs ${c.tone}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {c.badge}
    </span>
  );
}

function Alert({ children }: { children: string }) {
  return (
    <p role="alert" className="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive-text">
      {children}
    </p>
  );
}

function Connection({ inPanel }: { inPanel?: boolean }) {
  const navigate = useBbNavigate();
  const { status, refresh } = useStatus();
  if (!status) return <p className="text-xs text-muted-foreground">Checking the connection…</p>;
  if (!status.ok)
    return (
      <div className="flex items-center gap-3">
        <Alert>{status.error.message}</Alert>
        <button type="button" className={OUTLINE} onClick={() => void refresh()}>Retry</button>
      </div>
    );
  const c = COPY[status.state];
  return (
    <section className={inPanel ? "space-y-3 rounded-lg border border-border p-4" : "space-y-3"} aria-labelledby="notion-connection-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="notion-connection-title" className="text-sm font-semibold text-foreground">Notion workspace</h2>
            <Badge state={status.state} />
          </div>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">{c.text}</p>
        </div>
        <div className="flex shrink-0 gap-2 self-start">
          {status.state === "connected" && !inPanel ? (
            <button type="button" className={OUTLINE} onClick={() => navigate.toPluginPanel(PANEL)}>Open Notion</button>
          ) : null}
          {c.action && status.signInUrl ? (
            <button type="button" className={PRIMARY} onClick={() => navigate.openUrl(status.signInUrl!)}>
              {c.action}
              <Icon name="ExternalLink" className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {c.action && status.signInUrl ? (
        <ul className="grid gap-2 border-t border-border pt-3 text-xs text-muted-foreground sm:grid-cols-2">
          <li className="flex gap-2">
            <Icon name="Search" className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span><span className="font-medium text-foreground">Read</span> — search and open pages and databases.</span>
          </li>
          <li className="flex gap-2">
            <Icon name="Edit" className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span><span className="font-medium text-foreground">Edit</span> — create pages and change their content.</span>
          </li>
          <li className="flex gap-2 sm:col-span-2">
            <Icon name="Lock" className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>Sign-in opens at {new URL(status.signInUrl).host} and then on notion.com. The access key stays on this BB server.</span>
          </li>
        </ul>
      ) : null}
    </section>
  );
}

function SearchView({ query, setQuery, hits, setHits }: { query: string; setQuery: (q: string) => void; hits: Res<{ results: Hit[]; more: boolean }> | null; setHits: (h: Res<{ results: Hit[]; more: boolean }> | null) => void }) {
  const call = useNotion();
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  // An empty query lists the pages shared with BB.
  const run = async (q: string) => {
    setBusy(true);
    setHits(await call("search", { query: q.trim(), limit: 25 }));
    setBusy(false);
  };
  useEffect(() => {
    if (!hits) void run("");
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(query);
  };
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row">
        <form role="search" onSubmit={submit} className="flex min-w-0 flex-1 gap-2">
          <input type="search" aria-label="Search Notion" placeholder="Search Notion" className={`${FIELD} h-8`} value={query} maxLength={500} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <button type="submit" className={PRIMARY} disabled={busy}>{busy ? "Searching…" : "Search"}</button>
        </form>
        <button type="button" className={OUTLINE} onClick={() => navigate.toPluginPanel(PANEL, { subPath: "new" })}>
          <Icon name="Plus" className="size-3.5" aria-hidden="true" />
          New page
        </button>
      </div>
      <div aria-live="polite">
        {!hits ? (
          <p className="text-xs text-muted-foreground" role="status">Loading your Notion pages…</p>
        ) : !hits.ok ? (
          <Alert>{hits.error.message}</Alert>
        ) : hits.results.length === 0 ? (
          <p className="text-xs text-muted-foreground">No pages found.</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {hits.results.map((h) => (
                <li key={h.id}>
                  <button type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" onClick={() => navigate.toPluginPanel(PANEL, { subPath: h.id })}>
                    <Icon name={h.type === "database" ? "GridView" : "AlignLeft"} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{h.title || "Untitled"}</span>
                    {h.type && h.type !== "page" ? <span className="text-xs text-muted-foreground">{h.type}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
            {hits.more ? <p className="mt-2 text-xs text-muted-foreground">Showing the first {hits.results.length}. Search to narrow it down.</p> : null}
          </>
        )}
      </div>
    </>
  );
}

function Back() {
  const navigate = useBbNavigate();
  return (
    <button type="button" className={GHOST} onClick={() => navigate.toPluginPanel(PANEL, { subPath: "" })}>
      <Icon name="ChevronLeft" className="size-3.5" aria-hidden="true" />
      Search
    </button>
  );
}

function PageView({ id }: { id: string }) {
  const call = useNotion();
  const [page, setPage] = useState<Res<Page> | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const load = useCallback(async () => setPage(await call<Page>("fetch", { page: id })), [call, id]);
  useEffect(() => {
    setPage(null);
    setDraft(null);
    setNote(null);
    void load();
  }, [load]);
  useEffect(() => {
    if (draft !== null) editor.current?.focus();
  }, [draft === null]);

  const save = async () => {
    if (!page?.ok || draft === null) return;
    setSaving(true);
    const r = await saveDraft(page, draft, (change) => call("update", { page: id, ...change }));
    setSaving(false);
    if (r.error) return setNote({ error: true, text: r.error });
    setPage(r.page);
    setDraft(null);
    if (r.saved) setNote({ error: false, text: "Saved to Notion." });
  };

  if (!page) return <p className="text-xs text-muted-foreground" role="status">Loading the page from Notion…</p>;
  if (!page.ok)
    return (
      <>
        <Back />
        <Alert>{page.error.message}</Alert>
      </>
    );
  return (
    <article className="space-y-3" aria-busy={saving}>
      <div className="flex flex-wrap items-center gap-2">
        <Back />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{page.title || "Notion page"}</h2>
        {page.url ? (
          <a className={OUTLINE} href={page.url} target="_blank" rel="noreferrer">
            Open in Notion
            <Icon name="ExternalLink" className="size-3.5" aria-hidden="true" />
          </a>
        ) : null}
        {draft === null ? (
          <button type="button" className={PRIMARY} disabled={page.content === null} onClick={() => { setNote(null); setDraft(page.content); }}>
            <Icon name="Edit" className="size-3.5" aria-hidden="true" />
            Edit
          </button>
        ) : (
          <>
            <button type="button" className={OUTLINE} disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
            <button type="button" className={PRIMARY} disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
          </>
        )}
      </div>
      {page.content === null ? <p className="text-xs text-muted-foreground">{page.truncated ? "This page is too long to show in full here, so editing is off." : "BB can’t edit this kind of page here."} Open it in Notion to edit.</p> : null}
      {note ? (note.error ? <Alert>{note.text}</Alert> : <p role="status" className="text-xs text-success">{note.text}</p>) : null}
      {draft === null ? (
        <pre className="whitespace-pre-wrap break-words rounded-lg border border-border p-4 font-mono text-xs leading-relaxed text-foreground">{page.content ?? page.text}</pre>
      ) : (
        <>
          <textarea ref={editor} aria-label="Page content" className={`${FIELD} min-h-[60vh] py-3 font-mono text-xs leading-relaxed`} value={draft} disabled={saving} onChange={(e) => setDraft(e.target.value)} />
          <p className="text-xs text-muted-foreground">Edit the text in place. BB sends only the changed passage to Notion; the rest of the page stays as it is.</p>
        </>
      )}
    </article>
  );
}

function CreateView() {
  const call = useNotion();
  const navigate = useBbNavigate();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await call<{ page: string }>("create", { title: title.trim(), ...(content.trim() ? { content } : {}) });
    setBusy(false);
    if (!r.ok) return setError(r.error.message);
    navigate.toPluginPanel(PANEL, { subPath: r.page, replace: true });
  };
  return (
    <form className="space-y-3" onSubmit={(e) => void submit(e)} aria-busy={busy}>
      <div className="flex items-center gap-2">
        <Back />
        <h2 className="text-sm font-semibold text-foreground">New private page</h2>
      </div>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-foreground">Title</span>
        <input className={`${FIELD} h-8`} value={title} maxLength={500} required autoFocus onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-foreground">Content <span className="font-normal text-muted-foreground">— Markdown, optional</span></span>
        <textarea className={`${FIELD} min-h-48 py-2 font-mono text-xs`} value={content} maxLength={100000} onChange={(e) => setContent(e.target.value)} />
      </label>
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">The page is created in your private pages in Notion.</p>
        <button type="submit" className={PRIMARY} disabled={busy || !title.trim()}>{busy ? "Creating…" : "Create page"}</button>
      </div>
    </form>
  );
}

function NotionPanel({ subPath }: { subPath: string }) {
  const { status } = useStatus();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Res<{ results: Hit[]; more: boolean }> | null>(null);
  const route = decodeURIComponent(subPath.split("/")[0] ?? "");
  const connected = status?.ok && status.state === "connected";
  return (
    <div className="h-full overflow-y-auto p-4 md:p-5">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        {!status ? (
          <p className="text-xs text-muted-foreground" role="status">Checking the connection…</p>
        ) : !connected ? (
          <Connection inPanel />
        ) : route === "new" ? (
          <CreateView />
        ) : route ? (
          <PageView id={route} />
        ) : (
          <SearchView query={query} setQuery={setQuery} hits={hits} setHits={setHits} />
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({ id: "connection", component: () => <Connection /> });
  app.slots.navPanel({ id: "notion", title: "Notion", icon: "AlignLeft", path: PANEL, component: NotionPanel });
});
