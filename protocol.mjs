// Derived from the verified Notion OAuth spike (task thread notion-oauth-debug plugin).
// Kept: PKCE + single-use state via pi-mcp, replay guard (consume before exchange), CSRF (exact Origin +
// JSON + header token), HttpOnly __Secure- browser binding, Connect-route denial, 0700/0600 storage.
// Changed: origin comes from BB's configured app URL, the browser binding belongs to one sign-in attempt
// (no permanent lock-out), retry after denied/failed/expired, read-only `tools/list` check before "connected".
import { mkdirSync, chmodSync, readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { startMcpSignIn, completeMcpSignIn } from '@earendil-works/pi-mcp/oauth';
import { McpAuthRequiredError } from '@earendil-works/pi-mcp';
import { McpOAuthAuthorizationRequiredError } from '@earendil-works/pi-mcp/oauth';
import { connectMcp } from './notion.mjs';
import { renderPage } from './pages.mjs';

const COOKIE = '__Secure-bb-notion';
const TTL = 12 * 60 * 60 * 1000;
const STALE = 2 * 60 * 1000; // a start/exchange that never finished (process died) counts as failed after this
const SERVER_URL = 'https://mcp.notion.com/mcp';
const digest = value => createHash('sha256').update(value).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const nonce = () => randomBytes(32).toString('base64url');

/** BB's configured app URL as an https origin, or null (Notion only redirects to https). */
export function appOrigin(appUrl) {
  try { const u = new URL(appUrl); return u.protocol === 'https:' ? u.origin : null; } catch { return null; }
}

/** Which page the browser sees. Pure: the decision table for every state. */
export function viewOf(data, now) {
  const p = data.pending;
  if (!p) return data.oauth?.tokens ? 'connected' : 'ready';
  if (p.phase === 'waiting') return p.expiresAt > now ? 'waiting' : 'expired';
  if (p.phase === 'denied') return 'denied';
  if (p.phase === 'check_failed') return 'check_failed';
  if (p.phase === 'exchanging' && now - p.at > STALE && data.oauth?.tokens) return 'check_failed';
  if (p.phase === 'starting' || p.phase === 'exchanging') return now - p.at > STALE ? 'failed' : 'waiting';
  return 'failed';
}

/** Read-only check that the saved access works: list the MCP server's tools, never call one. */
async function listTools(options) {
  const session = await connectMcp(options);
  try { if (!(await session.client.listTools()).length) throw Error('no tools'); } finally { await session.close(); }
}

const stores = new Map();
/** One private store per folder, shared by the sign-in pages and the Notion calls of this process. */
export function privateStore(directory, now = Date.now) {
  if (stores.has(directory)) return stores.get(directory);
  mkdirSync(directory, { recursive: true, mode: 0o700 }); chmodSync(directory, 0o700);
  const path = directory + '/private.json';
  const load = () => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
  const save = value => { writeFileSync(path + '.new', JSON.stringify(value), { mode: 0o600 }); chmodSync(path + '.new', 0o600); renameSync(path + '.new', path); };
  // Only fixed stage identifiers, for the operator log. Never request URLs, queries, page text or exception messages.
  const stage = name => appendFileSync(directory + '/stages.log', `${new Date(now()).toISOString()} ${name}\n`, { mode: 0o600 });
  let chain = Promise.resolve();
  const store = {
    load: () => load().oauth,
    save: oauth => { const data = load(); data.oauth = oauth; save(data); },
    // shortcut: an in-process queue, because only the BB server process uses this store; a second process would need a file lock.
    withRefreshLock: fn => { const run = chain.then(fn); chain = run.catch(() => {}); return run; },
  };
  const dropTokens = () => { const data = load(); if (data.oauth?.tokens) { delete data.oauth.tokens; save(data); stage('access_rejected'); } };
  const value = { load, save, stage, store, dropTokens };
  stores.set(directory, value);
  return value;
}

/** Coarse connection state for BB's own UI; no workspace or account details. */
export function stateOf(data, now) {
  const view = viewOf(data, now);
  return view === 'connected' ? 'connected' : view === 'waiting' ? 'waiting' : view === 'ready' ? 'disconnected' : 'attention';
}

/** MCP client options for Notion with this store, or null without an https app URL. */
export const mcpOptions = (store, origin, base) => origin && { serverUrl: SERVER_URL, store, settings: { clientRegistration: 'dcr' }, clientName: 'BB Notion', redirectUrl: origin + base + '/callback' };

export function makeHandlers(directory, { origin, base }, sdk = { startMcpSignIn, completeMcpSignIn, listTools }, now = Date.now) {
  const { load, save, stage, store } = privateStore(directory, now);
  const options = mcpOptions(store, origin, base);
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
  function page(view, status = 200, { csrf, extra = {} } = {}) {
    const scriptNonce = nonce(), styleNonce = nonce();
    const html = renderPage({ view, base, homeUrl: origin ? origin + '/' : null, csrf, scriptNonce, styleNonce });
    return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers, 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${scriptNonce}'; style-src 'nonce-${styleNonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`, ...extra } });
  }
  const json = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { ...headers, ...extra } });
  const back = () => new Response(null, { status: 303, headers: { ...headers, Location: origin + base + '/' } });
  const plain = (body, status) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers } });
  function gate(req) {
    // The flow runs only on BB's configured https app URL (the OAuth redirect target). Reaching it is
    // guarded by that network (here: tailnet ACL behind Tailscale Serve); BB Connect injects a gate kind
    // and is denied, as in the spike. Host/proto constrain routing; they are not the authentication boundary.
    return !req.headers.has('x-bb-gate-auth') && req.headers.get('host') === new URL(origin).host && req.headers.get('x-forwarded-proto') === 'https';
  }
  function binding(req) {
    const raw = req.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    return raw && /^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : undefined;
  }
  // The browser that started this attempt holds the cookie; the server keeps only its digest.
  const startedHere = (req, pending) => { const cookie = binding(req); return Boolean(cookie && pending?.binding && same(digest(cookie), pending.binding)); };
  // BB auth:local already rejects foreign origins; this keeps the spike's exact-origin + token check.
  function csrf(req, data) { return req.headers.get('origin') === origin && req.headers.get('content-type')?.split(';')[0] === 'application/json' && same(req.headers.get('x-notion-csrf'), data.csrf); }
  const fail = name => { const next = load(); next.pending = { phase: 'failed', expiresAt: 0 }; if (next.oauth) delete next.oauth.tokens; save(next); stage(name); };
  let checking;
  const check = () => checking ??= (async () => {
    try {
      await sdk.listTools(options);
      const next = load(); delete next.pending; save(next); stage('oauth_complete');
    } catch (e) {
      if (e instanceof McpAuthRequiredError || e instanceof McpOAuthAuthorizationRequiredError) return fail('oauth_access_rejected');
      const next = load(); next.pending = { phase: 'check_failed' }; save(next); stage('oauth_check_failed');
    }
  })().finally(() => { checking = undefined; });

  return async function handle(req) {
    const url = new URL(req.url);
    if (!origin || !gate(req)) {
      stage(!origin ? 'reject_no_app_url' : req.headers.has('x-bb-gate-auth') ? 'reject_connect_route' : 'reject_other_address');
      const view = origin ? 'network_only' : 'not_configured';
      return page(view, 403);
    }
    if (url.pathname === base + '/' && req.method === 'GET') {
      const data = load();
      if (!data.csrf) { data.csrf = nonce(); save(data); }
      return page(viewOf(data, now()), 200, { csrf: data.csrf });
    }
    if (url.pathname === base + '/start' && req.method === 'POST') {
      const data = load();
      if (!csrf(req, data)) return plain('Request rejected.', 403);
      const view = viewOf(data, now()), p = data.pending;
      if (view === 'check_failed') { await check(); return json({ checked: true }); }
      if (p?.phase === 'waiting' && view === 'waiting' && startedHere(req, p)) return json({ redirect: p.authorization.authorizationUrl });
      // A fresh, finished-without-access or still-waiting attempt may start over (a waiting one from another
      // browser replaces it). Never during an exchange or once connected. Each attempt: new state + PKCE + cookie.
      if (!(['ready', 'denied', 'failed', 'expired'].includes(view) || p?.phase === 'waiting')) return plain('Sign-in already in progress or connected.', 409);
      const raw = nonce();
      if (data.oauth) delete data.oauth.tokens; // never "connected" by a leftover token; the new sign-in decides
      data.pending = { phase: 'starting', at: now(), expiresAt: now() + TTL }; save(data); stage('oauth_starting');
      try {
        const authorization = await sdk.startMcpSignIn(options);
        if (authorization.kind !== 'redirect') throw Error('unexpected');
        const next = load();
        next.pending = { phase: 'waiting', authorization, binding: digest(raw), expiresAt: now() + TTL }; save(next); stage('awaiting_callback');
        return json({ redirect: authorization.authorizationUrl }, 200, { 'Set-Cookie': `${COOKIE}=${raw}; Path=${base}/; Max-Age=${TTL / 1000}; HttpOnly; Secure; SameSite=Lax` });
      } catch {
        fail('oauth_start_failed'); return plain('Sign-in could not start.', 502);
      }
    }
    if (url.pathname === base + '/callback' && req.method === 'GET') {
      const data = load(), pending = data.pending;
      if (!pending || pending.phase !== 'waiting' || pending.expiresAt <= now() || url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length > 1 || !same(url.searchParams.get('state'), pending.authorization.state)) return page('invalid_link', 400);
      if (!startedHere(req, pending)) { stage('callback_other_browser'); return page('other_browser', 403); }
      if (url.searchParams.has('error') || !url.searchParams.get('code')) { data.pending = { phase: 'denied', expiresAt: 0 }; save(data); stage('oauth_denied'); return back(); }
      // Persist consumption before exchange: a crash never replays an OAuth code.
      data.pending = { phase: 'exchanging', at: now(), authorization: pending.authorization, expiresAt: pending.expiresAt }; save(data); stage('oauth_exchanging');
      try {
        await sdk.completeMcpSignIn({ ...options, authorization: pending.authorization, response: { state: url.searchParams.get('state'), code: url.searchParams.get('code'), iss: url.searchParams.get('iss') ?? undefined } });
      } catch { fail('oauth_exchange_failed'); return back(); }
      const next = load(); next.pending = { phase: 'check_failed' }; save(next);
      await check();
      return back();
    }
    return plain('Not found.', 404);
  };
}
