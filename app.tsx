import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  useBbNavigate,
  useRpc,
  type PluginPendingInteractionProps,
} from "@get-bb/plugin-sdk/app";

const PANEL = "notion";
type Fail = { ok: false; error: { code: string; message: string } };
type Res<T> = ({ ok: true } & T) | Fail;
type Status = { state: "connected" | "waiting" | "attention" | "disconnected" | "unavailable"; signInUrl: string | null };
type Hit = { id: string; title: string; url?: string; type?: string };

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

type List = Res<{ results: Hit[]; cursor?: string | null; more?: boolean }>;
const SECTIONS = [["recent", "Recent"], ["private", "Private"], ["favorite", "Favorites"], ["shared", "Shared"]] as const;
const ICON: Record<string, string> = { database: "GridView", folder: "Folder" };
const ROW = "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** One item: the title opens it in Notion (BB's browser panel when the client prefers it); pages and folders unfold their children. */
function Row({ hit }: { hit: Hit }) {
  const call = useNotion();
  const navigate = useBbNavigate();
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<List | null>(null);
  const toggle = async () => {
    setOpen(!open);
    if (!kids) setKids(await call("list", { page: hit.id }));
  };
  // Databases open in Notion: their rows and views are Notion's own UI.
  const folds = hit.type !== "database";
  return (
    <li>
      <div className="flex items-center gap-1">
        {folds ? (
          <button type="button" className={`${GHOST} size-7 px-0`} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${hit.title || "Untitled"}`} onClick={() => void toggle()}>
            <Icon name={open ? "ChevronDown" : "ChevronRight"} className="size-3.5" aria-hidden="true" />
          </button>
        ) : <span className="size-7 shrink-0" />}
        <button type="button" className={ROW} disabled={!hit.url} onClick={() => hit.url && navigate.openUrl(hit.url)}>
          <Icon name={ICON[hit.type ?? ""] ?? "AlignLeft"} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{hit.title || "Untitled"}</span>
        </button>
      </div>
      {open ? (
        <div className="pl-6">
          {!kids ? <p className="px-2 py-1 text-xs text-muted-foreground" role="status">Loading…</p>
            : !kids.ok ? <Alert>{kids.error.message}</Alert>
            : kids.results.length === 0 ? <p className="px-2 py-1 text-xs text-muted-foreground">No pages inside.</p>
            : <Items hits={kids.results} />}
        </div>
      ) : null}
    </li>
  );
}

function Items({ hits }: { hits: Hit[] }) {
  return <ul className="space-y-0.5">{hits.map((h) => <Row key={h.id} hit={h} />)}</ul>;
}

function Browse() {
  const call = useNotion();
  const navigate = useBbNavigate();
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<string>("recent");
  const [list, setList] = useState<List | null>(null);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const latest = useRef(0);
  const load = async (input: object, more?: Hit[]) => {
    const n = ++latest.current;
    setBusy(true);
    const r = await call<{ results: Hit[] }>("query" in input ? "search" : "list", input);
    if (n !== latest.current) return; // a newer tab or search replaced this one
    setList(r.ok && more ? { ...r, results: [...more, ...r.results] } : r);
    setBusy(false);
  };
  useEffect(() => {
    if (!searched) { setList(null); void load({ section }); }
  }, [section, searched]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return setSearched(false);
    setSearched(true);
    setList(null);
    void load({ query: q, limit: 25 });
  };
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row">
        <form role="search" onSubmit={submit} className="flex min-w-0 flex-1 gap-2">
          <input type="search" aria-label="Search Notion" placeholder="Search Notion" className={`${FIELD} h-8`} value={query} maxLength={500} onChange={(e) => { setQuery(e.target.value); if (!e.target.value) setSearched(false); }} />
          <button type="submit" className={PRIMARY} disabled={busy}>Search</button>
        </form>
        <button type="button" className={OUTLINE} onClick={() => navigate.toPluginPanel(PANEL, { subPath: "new" })}>
          <Icon name="Plus" className="size-3.5" aria-hidden="true" />
          New page
        </button>
      </div>
      {searched ? null : (
        <div role="tablist" aria-label="Notion sections" className="flex gap-1 border-b border-border">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={section === id} className={`-mb-px border-b-2 px-3 py-1.5 text-xs font-medium ${section === id ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`} onClick={() => setSection(id)}>{label}</button>
          ))}
        </div>
      )}
      <div aria-live="polite" aria-busy={busy}>
        {!list ? <p className="text-xs text-muted-foreground" role="status">Loading from Notion…</p>
          : !list.ok ? <Alert>{list.error.message}</Alert>
          : list.results.length === 0 ? <p className="text-xs text-muted-foreground">Nothing here.</p>
          : (
            <>
              <Items hits={list.results} />
              {list.cursor ? (
                <button type="button" className={`${OUTLINE} mt-2`} disabled={busy} onClick={() => void load({ section, cursor: list.cursor }, list.results)}>{busy ? "Loading…" : "Load more"}</button>
              ) : null}
              {list.more ? <p className="mt-2 text-xs text-muted-foreground">Showing the first {list.results.length}. Refine the search to narrow it down.</p> : null}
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
      Back
    </button>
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
    const r = await call<{ page: string; url?: string }>("create", { title: title.trim(), ...(content.trim() ? { content } : {}) });
    setBusy(false);
    if (!r.ok) return setError(r.error.message);
    navigate.toPluginPanel(PANEL, { subPath: "", replace: true });
    if (r.url) navigate.openUrl(r.url);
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
        ) : (
          <Browse />
        )}
      </div>
    </div>
  );
}

/** The user's explicit yes before an agent's `notion_trash_page` moves a page to Trash. */
function TrashConfirm({ interaction, submit, cancel }: PluginPendingInteractionProps) {
  const p = (interaction.payload ?? {}) as { title?: unknown; url?: unknown };
  const title = typeof p.title === "string" && p.title ? p.title : "Untitled page";
  const url = typeof p.url === "string" && /^https:\/\//.test(p.url) ? p.url : null;
  const [busy, setBusy] = useState(false);
  const answer = (confirm: boolean) => { setBusy(true); void submit({ confirm }); };
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3 text-sm">
      <p>An agent wants to move this Notion page to Trash (restorable from Trash in Notion):</p>
      <p className="font-medium">{url ? <a href={url} target="_blank" rel="noreferrer" className="underline">{title}</a> : title}</p>
      <div className="flex gap-2">
        <button type="button" className={PRIMARY} disabled={busy} onClick={() => answer(true)}>Move to Trash</button>
        <button type="button" className={OUTLINE} disabled={busy} onClick={() => answer(false)}>Keep page</button>
        <button type="button" className={GHOST} disabled={busy} onClick={() => { setBusy(true); void cancel(); }}>Cancel</button>
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.pendingInteraction({ id: "trash-confirm", component: TrashConfirm });
  app.slots.settingsSection({ id: "connection", component: () => <Connection /> });
  app.slots.navPanel({ id: "notion", title: "Notion", icon: "AlignLeft", path: PANEL, component: NotionPanel });
});
