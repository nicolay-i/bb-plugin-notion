// `bb notion …` — runs on the BB server; arguments are page text, never file paths.
import { parse } from './notion.mjs';

export const CLI = {
  name: 'notion',
  summary: 'Search, read, create and edit pages of the connected Notion workspace',
  commands: [
    { name: 'status', summary: 'Show whether Notion is connected', usage: 'bb notion status [--json]' },
    { name: 'search', summary: 'Search pages, or list them without a query (max 25 results)', usage: 'bb notion search [query] [--limit N] [--json]' },
    { name: 'fetch', summary: 'Print a page as Notion-flavored Markdown', usage: 'bb notion fetch <page-id-or-link> [--json]' },
    { name: 'create', summary: 'Create a page (inside --parent, else private)', usage: 'bb notion create --title <title> [--content <markdown>] [--parent <page-id-or-link>] [--json]' },
    { name: 'update', summary: 'Replace one exact passage of a page', usage: 'bb notion update <page-id-or-link> --old <text> --new <text> [--json]' },
  ],
};
const HELP = CLI.commands.map(c => `  ${c.usage}\n      ${c.summary}`).join('\n');
const POSITIONALS = { status: 0, search: Infinity, fetch: 1, create: 0, update: 1 };
const FLAGS = { status: [], search: ['limit'], fetch: [], create: ['title', 'content', 'parent'], update: ['old', 'new'] };

function args(command, argv) {
  const flags = {}, positionals = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a.startsWith('--')) {
      const name = a.slice(2);
      if (!FLAGS[command].includes(name)) throw Error(`unknown option '${a}'`);
      if (i + 1 >= argv.length) throw Error(`${a} needs a value`);
      flags[name] = argv[++i];
    } else positionals.push(a);
  }
  return { flags, positionals, json };
}

const input = {
  status: () => null,
  search: ({ flags, positionals }) => ({ query: positionals.join(' '), limit: flags.limit === undefined ? 10 : Number(flags.limit) }),
  fetch: ({ positionals }) => ({ page: positionals[0] }),
  create: ({ flags }) => ({ title: flags.title, content: flags.content, parent: flags.parent }),
  update: ({ flags, positionals }) => ({ page: positionals[0], oldText: flags.old, newText: flags.new }),
};
const human = {
  status: r => `Notion: ${r.state}${r.state !== 'connected' && r.signInUrl ? `\nConnect at ${r.signInUrl}` : ''}`,
  search: r => (r.results.length ? r.results.map(p => `${p.title || 'Untitled'}\n  ${p.url ?? p.id}`).join('\n') : 'No results.') + (r.more ? '\n(more results; refine the query)' : ''),
  fetch: r => r.text + (r.truncated ? '\n\n[truncated]' : ''),
  create: r => `Created ${r.url ?? r.page}`,
  update: r => `Updated ${r.page}`,
};

export async function runCli(argv, api, signal) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help') return { exitCode: 0, stdout: `bb notion — ${CLI.summary}\n\n${HELP}\n` };
  if (!Object.hasOwn(input, command)) return { exitCode: 2, stderr: `unknown command '${command}'\n\n${HELP}\n` };
  let parsed, value;
  try {
    parsed = args(command, rest);
    if (parsed.positionals.length > POSITIONALS[command]) throw Error('too many arguments');
    value = parse[command](input[command](parsed));
  } catch (e) {
    return { exitCode: 2, stderr: `${e.message}\nUsage: ${CLI.commands.find(c => c.name === command).usage}\n` };
  }
  const result = await api[command](value, signal);
  if (parsed.json) return { exitCode: result.ok ? 0 : 1, stdout: JSON.stringify(result) + '\n' };
  return result.ok ? { exitCode: 0, stdout: human[command](result) + '\n' } : { exitCode: 1, stderr: `${result.error.message}\n` };
}
