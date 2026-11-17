// Run: bun run --no-install protocol.test.mjs  — fake SDK, no network, temp dir only.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { makeHandlers, viewOf, appOrigin, stateOf, privateStore } from './protocol.mjs';
import { McpOAuthAuthorizationRequiredError } from '@earendil-works/pi-mcp/oauth';

const ORIGIN = 'https://bb.example.ts.net', BASE = '/api/v1/plugins/notion/http';
const dir = mkdtempSync(tmpdir() + '/notion-ui-test-');
let t = 1_000_000, n = 0, failExchange = false, failCheck = false, checkCalls = 0, releaseCheck;
const sdk = {
  startMcpSignIn: async o => { assert.equal(o.redirectUrl, ORIGIN + BASE + '/callback'); n++; return { kind: 'redirect', state: 'state' + n, authorizationUrl: 'https://notion.example/authorize?s=' + n }; },
  completeMcpSignIn: async o => { if (failExchange) throw Error('x'); o.store.save({ tokens: { access_token: 'fake' } }); },
  listTools: async () => { checkCalls++; if (failCheck === 'hold') await new Promise(resolve => { releaseCheck = resolve; }); if (failCheck === 'invalid') throw new McpOAuthAuthorizationRequiredError(); if (failCheck && failCheck !== 'hold') throw Error('network'); },
};
const handle = makeHandlers(dir, { origin: ORIGIN, base: BASE }, sdk, () => t);
const host = new URL(ORIGIN).host;
const req = (path, { method = 'GET', csrf, jar = '', h = {} } = {}) => handle(new Request(ORIGIN + BASE + path, { method, headers: { host, 'x-forwarded-proto': 'https', cookie: jar, ...(method === 'POST' ? { origin: ORIGIN, 'content-type': 'application/json', 'x-notion-csrf': csrf } : {}), ...h }, body: method === 'POST' ? '{}' : undefined }));
const view = async r => (await r.text()).match(/data-view="(\w+)"/)?.[1];
const status = async () => stateOf(privateStore(dir).load(), t);
// Start an attempt from a browser; returns its cookie jar and the redirect.
const start = async (csrf, jar = '') => { const r = await req('/start', { method: 'POST', csrf, jar }); assert.equal(r.status, 200); const c = r.headers.get('set-cookie'); assert.match(c, /^__Secure-bb-notion=[\w-]{43}; Path=\/api\/v1\/plugins\/notion\/http\/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax$/); return { jar: c.split(';')[0], redirect: (await r.json()).redirect }; };

try {
  assert.equal(appOrigin('https://bb.example.ts.net/'), ORIGIN);
  assert.equal(appOrigin('http://bb.local'), null, 'no plain http redirect');
  assert.equal(appOrigin(null), null);
  const off = makeHandlers(dir + '/off', { origin: null, base: BASE }, sdk, () => t);
  assert.equal(await view(await off(new Request(ORIGIN + BASE + '/', { headers: { host } }))), 'not_configured');

  // Gate: Connect route and other addresses get the styled page, never the flow.
  assert.equal(await view(await req('/', { h: { 'x-bb-gate-auth': 'owner' } })), 'network_only');
  assert.equal((await req('/', { h: { host: 'evil' } })).status, 403);
  assert.equal((await req('/', { h: { 'x-forwarded-proto': 'http' } })).status, 403);

  let r = await req('/');
  assert.equal(r.headers.get('set-cookie'), null, 'viewing sets no binding');
  const html = await r.text();
  assert.match(html, /data-view="ready"/);
  assert.doesNotMatch(html, /search_|stage|oauth_|agent/i, 'no debug stages or claims on page');
  assert.match(r.headers.get('content-security-policy'), /script-src 'nonce-[^']+'; style-src 'nonce-/);
  const csrf = html.match(/'x-notion-csrf':"([^"]+)"/)[1];
  assert.equal((statSync(dir).mode & 0o777), 0o700);
  assert.equal((statSync(dir + '/private.json').mode & 0o777), 0o600);
  assert.equal(await status(), 'disconnected');
  assert.equal(await view(await req('/', { jar: 'x=1' })), 'ready', 'any browser can view; no permanent lock-out');

  for (const [h, why] of [[{ 'x-notion-csrf': 'wrong' }, 'csrf token'], [{ origin: 'https://evil.example' }, 'origin'], [{ 'content-type': 'text/plain' }, 'json only']]) {
    assert.equal((await req('/start', { method: 'POST', csrf, h })).status, 403, why);
  }

  const a = await start(csrf);
  assert.equal(a.redirect, 'https://notion.example/authorize?s=1');
  assert.equal(await view(await req('/')), 'waiting');
  assert.equal(await status(), 'waiting');
  r = await req('/start', { method: 'POST', csrf, jar: a.jar });
  assert.equal((await r.json()).redirect, 'https://notion.example/authorize?s=1', 'same browser resumes, not restarts');
  assert.equal(r.headers.get('set-cookie'), null);

  assert.equal(await view(await req('/callback?state=nope&code=c', { jar: a.jar })), 'invalid_link');
  assert.equal(await view(await req('/callback?state=state1&code=c&state=state1', { jar: a.jar })), 'invalid_link', 'duplicate state');
  assert.equal(await view(await req('/callback?state=state1&code=c')), 'other_browser', 'callback needs the starting browser');
  assert.equal(await view(await req('/callback?state=state1&code=c', { jar: '__Secure-bb-notion=' + 'A'.repeat(43) })), 'other_browser');

  r = await req('/callback?state=state1&error=access_denied', { jar: a.jar });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), ORIGIN + BASE + '/');
  assert.equal(await view(await req('/')), 'denied');
  assert.equal(await status(), 'attention');

  // Retry gets fresh state + cookie; the old state and cookie are dead.
  const b = await start(csrf, a.jar);
  assert.equal(b.redirect, 'https://notion.example/authorize?s=2');
  assert.notEqual(b.jar, a.jar);
  assert.equal(await view(await req('/callback?state=state1&code=c', { jar: a.jar })), 'invalid_link');
  // Another browser replacing a waiting attempt takes it over; the first browser can no longer finish it.
  const c = await start(csrf);
  assert.equal(c.redirect, 'https://notion.example/authorize?s=3');
  assert.equal(await view(await req('/callback?state=state3&code=c', { jar: b.jar })), 'other_browser');

  failExchange = true;
  await req('/callback?state=state3&code=c', { jar: c.jar });
  assert.equal(await view(await req('/')), 'failed');
  failExchange = false;

  // A temporary check failure preserves access and can be retried after a handler restart.
  const d = await start(csrf);
  failCheck = true;
  await req('/callback?state=state4&code=c', { jar: d.jar });
  assert.equal(await view(await req('/')), 'check_failed');
  assert.ok(privateStore(dir).load().oauth.tokens);
  assert.equal(await status(), 'attention');
  assert.equal(viewOf({ pending: { phase: 'exchanging', at: 0 }, oauth: { tokens: {} } }, 180_000), 'check_failed');
  // A fresh module has a fresh in-memory store, like a restarted process.
  const { makeHandlers: afterRestart } = await import('./protocol.mjs?restart-test');
  const restarted = afterRestart(dir, { origin: ORIGIN, base: BASE }, sdk, () => t);
  failCheck = 'hold';
  const requestRetry = () => restarted(new Request(ORIGIN + BASE + '/start', { method: 'POST', headers: { host, 'x-forwarded-proto': 'https', origin: ORIGIN, 'content-type': 'application/json', 'x-notion-csrf': csrf }, body: '{}' }));
  const countBefore = checkCalls;
  const one = requestRetry(), two = requestRetry();
  assert.equal(checkCalls, countBefore + 1, 'concurrent retries share one check');
  releaseCheck();
  [r] = await Promise.all([one, two]);
  failCheck = false;
  assert.equal((await r.json()).checked, true);
  assert.equal(await status(), 'connected');
  assert.equal(n, 4, 'verification does not start another OAuth attempt');
  // Reset synthetic state for an independent explicit authorization rejection.
  privateStore(dir).save({ csrf });
  const rejected = await start(csrf);
  failCheck = 'invalid';
  await req('/callback?state=state5&code=c', { jar: rejected.jar });
  assert.equal(await view(await req('/')), 'failed');
  assert.equal(privateStore(dir).load().oauth?.tokens, undefined);
  failCheck = false;

  const e = await start(csrf);
  t += 13 * 3600_000;
  assert.equal(await view(await req('/')), 'expired');
  assert.equal(await view(await req('/callback?state=state6&code=c', { jar: e.jar })), 'invalid_link');

  const f = await start(csrf);
  r = await req('/callback?state=state7&code=c', { jar: f.jar });
  assert.equal(r.status, 303);
  assert.equal(await view(await req('/')), 'connected');
  assert.equal(await status(), 'connected');
  assert.equal(await view(await req('/callback?state=state7&code=c', { jar: f.jar })), 'invalid_link', 'replay refused');
  assert.equal((await req('/start', { method: 'POST', csrf, jar: f.jar })).status, 409, 'no restart when connected');

  // Stale in-flight phases (process died) become retryable failures; an exchange in flight is not "connected".
  assert.equal(viewOf({ pending: { phase: 'exchanging', at: 0 }, oauth: { tokens: {} } }, 60_000), 'waiting');
  assert.equal(viewOf({ pending: { phase: 'starting', at: 0 } }, 3 * 60_000), 'failed');
  console.log('ok: protocol + view states');
} finally { rmSync(dir, { recursive: true, force: true }); }
