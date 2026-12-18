---
name: notion
description: Search, read, create and edit pages of the user's connected Notion workspace with the notion_* tools or `bb notion`. Use when the user mentions Notion pages or notes.
---

# Notion

Works on the user's real Notion workspace through Notion's official MCP server. Nothing is synced or cached locally.

- Connect once in BB Settings → Notion (sign-in happens at BB's app address). `bb notion status` shows the state and the sign-in link. When a call answers `not_connected`, tell the user to connect; don't retry.
- Agent tools: `notion_search`, `notion_fetch`, `notion_create_page`, `notion_update_page`, `notion_trash_page`.
- `notion_create_page` with a database as `parent` adds a row to its single data source, titled by its title column.
- CLI (runs on the BB server; text arguments only, no file paths):
  - `bb notion search [query] [--limit N]` (max 25; no query lists pages shared with BB)
  - `bb notion fetch <page-id-or-link>` — a link with a block anchor reads only that block or section (also works in `notion_fetch`).
  - `bb notion create --title <title> [--content <markdown>] [--parent <page-id-or-link>]` — a page inside `--parent`, or a new private page
  - `bb notion update <page-id-or-link> --old <text> --new <text>`
  - add `--json` for `{ ok, ... }` / `{ ok: false, error: { code, message } }`

Rules:
- Create or change pages only when the user asked for it. Never delete content unless asked.
- `notion_trash_page` moves one page to Notion's Trash (restorable there) only after the user confirms that exact page in BB's form; `declined` means they said no — don't ask again unprompted. No CLI or RPC counterpart, so nothing deletes without that form. Databases are refused.
- Edit = replace one exact passage: fetch first and copy `oldText` verbatim; it must occur exactly once. `newText` may be empty.
- Content is Notion-flavored Markdown. Limits: query 500, title 500, text 100,000 characters.
- `unknown_outcome` (create only) means the answer was lost after the request was sent: search for the title before creating again, never retry blindly.
- `needs_review` means Notion accepted the change asynchronously or with warnings: ask the user to check the page in Notion; don't repeat the write.
