/**
 * Turn an in-place edit of a page's text into one Notion `update_content` replacement: the changed lines,
 * widened by whole lines until the old text occurs exactly once in the page. Null when nothing changed.
 * Throws when no unique anchor exists (e.g. an empty page).
 */
export function replacement(before, after) {
  if (before === after) return null;
  let s = 0;
  while (s < before.length && s < after.length && before[s] === after[s]) s++;
  let e = 0;
  while (e < before.length - s && e < after.length - s && before[before.length - 1 - e] === after[after.length - 1 - e]) e++;
  let start = s > 0 ? before.lastIndexOf('\n', s - 1) + 1 : 0;
  let end = before.indexOf('\n', before.length - e);
  if (end < 0) end = before.length;
  const unique = old => old.trim() && before.indexOf(old) === before.lastIndexOf(old);
  while (!unique(before.slice(start, end))) {
    if (start > 0) start = start > 1 ? before.lastIndexOf('\n', start - 2) + 1 : 0;
    else if (end < before.length) { end = before.indexOf('\n', end + 1); if (end < 0) end = before.length; }
    else throw Error('This page has no text to anchor the change to. Edit it in Notion.');
  }
  // `before` and `after` share the text outside [start, end) — the prefix up to `start` and the tail after `end`.
  return { oldText: before.slice(start, end), newText: after.slice(start, after.length - (before.length - end)) };
}

/**
 * Save an edited page body with one update. The result shows the saved text: Notion's fetch can return the
 * old text for a few seconds after a write, so reading back right away would show stale content.
 * → { page, saved } or { error }.
 */
export async function saveDraft(page, draft, update) {
  let change;
  try { change = replacement(page.content ?? '', draft); } catch (e) { return { error: e.message }; }
  if (!change) return { page, saved: false };
  const r = await update(change);
  return r.ok ? { page: { ...page, content: draft }, saved: true } : { error: r.error.message };
}
