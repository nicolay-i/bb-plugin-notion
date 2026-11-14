// Run: bun run --no-install notion.test.mjs — MOCK Notion MCP only, no network, temp dir only.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { McpError } from '@earendil-works/pi-mcp';
import { McpOAuthAuthorizationRequiredError } from '@earendil-works/pi-mcp/oauth';
import { makeNotion, pageId, parse, contentOf } from './notion.mjs';
import { replacement, saveDraft } from './edit.mjs';
import { runCli } from './cli.mjs';
import plugin, { makeApi, rpcContract } from './server.mjs';
import { privateStore } from './protocol.mjs';

const ID = '416cb738-3587-81de-a88e-f926ac436ff4';
const ok = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });

// pageId: ids, UUIDs and Notion links only.
for (const v of ['416cb738358781dea88ef926ac436ff4', ID, 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4', 'https://www.notion.so/team/Cafe-416cb738358781dea88ef926ac436ff4?pvs=4#x', ` ${ID.toUpperCase()} `]) assert.equal(pageId(v), ID, v);
for (const v of ['https://evil.example/416cb738358781dea88ef926ac436ff4', '416cb738', '', null, 'x416cb738358781dea88ef926ac436ff4z']) assert.equal(pageId(v), null, String(v));

// Parsers are the trust boundary for RPC, tools and CLI.
assert.deepEqual(parse.search({ query: 'plans' }), { query: 'plans', limit: 10 });
assert.deepEqual(parse.search({}), { query: '', limit: 10 }, 'empty query lists pages');
assert.deepEqual(parse.search({ query: '  ' }), { query: '', limit: 10 });
for (const bad of [{ query: 1 }, { query: 'x'.repeat(501) }, { query: 'a', limit: 26 }, { query: 'a', limit: 1.5 }, null, []]) assert.throws(() => parse.search(bad));
assert.throws(() => parse.fetch({ page: 'nope' }), /page must be/);
assert.throws(() => parse.create({ title: '' }));
assert.deepEqual(parse.update({ page: ID, oldText: 'a' }), { page: ID, oldText: 'a', newText: '' });
assert.throws(() => parse.update({ page: ID, oldText: '', newText: 'b' }));

// In-place edits become one unique, whole-line replacement.
assert.equal(replacement('a\nb', 'a\nb'), null);
assert.deepEqual(replacement('a\nb\nc', 'a\nB\nc'), { oldText: 'b', newText: 'B' });
assert.deepEqual(replacement('one two\nx', 'one 2\nx'), { oldText: 'one two', newText: 'one 2' });
assert.deepEqual(replacement('a\nb', 'a\nb\nc'), { oldText: 'b', newText: 'b\nc' }, 'append anchors to the last line');
assert.deepEqual(replacement('\nx\n', 'y\nx\n'), { oldText: '\nx', newText: 'y\nx' }, 'leading blank line');
assert.deepEqual(replacement('x\ny\nx\nz', 'x\ny\nx!\nz'), { oldText: 'y\nx', newText: 'y\nx!' }, 'widened until unique');
assert.deepEqual(replacement('a\nb\nc', 'a\nc'), { oldText: 'b\nc', newText: 'c' }, 'line deleted');
assert.throws(() => replacement('', 'new'), /no text/);
for (const [before, after] of [['k\nk', 'k\nk\nk'], ['p\nq\nr', 'p\nQ\nr\ns'], ['ab\nab\nc', 'ab\nb\nc']]) {
  const r = replacement(before, after);
  const at = before.indexOf(r.oldText);
  assert.equal(at, before.lastIndexOf(r.oldText), 'unique');
  assert.equal(before.slice(0, at) + r.newText + before.slice(at + r.oldText.length), after, 'applies exactly');
}

// Regression: after Save the page shows the saved text with exactly one update and no read-back (Notion's fetch lags writes).
{
  const sent = [];
  const page = { ok: true, page: ID, content: 'BB synthetic\nline' };
  const r = await saveDraft(page, 'BB synthetic\nline · v2', async c => { sent.push(c); return { ok: true, page: ID }; });
  assert.deepEqual(r, { page: { ...page, content: 'BB synthetic\nline · v2' }, saved: true });
  assert.deepEqual(sent, [{ oldText: 'line', newText: 'line · v2' }]);
  assert.deepEqual(await saveDraft(page, page.content, () => assert.fail('no update')), { page, saved: false });
  assert.deepEqual(await saveDraft(page, 'x', async () => ({ ok: false, error: { code: 'refused', message: 'No' } })), { error: 'No' });
  assert.match((await saveDraft({ ...page, content: '' }, 'x', () => assert.fail('no update'))).error, /no text/);
}

// makeNotion with a MOCK MCP session.
let calls = [], reply = () => ok({}), connected = true, dropped = 0;
const access = { load: () => (connected ? { tokens: { access_token: 'fake' } } : {}), dropTokens: () => { dropped++; connected = false; } };
const connect = async () => ({ client: { callTool: async (name, args) => { calls.push([name, args]); return reply(name); } }, close: async () => {} });
const notion = makeNotion({ serverUrl: 'mock' }, access, connect);
const api = makeApi(notion, () => ({ state: 'connected', signInUrl: 'https://bb.example.ts.net/x/' }));

reply = () => ok({ results: [{ id: 'p1', title: 'Plan', url: 'https://app.notion.com/p/1', type: 'page', highlight: 'secret', extra: 1 }, { title: 'no id' }] });
assert.deepEqual(await api.search({ query: 'plan', limit: 5 }), { ok: true, results: [{ id: 'p1', title: 'Plan', url: 'https://app.notion.com/p/1', type: 'page', timestamp: undefined }], more: false });
assert.deepEqual(calls.at(-1), ['notion-search', { query: 'plan', query_type: 'internal', page_size: 5, max_highlight_length: 0 }]);

reply = () => ok({ text: 'x'.repeat(100_001), truncated: false, title: 'T' });
let r = await api.fetch({ page: ID });
assert.equal(r.text.length, 100_000); assert.equal(r.truncated, true); assert.equal(r.content, null);
reply = () => ok({ text: 'Here is…\n<page url="u">\n<properties>\n{}\n</properties>\n<content>\nline 1\nline 2\n</content>\n</page>', url: 'https://app.notion.com/p/1?pvs=204' });
r = await api.fetch({ page: ID });
assert.equal(r.content, 'line 1\nline 2'); assert.equal(r.url, 'https://app.notion.com/p/1');
assert.equal(contentOf('<content>\n</content>'), '');
assert.equal(contentOf('no wrapper'), null);
assert.deepEqual(calls.at(-1), ['notion-fetch', { id: ID }]);

reply = () => ok({ pages: [{ id: '416cb738358781dea88ef926ac436ff4', url: 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4' }] });
assert.deepEqual(await api.create({ title: 'T', content: undefined }), { ok: true, page: ID, url: 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4' });
assert.deepEqual(calls.at(-1), ['notion-create-pages', { creation_mode: 'draft', allow_async: false, pages: [{ properties: { title: 'T' } }] }]);
assert.deepEqual(await api.create(parse.create({ title: 'T', parent: 'https://www.notion.so/x-416cb738358781dea88ef926ac436ff4' })), { ok: true, page: ID, url: 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4' });
assert.deepEqual(calls.at(-1), ['notion-create-pages', { parent: { type: 'page_id', page_id: ID }, allow_async: false, pages: [{ properties: { title: 'T' } }] }], 'a parent page, never with draft mode');
assert.throws(() => parse.create({ title: 'T', parent: 'nope' }));
// A create whose answer is lost after sending is `unknown_outcome`, sent once, never retried.
for (const [why, answer] of [['network', () => { throw Error('ECONNRESET'); }], ['protocol', () => { throw new McpError(-32603, 'MCP response stream failed'); }], ['envelope', () => ({ content: [] })], ['no page', () => ok({ pages: [] })]]) {
  calls = []; reply = answer;
  assert.equal((await api.create({ title: 'T' })).error?.code, 'unknown_outcome', why);
  assert.equal(calls.length, 1, `${why}: one request`);
}
reply = () => ({ isError: true, content: [{ type: 'text', text: 'No access to parent' }] });
assert.deepEqual((await api.create({ title: 'T', parent: ID })).error, { code: 'refused', message: 'No access to parent' }, 'Notion’s own refusal is a clear answer');
assert.equal((await makeApi(makeNotion({}, access, async () => { throw Error('down'); }), () => ({})).create({ title: 'T' })).error.code, 'unavailable', 'not sent yet: safe to retry');

reply = () => ok({ page_id: ID });
assert.deepEqual(await api.update({ page: ID, oldText: 'a', newText: 'b' }), { ok: true, page: ID });
assert.deepEqual(calls.at(-1), ['notion-update-page', { page_id: ID, command: 'update_content', content_updates: [{ old_str: 'a', new_str: 'b' }], allow_async: false }]);

// Error mapping.
const code = async (fn, input = { page: ID }) => (await api[fn](input)).error?.code;
reply = () => ({ isError: true, content: [{ type: 'text', text: 'Could not find page' }] });
assert.deepEqual((await api.fetch({ page: ID })).error, { code: 'refused', message: 'Could not find page' });
reply = () => ok({ object: 'async_task' });
assert.equal(await code('update', { page: ID, oldText: 'a', newText: 'b' }), 'needs_review');
reply = () => ok({ page_id: ID, warnings: ['w'] });
assert.equal(await code('update', { page: ID, oldText: 'a', newText: 'b' }), 'needs_review');
reply = () => ({ content: [{ type: 'text', text: 'not json' }] });
assert.equal(await code('fetch'), 'unexpected');
reply = () => ({ content: [{ type: 'text', text: '{}' }, { type: 'text', text: '{}' }] });
assert.equal(await code('fetch'), 'unexpected');
reply = () => { throw new McpError(-32602, 'Invalid params'); };
assert.equal(await code('fetch'), 'refused');
reply = () => { throw Error('ECONNRESET with secret detail'); };
assert.deepEqual((await api.fetch({ page: ID })).error, { code: 'unavailable', message: 'Couldn’t reach Notion. Try again.' }, 'no raw exception text');
reply = () => { throw new McpOAuthAuthorizationRequiredError(); };
assert.equal(await code('fetch'), 'not_connected');
assert.equal(dropped, 1, 'rejected access is dropped, so status says disconnected');
calls = [];
assert.equal(await code('fetch'), 'not_connected');
assert.equal(calls.length, 0, 'no network call without access');
assert.equal((await makeApi(makeNotion(null, access, connect), () => ({})).fetch({ page: ID })).error.code, 'unavailable');
connected = true;

// CLI.
const cli = argv => runCli(argv, api);
assert.match((await cli([])).stdout, /bb notion search \[query\]/);
assert.equal((await cli(['constructor'])).exitCode, 2);
assert.equal((await cli(['fetch', 'nope'])).exitCode, 2);
assert.equal((await cli(['fetch', ID, 'extra'])).exitCode, 2);
assert.match((await cli(['search', '--bogus', 'x'])).stderr, /unknown option '--bogus'/);
reply = () => ok({ results: [{ id: 'p1', title: 'Plan', url: 'https://app.notion.com/p/1' }] });
assert.deepEqual(await cli(['search', 'road', 'map', '--limit', '3']), { exitCode: 0, stdout: 'Plan\n  https://app.notion.com/p/1\n' });
assert.deepEqual(calls.at(-1)[1].query, 'road map');
assert.equal((await cli(['search', 'x', '--limit', 'many'])).exitCode, 2);
assert.equal((await cli(['search'])).exitCode, 0);
assert.deepEqual(calls.at(-1), ['notion-search', { query: '', query_type: 'internal', page_size: 10, max_highlight_length: 0 }], 'no query lists pages');
reply = () => ok({ pages: [{ id: ID, url: 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4' }] });
assert.equal((await cli(['create', '--title', 'T', '--parent', ID])).exitCode, 0);
assert.deepEqual(calls.at(-1)[1].parent, { type: 'page_id', page_id: ID });
reply = () => ok({ page_id: ID });
assert.deepEqual(JSON.parse((await cli(['update', 'https://app.notion.com/p/416cb738358781dea88ef926ac436ff4', '--old', 'a', '--new', 'b', '--json'])).stdout), { ok: true, page: ID });
reply = () => ({ isError: true, content: [{ type: 'text', text: 'nope' }] });
assert.deepEqual(await cli(['fetch', ID]), { exitCode: 1, stderr: 'nope\n' });
assert.equal((await cli(['status'])).stdout, 'Notion: connected\n');

// Plugin registration with a fake BB: routes, RPC contract, agent tools, CLI — and the real private store.
const dir = mkdtempSync(tmpdir() + '/notion-plugin-test-');
try {
  const reg = { routes: [], tools: [] };
  plugin({
    pluginId: 'notion', server: { experimental_appUrl: 'https://bb.example.ts.net' }, storage: { database: () => ({ name: dir + '/data.db' }) },
    http: { route: (m, p) => reg.routes.push(m + ' ' + p) }, rpc: { register: (c, h) => { reg.contract = c; reg.rpc = h; } },
    agents: { registerTool: t => reg.tools.push(t) }, cli: { register: c => { reg.cli = c; } },
  });
  assert.deepEqual(reg.routes, ['GET /', 'POST /start', 'GET /callback']);
  assert.equal(reg.contract, rpcContract);
  assert.deepEqual(rpcContract.search.input['~standard'].validate({ query: 'q' }), { value: { query: 'q', limit: 10 } });
  assert.deepEqual(rpcContract.fetch.input['~standard'].validate({ page: 'x' }).issues, [{ message: 'page must be a Notion page id or link.' }]);
  assert.deepEqual(rpcContract.status.input['~standard'].validate(null), { value: null });
  assert.deepEqual(await reg.rpc.status(null), { ok: true, state: 'disconnected', signInUrl: 'https://bb.example.ts.net/api/v1/plugins/notion/http/' });
  assert.equal((await reg.rpc.search({ query: 'q', limit: 1 })).error.code, 'not_connected', 'real store has no access yet');
  assert.deepEqual(reg.tools.map(t => t.name), ['notion_search', 'notion_fetch', 'notion_create_page', 'notion_update_page']);
  assert.ok(reg.tools.every(t => t.parameters.type === 'object' && t.presentation.label.pending.length <= 80));
  const bad = await reg.tools[1].execute({ page: 'nope' }, {});
  assert.equal(bad.isError, true);
  const notConnected = await reg.tools[0].execute({ query: 'q' }, {});
  assert.deepEqual(JSON.parse(notConnected.content[0].text).error.code, 'not_connected');
  assert.equal(reg.cli.name, 'notion');
  assert.equal((await reg.cli.run(['status'], {})).stdout, 'Notion: disconnected\nConnect at https://bb.example.ts.net/api/v1/plugins/notion/http/\n');
  // Refresh lock: one refresh at a time, and a failed one doesn't block the next.
  const { store } = privateStore(dir + '/private');
  let active = 0, peak = 0;
  const job = async () => { active++; peak = Math.max(peak, active); await new Promise(res => setTimeout(res, 5)); active--; };
  await Promise.all([store.withRefreshLock(job), store.withRefreshLock(job), store.withRefreshLock(async () => { throw Error('x'); }).catch(() => {}), store.withRefreshLock(job)]);
  assert.equal(peak, 1);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('ok: notion (MOCK MCP) + edit + cli + rpc + tools');
