import { dirname, join } from 'node:path';
import { makeHandlers, privateStore, stateOf, appOrigin, mcpOptions } from './protocol.mjs';
import { makeNotion, parse, NotionError, MAX } from './notion.mjs';
import { runCli, CLI } from './cli.mjs';

// Standard Schema v1 without a schema library: the parser is the validator.
const schema = fn => ({ '~standard': { version: 1, vendor: 'bb-notion', validate: value => { try { return { value: fn(value) }; } catch (e) { return { issues: [{ message: e.message }] }; } } } });
const any = schema(v => v);
const METHODS = ['status', 'search', 'list', 'fetch', 'create', 'update'];
export const rpcContract = Object.fromEntries(METHODS.map(m => [m, { input: m === 'status' ? schema(v => { if (v !== null && v !== undefined) throw Error('No input.'); return null; }) : schema(parse[m]), output: any }]));

/** Every operation answers `{ ok: true, ... }` or `{ ok: false, error: { code, message } }`; never throws. */
export function makeApi(notion, status) {
  const wrap = fn => async (input, signal) => {
    try { return { ok: true, ...(await fn(input, signal)) }; }
    catch (e) { return { ok: false, error: e instanceof NotionError ? { code: e.code, message: e.message } : { code: 'failed', message: 'Something went wrong.' } }; }
  };
  return { status: wrap(async () => status()), search: wrap(notion.search), list: wrap(notion.list), fetch: wrap(notion.fetch), create: wrap(notion.create), update: wrap(notion.update), trash: wrap(notion.trash) };
}

const TOOLS = [
  { name: 'notion_search', method: 'search', label: ['Searching Notion', 'Searched Notion'], description: 'Search the connected Notion workspace (pages and databases the user shared with BB); an empty query lists them. Returns ids, titles and links.',
    parameters: { type: 'object', additionalProperties: false, properties: { query: { type: 'string', maxLength: MAX.query }, limit: { type: 'integer', minimum: 1, maximum: MAX.results, default: 10 } } } },
  { name: 'notion_fetch', method: 'fetch', label: ['Reading a Notion page', 'Read a Notion page'], description: 'Read a Notion page as Notion-flavored Markdown. `page` is a page id or a Notion link. A link with a block anchor reads only that block or section.',
    parameters: { type: 'object', additionalProperties: false, required: ['page'], properties: { page: { type: 'string' } } } },
  { name: 'notion_create_page', method: 'create', label: ['Creating a Notion page', 'Created a Notion page'], description: 'Create one Notion page: inside `parent` (a page id or link) when given, otherwise as a new private page. `content` is Notion-flavored Markdown. Never repeat a create that answered `unknown_outcome`; search for the title first.',
    parameters: { type: 'object', additionalProperties: false, required: ['title'], properties: { title: { type: 'string', maxLength: MAX.title }, content: { type: 'string', maxLength: MAX.text }, parent: { type: 'string' } } } },
  { name: 'notion_update_page', method: 'update', label: ['Editing a Notion page', 'Edited a Notion page'], description: 'Replace one exact passage of a Notion page’s content. `oldText` must occur exactly once in the page as returned by notion_fetch; `newText` replaces it (empty deletes it).',
    parameters: { type: 'object', additionalProperties: false, required: ['page', 'oldText', 'newText'], properties: { page: { type: 'string' }, oldText: { type: 'string', maxLength: MAX.text }, newText: { type: 'string', maxLength: MAX.text } } } },
  { name: 'notion_trash_page', method: 'trash', label: ['Moving a Notion page to Trash', 'Moved a Notion page to Trash'], description: 'Move one Notion page to Trash (restorable from Trash in Notion). Use only when the user asked to delete this page. BB first asks the user to confirm the exact page; nothing is deleted if they decline.',
    parameters: { type: 'object', additionalProperties: false, required: ['page'], properties: { page: { type: 'string' } } } },
];
export const CONFIRM_TRASH = 'trash-confirm';
const text = (value, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], isError });

/** Trash only after the user confirmed this page's title and link in the thread; agents never pass the confirmation themselves. */
export async function trashWithConfirmation(api, ui, { page }, { threadId, signal }) {
  const found = await api.fetch({ page }, signal);
  if (!found.ok) return text(found, true);
  if (/^\s*<database\b/.test(found.text)) return text({ ok: false, error: { code: 'invalid', message: 'This is a database; only pages can be moved to Trash here.' } }, true);
  const payload = { page, title: found.title ?? '', url: found.url ?? null };
  const answer = await ui.requestInput({ threadId, rendererId: CONFIRM_TRASH, title: 'Move Notion page to Trash', payload,
    presentation: { label: { pending: 'Waiting for confirmation to trash a Notion page', completed: 'Answered: trash a Notion page' } },
    describeSubmission: v => ({ title: v?.confirm === true ? 'Confirmed: move to Trash' : 'Declined', detail: payload.title }) }, { signal });
  if (answer.outcome !== 'submitted' || answer.value?.confirm !== true) return text({ ok: false, error: { code: 'declined', message: 'The user did not confirm; nothing was moved to Trash.' } }, true);
  const result = await api.trash({ page }, signal);
  return text(result, !result.ok);
}
const INSTRUCTIONS = 'Notion tools act on the user’s real Notion workspace. Read before you edit: call notion_fetch and copy `oldText` exactly. Create or change pages only when the user asked for it.';

export default function plugin(bb) {
  const base = `/api/v1/plugins/${bb.pluginId}/http`;
  const origin = appOrigin(bb.server.experimental_appUrl);
  // Private files live in the plugin's own BB storage folder (next to its data.db), not in the source tree.
  const directory = () => join(dirname(bb.storage.database().name), 'private');
  let handle, api;
  const getApi = () => {
    if (api) return api;
    const priv = privateStore(directory());
    const notion = makeNotion(mcpOptions(priv.store, origin, base), { load: () => stateOf(priv.load(), Date.now()) === 'connected' ? priv.store.load() : undefined, dropTokens: priv.dropTokens });
    // Sign-in always happens at BB's app address (the OAuth redirect target), whichever address BB was opened at.
    return api = makeApi(notion, () => ({ state: origin ? stateOf(priv.load(), Date.now()) : 'unavailable', signInUrl: origin ? origin + base + '/' : null }));
  };

  for (const [method, path] of [['GET', '/'], ['POST', '/start'], ['GET', '/callback']]) {
    bb.http.route(method, path, context => (handle ??= makeHandlers(directory(), { origin, base }))(context.req.raw), { auth: 'local' });
  }
  bb.rpc.register(rpcContract, Object.fromEntries(METHODS.map(m => [m, input => getApi()[m](input)])));
  for (const t of TOOLS) {
    bb.agents.registerTool({
      name: t.name, description: t.description, parameters: t.parameters,
      ...(t.name === 'notion_search' ? { instructions: INSTRUCTIONS } : {}),
      presentation: { label: { pending: t.label[0], completed: t.label[1] } },
      async execute(args, { signal, threadId }) {
        let input;
        try { input = parse[t.method](args); } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; }
        if (t.method === 'trash') return trashWithConfirmation(getApi(), bb.ui, input, { threadId, signal });
        const result = await getApi()[t.method](input, signal);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !result.ok };
      },
    });
  }
  bb.cli.register({ ...CLI, run: (argv, ctx) => runCli(argv, getApi(), ctx.signal) });
}
