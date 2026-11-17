// Server-rendered connection page. It is a standalone top-level page (OAuth
// redirects land here), so it carries BB's own theme tokens inline instead of
// the app stylesheet. Values mirror apps/app/src/components/ui/theme.css.

const icon = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  pencil: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  browser: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  shield: '<path d="M12 3 5 6v6c0 4 3 7.5 7 9 4-1.5 7-5 7-9V6l-7-3Z"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};
const svg = (name, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icon[name]}</svg>`;

const PERMISSIONS = `
<section class="panel" aria-labelledby="perm-title">
  <h2 id="perm-title">Notion will ask you to allow</h2>
  <ul class="list">
    <li>${svg('search')}<div><strong>Read</strong><span>Search and open pages and databases in the workspace you choose.</span></div></li>
    <li>${svg('pencil')}<div><strong>Edit</strong><span>Create pages and change their content.</span></div></li>
  </ul>
  <p class="fine">Notion shows the exact permissions and the workspace picker on its own page. Nothing is shared until you approve there.</p>
</section>`;

const NOTES = `
<ul class="notes">
  <li>${svg('shield')}<span>Connecting doesn’t read or change your pages. BB only checks that Notion accepts the new access.</span></li>
  <li>${svg('lock')}<span>The access key stays on this BB server and is never shown in BB. You can revoke it any time in Notion’s connection settings.</span></li>
  <li>${svg('browser')}<span>Finish in this browser. The sign-in is tied to it for your security.</span></li>
</ul>`;

// Each view: tone (badge/icon), title, body, primary action and which blocks to show.
const VIEWS = {
  ready: { tone: 'neutral', mark: 'link', badge: 'Not connected', title: 'Connect your Notion workspace', body: 'Give this BB server access to a Notion workspace through Notion’s official connection.', action: { kind: 'start', label: 'Continue to Notion' }, perms: true, notes: true },
  waiting: { tone: 'pending', mark: 'clock', badge: 'Waiting for Notion', title: 'Finish signing in to Notion', body: 'A sign-in is in progress. If you closed the Notion tab, continue here — the attempt stays valid for 12 hours.', action: { kind: 'start', label: 'Continue in Notion' }, perms: true, notes: false },
  connected: { tone: 'success', mark: 'check', badge: 'Connected', title: 'Notion is connected', body: 'Notion approved access to the workspace you chose, and BB checked that it works. You can close this tab.', action: { kind: 'home', label: 'Back to BB' }, perms: false, notes: false, after: 'To disconnect, remove BB from the connections in your Notion settings.' },
  denied: { tone: 'danger', mark: 'alert', badge: 'Not connected', title: 'Sign-in was cancelled', body: 'Notion didn’t grant access, so nothing was connected. You can try again whenever you’re ready.', action: { kind: 'start', label: 'Try again' }, perms: true, notes: false },
  failed: { tone: 'danger', mark: 'alert', badge: 'Not connected', title: 'Couldn’t connect Notion', body: 'Something went wrong while finishing the sign-in, and no access was saved. Try again in a moment.', action: { kind: 'start', label: 'Try again' }, perms: true, notes: false },
  check_failed: { tone: 'danger', mark: 'alert', badge: 'Verification needed', title: 'Couldn’t verify the connection', body: 'Your sign-in was saved, but BB could not verify access. Try checking again.', action: { kind: 'start', label: 'Check again' }, perms: false, notes: false },
  expired: { tone: 'danger', mark: 'clock', badge: 'Not connected', title: 'Sign-in expired', body: 'That attempt is more than 12 hours old. Start a new one to connect Notion.', action: { kind: 'start', label: 'Start again' }, perms: true, notes: false },
  other_browser: { tone: 'danger', mark: 'browser', badge: 'Another browser', title: 'Finish in the browser where you started', body: 'This sign-in was started in a different browser, so nothing was connected. For your security, finish it there — or start a new one here.', action: { kind: 'page', label: 'Start here instead' }, perms: false, notes: false },
  invalid_link: { tone: 'danger', mark: 'alert', badge: 'Link not valid', title: 'This sign-in link no longer works', body: 'It was already used, has expired or belongs to an earlier attempt. Nothing was changed.', action: { kind: 'page', label: 'Go to Notion connection' }, perms: false, notes: false },
  network_only: { tone: 'danger', mark: 'shield', badge: 'Not available here', title: 'Open BB at its app address', body: 'Notion can only be connected from the app address set for this BB server, because Notion sends you back there. Open BB at that address and try again.', action: { kind: 'home', label: 'Open BB' }, perms: false, notes: false },
  not_configured: { tone: 'danger', mark: 'shield', badge: 'Not available', title: 'BB needs an https app address', body: 'Notion sends you back to BB after sign-in, so this server needs a public https app address (BB_APP_URL). Set it, then open this page there.', action: null, perms: false, notes: false },
};
export const VIEW_NAMES = Object.keys(VIEWS);

const CSS = `
:root{color-scheme:light;--canvas:oklch(1 0 0);--ink:oklch(.3211 0 0);--primary:oklch(.27 0 0);--primary-fg:oklch(1 0 0);--muted-fg:oklch(.44 0 0);--danger:oklch(.45 .19 25.86);--success:oklch(.52 .13 155);--pending:oklch(.55 .14 50);--mix:6%}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--canvas:oklch(.195 0 0);--ink:oklch(.81 0 0);--primary:oklch(.82 0 0);--primary-fg:oklch(.2178 0 0);--muted-fg:oklch(.78 0 0);--danger:oklch(.65 .16 22);--success:oklch(.74 .15 155);--pending:oklch(.75 .16 50);--mix:8%}}
:root{--border:color-mix(in oklch,var(--ink) 14%,var(--canvas));--raised:color-mix(in oklab,var(--ink) 2.5%,var(--canvas));--recessed:color-mix(in oklab,var(--ink) 5%,var(--canvas));--radius:.5rem}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:clamp(1rem,4vw,3rem) 1rem;background:var(--canvas);color:var(--ink);font:400 .9375rem/1.5 "Inter Variable",Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:30rem}
.card{border:1px solid var(--border);border-radius:calc(var(--radius) + 4px);background:var(--canvas);padding:clamp(1.25rem,5vw,2rem);box-shadow:0 1px 2px -1px hsl(0 0% 20%/.12),0 8px 24px -12px hsl(0 0% 20%/.18)}
.eyebrow{display:flex;align-items:center;justify-content:space-between;gap:.75rem;margin-bottom:1.5rem;font-size:.8125rem;color:var(--muted-fg)}
.brand{display:inline-flex;align-items:center;gap:.5rem;font-weight:500;color:var(--ink)}
.chip{display:inline-flex;align-items:center;justify-content:center;min-width:1.75rem;height:1.75rem;padding:0 .4rem;border:1px solid var(--border);border-radius:.375rem;background:var(--raised);font-weight:600;font-size:.75rem;letter-spacing:-.01em}
.dash{width:1rem;height:1px;background:var(--border)}
.badge{display:inline-flex;align-items:center;gap:.375rem;padding:.125rem .5rem;border:1px solid var(--border);border-radius:999px;font-size:.75rem;white-space:nowrap}
.badge::before{content:"";width:.4rem;height:.4rem;border-radius:50%;background:currentColor}
.mark{display:grid;place-items:center;width:2.75rem;height:2.75rem;border-radius:.625rem;border:1px solid var(--border);background:var(--recessed);margin-bottom:1rem}
.mark .i{width:1.375rem;height:1.375rem}
[data-tone=success] .mark,[data-tone=success] .badge{color:var(--success);border-color:color-mix(in oklab,var(--success) 35%,transparent)}
[data-tone=success] .mark{background:color-mix(in oklab,var(--success) var(--mix),transparent)}
[data-tone=danger] .mark,[data-tone=danger] .badge{color:var(--danger);border-color:color-mix(in oklab,var(--danger) 30%,transparent)}
[data-tone=danger] .mark{background:color-mix(in oklab,var(--danger) var(--mix),transparent)}
[data-tone=pending] .mark,[data-tone=pending] .badge{color:var(--pending);border-color:color-mix(in oklab,var(--pending) 35%,transparent)}
[data-tone=pending] .mark{background:color-mix(in oklab,var(--pending) var(--mix),transparent)}
h1{margin:0 0 .5rem;font-size:1.375rem;line-height:1.3;font-weight:600;letter-spacing:-.015em;text-wrap:balance}
.lead{margin:0 0 1.5rem;color:var(--muted-fg)}
.panel{border:1px solid var(--border);border-radius:var(--radius);background:var(--raised);padding:1rem;margin:0 0 1.25rem}
h2{margin:0 0 .75rem;font-size:.8125rem;font-weight:600}
.list,.notes{list-style:none;margin:0;padding:0;display:grid;gap:.75rem}
.list li,.notes li{display:grid;grid-template-columns:1.25rem 1fr;gap:.75rem;align-items:start}
.list strong{display:block;font-weight:600;font-size:.875rem}
.list span{display:block;color:var(--muted-fg);font-size:.8125rem}
.i{width:1.125rem;height:1.125rem;margin-top:.125rem}
.fine{margin:.875rem 0 0;padding-top:.875rem;border-top:1px solid var(--border);font-size:.75rem;color:var(--muted-fg)}
.notes{margin:0 0 1.5rem;font-size:.8125rem;color:var(--muted-fg)}
.notes .i{width:1rem;height:1rem;margin-top:.15rem}
.actions{display:flex;flex-direction:column;gap:.625rem}.actions:empty{display:none}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:2.5rem;padding:.5rem 1rem;border:0;border-radius:.375rem;background:var(--primary);color:var(--primary-fg);font:inherit;font-size:.875rem;font-weight:500;text-decoration:none;cursor:pointer;transition:background-color .15s,opacity .15s}
.btn:hover{background:color-mix(in oklab,var(--primary) 88%,var(--canvas))}
.btn:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.btn[disabled]{cursor:progress;opacity:.7}
.btn .i{width:1rem;height:1rem;margin:0}
.spin{display:none;width:1rem;height:1rem;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite}
.btn[aria-busy=true] .spin{display:inline-block}.btn[aria-busy=true] .i{display:none}
@keyframes spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none;border-right-color:currentColor;opacity:.6}.btn{transition:none}}
.hint{margin:0;text-align:center;font-size:.75rem;color:var(--muted-fg)}
.msg{margin:0;font-size:.8125rem;color:var(--danger)}
.msg:empty{display:none}
.after{margin:1.25rem 0 0;font-size:.75rem;color:var(--muted-fg)}
@media (max-width:420px){h1{font-size:1.25rem}}
`;

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/**
 * @param {{view: keyof VIEWS, base: string, homeUrl: string | null, csrf?: string, scriptNonce: string, styleNonce: string}} o
 */
export function renderPage({ view, base, homeUrl, csrf, scriptNonce, styleNonce }) {
  const v = VIEWS[view];
  if (!v) throw Error('unknown view');
  const a = v.action?.kind === 'home' && !homeUrl ? null : v.action;
  const action = !a ? '' : a.kind === 'start'
    ? `<button id="go" class="btn" type="button" aria-describedby="hint">${svg('external')}<span class="spin" aria-hidden="true"></span><span id="go-label">${esc(a.label)}</span></button>
       <p id="hint" class="hint">${view === 'check_failed' ? 'Checks the saved connection without signing in again.' : 'Opens notion.com. You’ll come back here after approving.'}</p>
       <p id="msg" class="msg" role="alert" aria-live="assertive"></p>`
    : `<a class="btn" href="${esc(a.kind === 'home' ? homeUrl : base + '/')}">${esc(a.label)}</a>`;
  const script = a?.kind === 'start' ? `<script nonce="${scriptNonce}">(()=>{const b=document.getElementById('go'),l=document.getElementById('go-label'),m=document.getElementById('msg'),label=l.textContent;b.addEventListener('click',async()=>{b.disabled=true;b.setAttribute('aria-busy','true');l.textContent=${JSON.stringify(view === 'check_failed' ? 'Checking…' : 'Opening Notion…')};m.textContent='';try{const r=await fetch(${JSON.stringify(base + '/start')},{method:'POST',headers:{'Content-Type':'application/json','x-notion-csrf':${JSON.stringify(csrf ?? '')}},body:'{}'});if(r.status===409){location.reload();return}if(!r.ok)throw Error();const x=await r.json();if(x.checked){location.reload();return}if(!x.redirect)throw Error();location.assign(x.redirect)}catch{b.disabled=false;b.removeAttribute('aria-busy');l.textContent=label;m.textContent='Couldn’t reach Notion right now. Check your connection and try again.';b.focus()}})})();</script>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${esc(v.title)} · Notion for BB</title>
<style nonce="${styleNonce}">${CSS}</style>
</head>
<body>
<main data-tone="${v.tone}" data-view="${view}">
  <div class="card">
    <div class="eyebrow">
      <span class="brand" aria-label="BB and Notion"><span class="chip" aria-hidden="true">bb</span><span class="dash" aria-hidden="true"></span><span class="chip" aria-hidden="true">Notion</span></span>
      <span class="badge" role="status">${esc(v.badge)}</span>
    </div>
    <div class="mark">${svg(v.mark)}</div>
    <h1>${esc(v.title)}</h1>
    <p class="lead">${esc(v.body)}</p>
    ${v.perms ? PERMISSIONS : ''}
    ${v.notes ? NOTES : ''}
    <div class="actions">${action}</div>
    ${v.after ? `<p class="after">${esc(v.after)}</p>` : ''}
  </div>
</main>
${script}
</body>
</html>`;
}
