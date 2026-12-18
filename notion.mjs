// Notion pages through the official Notion MCP server; nothing is cached or synced locally.
import { McpClient, StreamableHttpTransport, McpError, McpAuthRequiredError } from '@earendil-works/pi-mcp';
import { createMcpAuthProvider, McpOAuthAuthorizationRequiredError } from '@earendil-works/pi-mcp/oauth';

export const MAX = { query: 500, title: 500, text: 100_000, results: 25, list: 50 };
const unexpected = () => new NotionError('unexpected', 'Notion returned an unexpected response.');
const NOT_CONNECTED = 'Notion isn’t connected. Connect it in Settings → Notion.';
const UNKNOWN_CREATE = 'Notion may or may not have created the page. Search for it before creating it again.';

export class NotionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** One MCP session with the stored access; the auth provider refreshes an expired token under the store lock. */
export async function connectMcp(options) {
  const auth = createMcpAuthProvider({ ...options, settings: () => options.settings, onChallenge: () => {} });
  const client = new McpClient({ name: 'bb-notion', version: '0.1.0', requestTimeoutMs: 60_000 });
  const close = async () => { await auth.settled(); await client.close(); };
  try { await client.connect(new StreamableHttpTransport({ url: options.serverUrl, authProvider: auth })); }
  catch (e) { await close(); throw e; }
  return { client, close };
}

/** A Notion page id from an id, a UUID or a Notion page link. */
export function pageId(value) {
  if (typeof value !== 'string') return null;
  let s = value.trim();
  try { const u = new URL(s); if (!/(^|\.)notion\.(so|site|com)$/.test(u.hostname)) return null; s = u.pathname.replace(/\/+$/, ''); } catch {}
  const hex = s.match(/([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})$/i)?.[1].replace(/-/g, '').toLowerCase();
  return hex ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : null;
}

export const SECTIONS = ['recent', 'private', 'favorite', 'shared'];
const object = v => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new NotionError('invalid', 'Expected an object.'); return v; };
function text(v, name, max, { required = true } = {}) {
  if (v === undefined && !required) return undefined;
  if (typeof v !== 'string' || (required && !v.trim())) throw new NotionError('invalid', `${name} is required.`);
  if (v.length > max) throw new NotionError('invalid', `${name} is longer than ${max} characters.`);
  return v;
}
function page(v) { const id = pageId(v); if (!id) throw new NotionError('invalid', 'page must be a Notion page id or link.'); return id; }

/** Input parsers shared by RPC, agent tools and the CLI (trust boundary). */
export const parse = {
  status: () => null,
  search: v => {
    const { query = '', limit = 10 } = object(v);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX.results) throw new NotionError('invalid', `limit must be 1–${MAX.results}.`);
    // An empty query lists the pages and databases shared with BB (Notion allows it for browsing).
    return { query: text(query, 'query', MAX.query, { required: false }).trim(), limit };
  },
  fetch: v => {
    const value = object(v).page, id = page(value);
    const hash = URL.canParse(value) ? new URL(value).hash.slice(1) : '';
    const block = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(hash) ? pageId(hash) : null;
    return block ? { page: id, block } : { page: id };
  },
  // One sidebar section page by page (`cursor` from the previous answer), or the pages, folders and databases inside `page`.
  list: v => {
    const o = object(v);
    if (o.page !== undefined) return { page: page(o.page) };
    if (!SECTIONS.includes(o.section)) throw new NotionError('invalid', `section must be one of ${SECTIONS.join(', ')}.`);
    return { section: o.section, cursor: text(o.cursor, 'cursor', 2000, { required: false }) };
  },
  create: v => { const o = object(v); return { title: text(o.title, 'title', MAX.title), content: text(o.content, 'content', MAX.text, { required: false }), parent: o.parent === undefined ? undefined : page(o.parent) }; },
  trash: v => ({ page: page(object(v).page) }),
  update: v => { const o = object(v); return { page: page(o.page), oldText: text(o.oldText, 'oldText', MAX.text), newText: text(o.newText ?? '', 'newText', MAX.text, { required: false }) }; },
};

const str = v => (typeof v === 'string' ? v : undefined);
// Page links without Notion's tracking query.
const link = v => { try { const u = new URL(v); u.search = ''; u.hash = ''; return u.href; } catch { return undefined; } };
/** The editable page body of a fetch result (`<content>` … `</content>` inside Notion's `<page>` wrapper), or null. */
export function contentOf(text) {
  const open = '<content>\n', close = '\n</content>';
  const a = text.indexOf(open), b = text.lastIndexOf(close);
  return a >= 0 && b >= a + open.length - 1 ? text.slice(a + open.length, Math.max(b, a + open.length)) : null;
}
// Notion MCP doesn't include block ids in the page body. Match the block's title to a Markdown line.
function sectionOf(content, title) {
  if (!content || !title?.trim()) return null;
  const lines = content.split('\n');
  const heading = line => line.match(/^[ \t]*(#{1,6})[ \t]+(.+)$/);
  const start = lines.findIndex(line => heading(line)?.[2].trim() === title.trim());
  if (start < 0) return lines.find(line => line.trim() === title.trim()) ?? null;
  const level = heading(lines[start])[1].length;
  const end = lines.findIndex((line, i) => i > start && (heading(line)?.[1].length ?? Infinity) <= level);
  return lines.slice(start, end < 0 ? lines.length : end).join('\n').trimEnd();
}
const item = (type, url, title) => ({ id: pageId(url) ?? url, title: title.trim(), url: link(url), type });
/** Pages, folders and databases inside a page's content, in page order (Notion writes them as `<page url="…">Title</page>`). */
export function childrenOf(text) {
  return [...(contentOf(text) ?? '').matchAll(/<(page|folder|database)\s+url="([^"]+)"[^>]*>([^<]*)<\/\1>/g)].map(m => item(m[1], m[2], m[3]));
}
/** Notion MCP's observed envelope: exactly one text part with a JSON object; async or warned writes need a person. */
function decode(result) {
  if (result.isError === true) {
    const message = result.content?.find(c => c.type === 'text')?.text?.slice(0, 500) || 'Notion refused the request.';
    throw new NotionError('refused', message);
  }
  if (result.content?.length !== 1 || result.content[0].type !== 'text') throw unexpected();
  let data;
  try { data = JSON.parse(result.content[0].text); } catch { throw unexpected(); }
  if (!data || typeof data !== 'object') throw unexpected();
  if (data.object === 'async_task' || data.warnings?.length) throw new NotionError('needs_review', 'Notion accepted the change with warnings or later; check the page in Notion.');
  return data;
}

/**
 * `options`: MCP client options (null without an https app URL). `access`: { load() → oauth state, dropTokens() }.
 * `connect` is replaceable for tests.
 */
export function makeNotion(options, access, connect = connectMcp) {
  // `once`: a write that must not be repeated blindly; failures after the request left (or an unreadable answer) are `unknown_outcome`.
  async function call(name, args, signal, { once = false } = {}) {
    if (!options) throw new NotionError('unavailable', 'BB has no https app address, so Notion can’t be used.');
    if (!access.load()?.tokens) throw new NotionError('not_connected', NOT_CONNECTED);
    let session, sent = false;
    try {
      // shortcut: one MCP session per call (an extra initialize round trip); keep a pooled session if calls get frequent.
      session = await connect(options);
      sent = true;
      return decode(await session.client.callTool(name, args, { signal }));
    } catch (e) {
      if (e instanceof NotionError) throw once && e.code === 'unexpected' ? new NotionError('unknown_outcome', UNKNOWN_CREATE) : e;
      // pi-mcp resends a request only after a 401, which Notion did not act on.
      if (e instanceof McpOAuthAuthorizationRequiredError || e instanceof McpAuthRequiredError) { access.dropTokens(); throw new NotionError('not_connected', NOT_CONNECTED); }
      if (once && sent) throw new NotionError('unknown_outcome', UNKNOWN_CREATE);
      if (signal?.aborted) throw new NotionError('cancelled', 'Cancelled.');
      if (e instanceof McpError) throw new NotionError('refused', String(e.message).slice(0, 500));
      throw new NotionError('unavailable', 'Couldn’t reach Notion. Try again.');
    } finally { await session?.close().catch(() => {}); }
  }

  // A database takes new pages through its data source, titled by its own title column (e.g. `Name`), not `page_id`.
  async function placeIn(parent, signal) {
    const d = await call('notion-fetch', { id: parent }, signal);
    if (typeof d.text !== 'string') throw unexpected();
    if (!d.text.startsWith('<database')) return { where: { parent: { type: 'page_id', page_id: parent } }, titleKey: 'title' };
    const sources = [...d.text.matchAll(/<data-source url="collection:\/\/([0-9a-f-]{36})">[\s\S]*?<data-source-state>\s*(\{.*\})\s*<\/data-source-state>/g)];
    if (sources.length !== 1) throw new NotionError('invalid', 'parent database must have exactly one data source.');
    let schema; try { schema = JSON.parse(sources[0][2]).schema; } catch { throw unexpected(); }
    const titleKey = Object.values(schema ?? {}).find(p => p?.type === 'title')?.name;
    if (typeof titleKey !== 'string') throw unexpected();
    return { where: { parent: { type: 'data_source_id', data_source_id: sources[0][1] } }, titleKey };
  }

  return {
    async search({ query, limit }, signal) {
      const d = await call('notion-search', { query, query_type: 'internal', page_size: limit, max_highlight_length: 0 }, signal);
      if (!Array.isArray(d.results)) throw unexpected();
      const results = d.results.filter(r => typeof r?.id === 'string').slice(0, limit)
        .map(r => ({ id: r.id, title: str(r.title) ?? '', url: link(r.url), type: str(r.type), timestamp: str(r.timestamp) }));
      // Notion sends no has_more here; a full page of results may have more behind it.
      return { results, more: d.has_more === true || Boolean(d.next_cursor) || d.results.length >= limit };
    },
    async fetch({ page, block }, signal) {
      const d = await call('notion-fetch', { id: page }, signal);
      if (typeof d.text !== 'string') throw unexpected();
      if (block) {
        const b = await call('notion-fetch', { id: block }, signal);
        const section = d.truncated === true ? null : sectionOf(contentOf(d.text), str(b.title));
        if (section === null) throw new NotionError('not_found', 'Couldn’t locate the block in the Notion page.');
        const truncated = section.length > MAX.text;
        return { page, block, title: str(d.title), url: link(d.url), text: section.slice(0, MAX.text), content: truncated ? null : section, truncated };
      }
      const truncated = d.truncated === true || d.text.length > MAX.text;
      return { page, title: str(d.title), url: link(d.url), text: d.text.slice(0, MAX.text), content: truncated ? null : contentOf(d.text), truncated };
    },
    async list({ section, cursor, page }, signal) {
      if (page) {
        const d = await call('notion-fetch', { id: page }, signal);
        if (typeof d.text !== 'string') throw unexpected();
        return { results: childrenOf(d.text), cursor: null };
      }
      const d = await call(`notion-list-${section}-pages`, { limit: MAX.list, ...(cursor ? { cursor } : {}) }, signal);
      if (!Array.isArray(d.results)) throw unexpected();
      return { results: d.results.filter(r => typeof r?.url === 'string').map(r => item(str(r.type) ?? 'page', r.url, str(r.title) ?? '')), cursor: str(d.nextCursor) || null };
    },
    async create({ title, content, parent }, signal) {
      // No parent: `draft`, a private workspace-level page of the signed-in user (Notion's documented mode; it can't take a parent).
      const { where, titleKey } = parent ? await placeIn(parent, signal) : { where: { creation_mode: 'draft' }, titleKey: 'title' };
      const d = await call('notion-create-pages', { ...where, allow_async: false, pages: [{ properties: { [titleKey]: title }, ...(content ? { content } : {}) }] }, signal, { once: true });
      const created = d.pages?.[0];
      if (d.pages?.length !== 1 || typeof created?.id !== 'string') throw new NotionError('unknown_outcome', UNKNOWN_CREATE);
      return { page: pageId(created.id) ?? created.id, url: link(created.url) };
    },
    // Only after the user confirmed this exact page in BB's form (server.mjs); Notion keeps it restorable in Trash.
    async trash({ page }, signal) {
      await call('notion-delete-pages', { page_ids: [page], user_confirmed: true }, signal, { once: true });
      return { page };
    },
    async update({ page, oldText, newText }, signal) {
      await call('notion-update-page', { page_id: page, command: 'update_content', content_updates: [{ old_str: oldText, new_str: newText }], allow_async: false }, signal);
      return { page };
    },
  };
}
