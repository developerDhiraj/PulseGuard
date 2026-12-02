/* PulseGuard SPA */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const app = $('#app');
let ME = null; let ES = null; let unread = 0; let liveHandlers = [];

// ---------- icons ----------
const I = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${({
  dash: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  mon: '<path d="M3 12h4l3-8 4 16 3-8h4"/>', inc: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  rep: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>', bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  page: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', team: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>', cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>', moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', menu: '<path d="M3 6h18M3 12h18M3 18h18"/>', play: '<path d="m6 4 14 8-14 8z"/>', pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>', edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>', trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  term: '<path d="m4 17 6-6-6-6M12 19h8"/>', out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>', ext: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
})[n] || ''}</svg>`;

// ---------- api ----------
async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
  if (r.status === 401 && !path.startsWith('/auth')) { ME = null; location.hash = '#/login'; throw new Error('Please sign in'); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function toast(title, body = '', level = 'info') {
  const el = document.createElement('div'); el.className = `toast ${level}`; el.innerHTML = `<b>${esc(title)}</b><span class="muted small">${esc(body)}</span>`;
  $('#toasts').appendChild(el); setTimeout(() => el.remove(), 5000);
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast('Error', e.message, 'error'); } };

// ---------- formatting ----------
const fmtPct = v => v == null ? '—' : (v >= 99.995 ? '100' : v.toFixed(v >= 99 ? 2 : 1)) + '%';
const fmtMs = v => v == null ? '—' : v >= 1000 ? (v / 1000).toFixed(2) + 's' : Math.round(v) + 'ms';
function ago(ts) { if (!ts) return 'never'; const s = Math.round((Date.now() - ts) / 1000); if (s < 5) return 'just now'; if (s < 60) return s + 's ago'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; }
function dur(ms) { const s = Math.round(ms / 1000); if (s < 60) return s + 's'; const m = Math.floor(s / 60); if (m < 60) return m + 'm ' + (s % 60) + 's'; const h = Math.floor(m / 60); if (h < 24) return h + 'h ' + (m % 60) + 'm'; return Math.floor(h / 24) + 'd ' + (h % 24) + 'h'; }
const dt = ts => new Date(ts).toLocaleString();
const ivLabel = s => s < 60 ? s + ' sec' : s < 3600 ? (s / 60) + ' min' : (s / 3600) + ' hr';
const statusPill = (m) => { const s = m.paused ? 'paused' : m.status; return `<span class="pill ${s}"${m.id ? ` data-status-for="${m.id}"` : ''}><span class="dot ${s}"></span>${s[0].toUpperCase() + s.slice(1)}</span>`; };
const TYPE_LABEL = { http: 'HTTP(S)', api: 'API', keyword: 'Keyword', ssl: 'SSL', dns: 'DNS', tcp: 'TCP Port' };
const can = r => ({ viewer: 0, member: 1, admin: 2, owner: 3 })[ME?.role] >= ({ viewer: 0, member: 1, admin: 2, owner: 3 })[r];

// ---------- charts ----------
function lineChart(points, { key = 'avg', h = 200, color = 'var(--accent)', fmt = fmtMs, area = true } = {}) {
  if (!points.length) return `<div class="empty small">No data yet — checks will appear here.</div>`;
  const W = 800, H = h, P = { l: 44, r: 10, t: 10, b: 22 };
  const vals = points.map(p => p[key] ?? 0); const max = Math.max(...vals, 1) * 1.15;
  const t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
  const x = t => P.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = v => H - P.b - (v / max) * (H - P.t - P.b);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p[key] ?? 0).toFixed(1)}`).join('');
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  let grid = ''; for (let i = 0; i <= 4; i++) { const v = (max / 4) * i; grid += `<line class="grid-l" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${P.l - 6}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`; }
  const span = t1 - t0; const lf = span > 2 * 86400e3 ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit' };
  for (let i = 0; i <= 4; i++) { const t = t0 + (span / 4) * i; grid += `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${new Date(t).toLocaleString([], lf)}</text>`; }
  const downs = points.filter(p => p.up != null && p.up < 100).map(p => `<rect x="${x(p.t) - 2}" y="${P.t}" width="4" height="${H - P.t - P.b}" fill="var(--down)" opacity="${p.up < 50 ? .35 : .15}"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" data-chart='${esc(JSON.stringify(points.map(p => [p.t, p[key], p.up])))}' data-fmt="${fmt === fmtMs ? 'ms' : 'pct'}">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${grid}${downs}${area ? `<path d="${d}L${x(t1)},${H - P.b}L${x(t0)},${H - P.b}Z" fill="url(#${id})"/>` : ''}<path d="${d}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <line class="hover-l" x1="0" x2="0" y1="${P.t}" y2="${H - P.b}" stroke="var(--muted)" stroke-dasharray="2 3" style="display:none"/></svg>`;
}
let tipEl;
document.addEventListener('mousemove', e => {
  const svg = e.target.closest?.('svg.chart'); tipEl = tipEl || Object.assign(document.body.appendChild(document.createElement('div')), { className: 'tip' });
  if (!svg) { tipEl.style.display = 'none'; return; }
  const pts = JSON.parse(svg.dataset.chart); const r = svg.getBoundingClientRect();
  const rel = (e.clientX - r.left) / r.width * 800; const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  const t = t0 + ((rel - 44) / (800 - 54)) * (t1 - t0);
  let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
  const ln = svg.querySelector('.hover-l'); const bx = 44 + ((best[0] - t0) / Math.max(1, t1 - t0)) * (800 - 54); ln.setAttribute('x1', bx); ln.setAttribute('x2', bx); ln.style.display = '';
  tipEl.innerHTML = `<b>${svg.dataset.fmt === 'ms' ? fmtMs(best[1]) : fmtPct(best[1])}</b>${best[2] != null ? ` · ${fmtPct(best[2])} up` : ''}<div class="muted">${new Date(best[0]).toLocaleString()}</div>`;
  tipEl.style.display = 'block'; tipEl.style.left = (e.clientX + 14) + 'px'; tipEl.style.top = (e.clientY - 10) + 'px';
});
document.addEventListener('mouseleave', () => tipEl && (tipEl.style.display = 'none'), true);
function sparkBars(recent) { const arr = [...Array(Math.max(0, 30 - recent.length)).fill(null), ...recent]; return `<div class="bars">${arr.map(c => c ? `<i class="${c.ok ? '' : 'f'}" style="height:${c.ok ? Math.max(25, Math.min(100, 30 + (c.response_ms || 0) / 15)) : 100}%" title="${c.ok ? fmtMs(c.response_ms) : 'Failed'}"></i>` : '<i class="e" style="height:25%"></i>').join('')}</div>`; }
function uptimeStrip(days, n = 90) {
  const map = Object.fromEntries((days || []).map(d => [Math.floor(d.d / 86400000), d.up]));
  const today = Math.floor(Date.now() / 86400000); let out = '';
  for (let i = n - 1; i >= 0; i--) { const v = map[today - i]; const c = v == null ? 'var(--border)' : v >= 99.9 ? 'var(--up)' : v >= 98 ? 'var(--warn)' : 'var(--down)'; out += `<i style="background:${c}" title="${new Date((today - i) * 86400000).toDateString()}: ${v == null ? 'No data' : fmtPct(v)}"></i>`; }
  return `<div class="uptime-strip">${out}</div>`;
}
function diffHtml(text) { return `<pre class="diff">${esc(text).split('\n').map(l => `<span class="${l.startsWith('+') ? 'a' : l.startsWith('-') ? 'r' : 'c'}">${l}</span>`).join('\n')}</pre>`; }

// ---------- modal ----------
function modal(title, body, { actions = '', wide = false } = {}) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-bg"><div class="modal" style="${wide ? 'max-width:860px' : ''}"><div class="modal-h"><h2 style="margin:0">${title}</h2><button class="icon-btn" data-close>${I('x')}</button></div><div class="modal-b">${body}</div>${actions ? `<div class="modal-f">${actions}</div>` : ''}</div></div>`;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('[data-close]').onclick = close;
  root.querySelector('.modal-bg').onmousedown = e => { if (e.target.classList.contains('modal-bg')) close(); };
  return { el: root.querySelector('.modal'), close };
}
function confirmBox(title, text, okLabel = 'Confirm') {
  return new Promise(res => {
    const m = modal(title, `<p>${esc(text)}</p>`, { actions: `<button class="btn" data-n>Cancel</button><button class="btn primary" data-y>${okLabel}</button>` });
    m.el.querySelector('[data-n]').onclick = () => { m.close(); res(false); };
    m.el.querySelector('[data-y]').onclick = () => { m.close(); res(true); };
  });
}

// ---------- shell ----------
const NAV = [['#/', 'dash', 'Dashboard'], ['#/monitors', 'mon', 'Monitors'], ['#/incidents', 'inc', 'Incidents'], ['#/reports', 'rep', 'Reports & SLA'], 'sep', ['#/alerts', 'bell', 'Alerts'], ['#/status-pages', 'page', 'Status Pages'], ['#/team', 'team', 'Team'], ['#/settings', 'cog', 'Settings']];
function shell(inner) {
  const route = location.hash.split('?')[0] || '#/';
  const u = ME.usage, p = ME.plan;
  app.innerHTML = `<div class="shell">
  <aside class="sidebar" id="sidebar">
    <div class="brand"><div class="logo"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg></div>PulseGuard</div>
    <nav class="nav">${NAV.map(n => n === 'sep' ? '<div class="sep"></div>' : `<a href="${n[0]}" class="${(n[0] === '#/' ? route === '#/' : route.startsWith(n[0])) ? 'active' : ''}">${I(n[1])}${n[2]}</a>`).join('')}</nav>
    <div class="side-foot"><div class="small muted">${u.monitors} monitor${u.monitors === 1 ? '' : 's'} · all features included</div></div>
  </aside>
  <div class="main">
    <header class="topbar">
      <button class="icon-btn menu-btn" id="menuBtn">${I('menu')}</button>
      <select id="teamSel" style="width:auto;max-width:220px">${ME.teams.map(t => `<option value="${t.id}" ${t.id === ME.team.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <div class="grow"></div>
      <span class="pill hide-sm" id="liveInd" title="Real-time connection"><span class="dot"></span>Live</span>
      <div style="position:relative"><button class="icon-btn" id="bellBtn">${I('bell')}<span class="badge-dot" id="bellCount" style="display:none"></span></button><div id="notifDrop"></div></div>
      <button class="icon-btn" id="themeBtn" title="Toggle theme">${I(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
      <button class="icon-btn" id="logoutBtn" title="Sign out (${esc(ME.user.email)})">${I('out')}</button>
    </header>
    <main class="content" id="content">${inner}</main>
  </div></div>`;
  $('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
  $('#themeBtn').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.setItem('pg-theme', t); } catch {} $('#themeBtn').innerHTML = I(t === 'dark' ? 'sun' : 'moon'); };
  $('#logoutBtn').onclick = guard(async () => { await api('/auth/logout', { body: {} }); ME = null; ES?.close(); location.hash = '#/login'; });
  $('#teamSel').onchange = guard(async e => { await api('/teams/switch', { body: { teamId: +e.target.value } }); await loadMe(); connectLive(); route_(); });
  $('#bellBtn').onclick = toggleNotifs;
  updateBell(); setLive(ES && ES.readyState === 1);
}
function setLive(on) { const el = $('#liveInd'); if (el) el.innerHTML = `<span class="dot ${on ? 'up' : ''}"></span>${on ? 'Live' : 'Connecting'}`; }
function updateBell() { const b = $('#bellCount'); if (b) { b.style.display = unread ? '' : 'none'; b.textContent = unread > 99 ? '99+' : unread; } }
async function toggleNotifs() {
  const d = $('#notifDrop'); if (d.innerHTML) { d.innerHTML = ''; return; }
  const n = await api('/notifications');
  d.innerHTML = `<div class="dropdown"><div class="row between" style="padding:12px 16px;border-bottom:1px solid var(--border)"><b>Notifications</b><button class="btn sm ghost" id="markRead">Mark all read</button></div>
    ${n.items.length ? n.items.map(x => `<div class="notif ${x.read ? '' : 'unread'}"><span class="dot ${x.level === 'critical' ? 'down' : x.level === 'success' ? 'up' : ''}" style="margin-top:5px;${x.level === 'warning' ? 'background:var(--warn)' : ''}"></span><div class="grow"><b>${esc(x.title)}</b><div class="small muted">${esc(x.body)}</div><div class="small muted">${ago(x.ts)}</div></div></div>`).join('') : '<div class="empty small">No notifications yet</div>'}</div>`;
  $('#markRead').onclick = guard(async () => { await api('/notifications/read', { body: {} }); unread = 0; updateBell(); d.innerHTML = ''; });
  setTimeout(() => document.addEventListener('click', function h(e) { if (!e.target.closest('#notifDrop') && !e.target.closest('#bellBtn')) { d.innerHTML = ''; document.removeEventListener('click', h); } }), 0);
}

// ---------- realtime ----------
function connectLive() {
  ES?.close(); ES = new EventSource('/api/stream');
  ES.onopen = () => setLive(true); ES.onerror = () => setLive(false);
  ES.addEventListener('notification', e => { const n = JSON.parse(e.data); unread++; updateBell(); toast(n.title, n.body, n.level); });
  ES.addEventListener('check', e => { const c = JSON.parse(e.data); liveHandlers.forEach(h => h(c)); });
}

// ---------- router ----------
const routes = [];
const route = (re, fn) => routes.push([re, fn]);
async function loadMe() { ME = await api('/me'); const n = await api('/notifications'); unread = n.unread; }
async function route_() {
  liveHandlers = []; $('#modal-root').innerHTML = '';
  const [path, qs] = (location.hash.slice(1) || '/').split('?'); const q = new URLSearchParams(qs || '');
  if (path === '/login' || path === '/register') return authPage(path.slice(1), q);
  if (!ME) { try { await loadMe(); connectLive(); } catch { return; } }
  for (const [re, fn] of routes) { const m = path.match(re); if (m) { try { await fn(m, q); } catch (e) { if (ME) shell(`<div class="empty">${esc(e.message)}</div>`); } return; } }
  shell('<div class="empty"><h2>Page not found</h2></div>');
}
window.addEventListener('hashchange', route_);
// Clicking a link to the page you're already on (e.g. "New monitor" while on the form) re-renders
// it from scratch instead of leaving stale form contents on screen.
document.addEventListener('click', e => { const a = e.target.closest?.('a[href^="#/"]'); if (a && a.getAttribute('href') === location.hash) { e.preventDefault(); route_(); } });

// ---------- auth pages ----------
function authPage(mode, q) {
  const reg = mode === 'register';
  app.innerHTML = `<div class="auth-wrap"><div class="auth-hero"><div class="brand" style="padding:0"><div class="logo"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.8"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg></div>PulseGuard</div>
    <h1>Know the moment your<br>services break — or change.</h1><p>Enterprise-grade uptime, API and SSL monitoring with intelligent response-change detection and instant alerts.</p>
    <ul><li>HTTP, API, keyword, SSL, DNS & TCP checks</li><li>JSON / text / header / status-code change detection</li><li>Paste a cURL — get a ready-to-run API monitor</li><li>Email, push, Slack, webhooks & in-app alerts</li><li>Public status pages and SLA reports</li></ul></div>
    <div class="auth-form"><form class="card" id="authForm"><h1 style="margin-bottom:6px">${reg ? 'Create your account' : 'Welcome back'}</h1><p class="muted" style="margin:0 0 22px">${reg ? 'Start monitoring in under a minute.' : 'Sign in to your workspace.'}</p>
      ${reg ? `<div class="field"><label class="f">Full name</label><input name="name" required autocomplete="name"></div>` : ''}
      <div class="field"><label class="f">Work email</label><input name="email" type="email" required autocomplete="email" value="${esc(q.get('email') || '')}"></div>
      <div class="field"><label class="f">Password</label><input name="password" type="password" required minlength="8" autocomplete="${reg ? 'new-password' : 'current-password'}"></div>
      ${reg && !q.get('invite') ? `<div class="field"><label class="f">Workspace name</label><input name="teamName" placeholder="Acme Inc."></div>` : ''}
      ${q.get('invite') ? '<p class="small muted">You are joining a team via invitation.</p>' : ''}
      <button class="btn primary" style="width:100%;justify-content:center;padding:11px">${reg ? 'Create account' : 'Sign in'}</button>
      <p class="small muted" style="text-align:center;margin-top:18px">${reg ? 'Already have an account? <a href="#/login">Sign in</a>' : 'New to PulseGuard? <a href="#/register">Create an account</a>'}</p></form></div></div>`;
  $('#authForm').onsubmit = guard(async e => {
    e.preventDefault(); const body = Object.fromEntries(new FormData(e.target)); if (q.get('invite')) body.invite = q.get('invite');
    await api('/auth/' + (reg ? 'register' : 'login'), { body }); ME = null; location.hash = '#/';
  });
}

// ---------- dashboard ----------
route(/^\/$/, async () => {
  const [o, mons] = await Promise.all([api('/overview'), api('/monitors')]);
  shell(`<div class="page-head"><div><h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${esc(ME.user.name.split(' ')[0])}</h1><div class="sub">${o.down ? `<span style="color:var(--down)">${o.down} monitor${o.down > 1 ? 's are' : ' is'} down.</span>` : o.total ? 'All systems operational.' : 'Add your first monitor to get started.'}</div></div><div class="grow"></div>${can('member') ? `<a class="btn primary" href="#/monitors/new">${I('plus')}New monitor</a>` : ''}</div>
  <div class="grid g4 mb">
    <div class="card stat"><div class="label">Monitors</div><div class="val">${o.total}</div><div class="hint"><span style="color:var(--up)">${o.up} up</span> · <span style="color:var(--down)">${o.down} down</span> · ${o.paused} paused</div></div>
    <div class="card stat"><div class="label">Uptime (24h)</div><div class="val" style="color:${o.uptime24h == null || o.uptime24h >= 99 ? 'var(--up)' : 'var(--down)'}">${fmtPct(o.uptime24h)}</div><div class="hint">${o.checks24h.toLocaleString()} checks</div></div>
    <div class="card stat"><div class="label">Avg response (24h)</div><div class="val">${fmtMs(o.avg24h)}</div><div class="hint">across all monitors</div></div>
    <div class="card stat"><div class="label">Open incidents</div><div class="val" style="color:${o.openIncidents.length ? 'var(--down)' : 'inherit'}">${o.openIncidents.length}</div><div class="hint">${o.sslExpiring} SSL cert${o.sslExpiring === 1 ? '' : 's'} expiring &lt;30d</div></div>
  </div>
  <div class="grid dash-split"><div class="card" style="min-width:0"><div class="row between wrap"><h2>Response time — last 24h</h2><span class="muted small">red bands = failed checks</span></div>${lineChart(o.series, { h: 220 })}</div>
    <div class="card"><h2>Recent incidents</h2>${o.recentIncidents.length ? o.recentIncidents.map(i => `<div class="row" style="padding:9px 0;border-bottom:1px solid var(--border)"><span class="pill ${i.kind}">${i.kind}</span><div class="grow" style="min-width:0"><div class="mon-name small">${esc(i.monitor_name)}</div><div class="mon-url">${esc(i.cause || '')}</div></div><span class="small muted nowrap">${ago(i.started_at)}</span></div>`).join('') : '<div class="empty small">No incidents 🎉</div>'}<a class="small" href="#/incidents" style="display:block;margin-top:12px">View all →</a></div></div>
  <div class="card flush mt">${monitorTable(mons.slice(0, 10))}</div>`);
  bindMonitorTable();
  liveHandlers.push(() => { if (window._dashT) return; window._dashT = setTimeout(() => { window._dashT = null; if (location.hash === '#/' || location.hash === '') route_(); }, 300); });
});

function monitorTable(mons) {
  if (!mons.length) return `<div class="empty">${I('mon')}<h3>No monitors yet</h3><p>Create a monitor or import one from a cURL command.</p>${can('member') ? `<a class="btn primary" href="#/monitors/new">${I('plus')}Create monitor</a>` : ''}</div>`;
  return `<table><thead><tr><th>Monitor</th><th class="hide-sm">Type</th><th class="hide-sm">Last 30 checks</th><th>Uptime 24h</th><th class="hide-sm">Response</th><th class="hide-sm">Interval</th></tr></thead><tbody>
  ${mons.map(m => `<tr class="click" data-id="${m.id}"><td><div class="row">${statusPill(m)}<div style="min-width:0"><div class="mon-name">${esc(m.name)}</div><div class="mon-url">${['http', 'api', 'keyword'].includes(m.type) ? `<span class="method ${m.method}">${m.method}</span> ` : ''}${esc(m.type === 'tcp' ? `${String(m.url).replace(/^\w+:\/\//, '').split(/[/:]/)[0]}:${m.port || 80}` : m.url)}</div></div></div></td>
  <td class="hide-sm"><span class="pill">${TYPE_LABEL[m.type]}</span>${m.compare_mode && m.compare_mode !== 'none' ? ' <span class="pill change" title="Change detection">Δ</span>' : ''}</td>
  <td class="hide-sm" style="width:200px">${sparkBars(m.recent)}</td><td><b>${fmtPct(m.uptime24h)}</b></td><td class="hide-sm">${fmtMs(m.last_response_ms)}</td><td class="hide-sm muted">${ivLabel(m.interval_sec)}</td></tr>`).join('')}</tbody></table>`;
}
function bindMonitorTable() { $$('tr.click[data-id]').forEach(r => r.onclick = () => { location.hash = '#/monitors/' + r.dataset.id; }); }

// ---------- monitors list ----------
route(/^\/monitors$/, async (m, q) => {
  const mons = await api('/monitors');
  const f = q.get('f') || 'all', s = q.get('s') || '';
  const filtered = mons.filter(x => (f === 'all' || (f === 'paused' ? x.paused : x.status === f && !x.paused)) && (!s || (x.name + x.url + (x.tags || '')).toLowerCase().includes(s.toLowerCase())));
  const cnt = k => mons.filter(x => k === 'paused' ? x.paused : x.status === k && !x.paused).length;
  shell(`<div class="page-head"><div><h1>Monitors</h1><div class="sub">${mons.length} monitor${mons.length === 1 ? '' : 's'}</div></div><div class="grow"></div>
    ${can('member') ? `<button class="btn" id="curlBtn">${I('term')}Import cURL</button><a class="btn primary" href="#/monitors/new">${I('plus')}New monitor</a>` : ''}</div>
    <div class="row wrap mb"><div class="seg">${[['all', 'All', mons.length], ['up', 'Up', cnt('up')], ['down', 'Down', cnt('down')], ['paused', 'Paused', cnt('paused')]].map(([k, l, c]) => `<button class="${f === k ? 'active' : ''}" data-f="${k}">${l} <span class="muted">${c}</span></button>`).join('')}</div>
    <div class="grow"></div><input id="search" placeholder="Search name, URL or tag…" style="max-width:280px" value="${esc(s)}"></div>
    <div class="card flush">${monitorTable(filtered)}</div>`);
  bindMonitorTable();
  $$('[data-f]').forEach(b => b.onclick = () => { location.hash = `#/monitors?f=${b.dataset.f}&s=${encodeURIComponent($('#search').value)}`; });
  $('#search').oninput = e => { clearTimeout(window._st); window._st = setTimeout(() => { history.replaceState(null, '', `#/monitors?f=${f}&s=${encodeURIComponent(e.target.value)}`); route_().then(() => { const i = $('#search'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  $('#curlBtn') && ($('#curlBtn').onclick = () => curlModal(parsed => { sessionStorage.setItem('pg-curl', JSON.stringify(parsed)); location.hash = '#/monitors/new?curl=1'; }));
  liveHandlers.push(c => { const row = c && document.querySelector(`[data-status-for="${c.monitor_id}"]`); if (row && c.status && !row.classList.contains('paused')) row.outerHTML = statusPill({ id: c.monitor_id, status: c.status }); if (window._mlT) return; window._mlT = setTimeout(() => { window._mlT = null; location.hash.startsWith('#/monitors') && !location.hash.includes('/monitors/') && document.activeElement?.id !== 'search' && route_(); }, 300); });
});

// ---------- cURL import ----------
function curlModal(onDone) {
  const md = modal('Import from cURL', `<p class="muted" style="margin-top:0">Paste a cURL command (e.g. "Copy as cURL" from browser DevTools or Postman). We'll extract the URL, method, headers, auth, cookies, query parameters and body.</p>
    <textarea id="curlIn" rows="9" placeholder="curl -X POST 'https://api.example.com/v1/orders?limit=10' \\\n  -H 'Authorization: Bearer eyJhbGci...' \\\n  -H 'Content-Type: application/json' \\\n  -d '{&quot;status&quot;:&quot;open&quot;}'"></textarea>
    <div id="curlPrev" class="mt"></div>`, { actions: `<button class="btn" data-close2>Cancel</button><button class="btn primary" id="curlOk" disabled>Use this request</button>`, wide: true });
  let parsed = null;
  const inp = md.el.querySelector('#curlIn');
  inp.oninput = () => {
    const prev = md.el.querySelector('#curlPrev');
    if (!inp.value.trim()) { prev.innerHTML = ''; md.el.querySelector('#curlOk').disabled = true; return; }
    try {
      parsed = window.parseCurl(inp.value);
      const fullUrl = parsed.url + (parsed.query.length ? '?' + parsed.query.map(q => `${q.key}=${q.value}`).join('&') : '');
      prev.innerHTML = `<div class="card" style="background:var(--panel-2)"><div class="row"><span class="method ${parsed.method}">${parsed.method}</span><code style="word-break:break-all">${esc(fullUrl)}</code></div>
        <div class="grid g2 mt small"><div><b>Query params</b> <span class="muted">${parsed.query.length}</span><br><b>Headers</b> <span class="muted">${parsed.headers.length}</span><br><b>Cookies</b> <span class="muted">${parsed.cookies.length}</span></div>
        <div><b>Auth</b> <span class="muted">${parsed.auth.type === 'none' ? 'None' : parsed.auth.type}</span><br><b>Body</b> <span class="muted">${parsed.body.type === 'none' ? 'None' : `${parsed.body.type} · ${parsed.body.content.length} chars`}</span></div></div></div>`;
      md.el.querySelector('#curlOk').disabled = false;
    } catch (e) { parsed = null; prev.innerHTML = `<div class="pill down">${esc(e.message)}</div>`; md.el.querySelector('#curlOk').disabled = true; }
  };
  md.el.querySelector('[data-close2]').onclick = md.close;
  md.el.querySelector('#curlOk').onclick = () => { md.close(); onDone(parsed); };
  setTimeout(() => inp.focus(), 50);
}

// ---------- monitor form ----------
route(/^\/monitors\/new$/, (m, q) => monitorForm(null, q));
route(/^\/monitors\/(\d+)\/edit$/, async m => monitorForm(await api('/monitors/' + m[1])));
async function monitorForm(mon, q) {
  const channels = await api('/channels');
  const isNew = !mon;
  const d = mon || { type: 'http', method: 'GET', interval_sec: Math.max(ME.plan.minInterval, 300), timeout_ms: 15000, expected_status: '200-399', compare_mode: 'none', json_compare: 'values', keyword_mode: 'contains', dns_record_type: 'A', ssl_warn_days: 14, confirm_after: 1, follow_redirects: 1, sla_target: 99.9, request: {}, alert_channel_ids: [] };
  const rq = { query: [], headers: [], cookies: [], auth: { type: 'none' }, body: { type: 'none', content: '' }, ...(d.request || {}) };
  // Only a one-shot import from the Monitors list may prefill the form; never reuse leftovers.
  if (isNew && q?.get('curl')) { try { const p = JSON.parse(sessionStorage.getItem('pg-curl')); if (p) applyParsed(p); } catch {} history.replaceState(null, '', '#/monitors/new'); }
  try { sessionStorage.removeItem('pg-curl'); } catch {}
  function applyParsed(p) {
    d.type = 'api'; d.url = p.url; d.method = p.method; d.follow_redirects = p.options.followRedirects ? 1 : d.follow_redirects;
    d.name = d.name || (() => { try { const u = new URL(p.url); return `${p.method} ${u.hostname}${u.pathname}`.slice(0, 60); } catch { return 'API monitor'; } })();
    Object.assign(rq, { query: p.query, headers: p.headers, cookies: p.cookies, auth: p.auth, body: p.body });
  }
  const intervals = [10, 30, 60, 120, 300, 600, 900, 1800, 3600].filter(s => s >= ME.plan.minInterval);
  const types = [['http', 'HTTP(S)', 'Website uptime & status'], ['api', 'API endpoint', 'Any method, headers, auth & body'], ['keyword', 'Keyword', 'Text must (not) appear'], ['ssl', 'SSL certificate', 'Expiry & trust'], ['dns', 'DNS', 'Record resolution & changes'], ['tcp', 'TCP port', 'Port reachability']];
  const kvRows = (name, list) => (list.length ? list : []).map((r, i) => `<div class="kv-row" data-kv="${name}"><input placeholder="Key" value="${esc(r.key)}" data-k><input placeholder="Value" value="${esc(r.value)}" data-v><button type="button" class="icon-btn" data-rm>${I('x')}</button></div>`).join('');
  const render = () => {
    const t = d.type; const http = ['http', 'api', 'keyword'].includes(t);
    shell(`<div class="page-head"><div><a href="${isNew ? '#/monitors' : '#/monitors/' + mon.id}" class="small">← Back</a><h1 style="margin-top:6px">${isNew ? 'Create monitor' : 'Edit ' + esc(mon.name)}</h1></div><div class="grow"></div>${http ? `<button class="btn" id="curlBtn">${I('term')}Import cURL</button>` : ''}</div>
    <form id="monForm"><div class="grid" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr);align-items:start">
    <div class="grid">
      <div class="card"><h2>Monitor type</h2><div class="type-grid">${types.map(([k, l, s]) => `<div class="type-opt ${t === k ? 'sel' : ''}" data-type="${k}"><b>${l}</b><span>${s}</span></div>`).join('')}</div></div>
      <div class="card"><h2>Target</h2>
        <div class="field"><label class="f">Friendly name</label><input name="name" required value="${esc(d.name || '')}" placeholder="Production API"></div>
        ${http ? `<div class="field"><label class="f">Request</label><div class="row"><select name="method" style="width:120px">${['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(x => `<option ${d.method === x ? 'selected' : ''}>${x}</option>`).join('')}</select><input name="url" required value="${esc(d.url || '')}" placeholder="https://api.example.com/health"></div></div>`
        : `<div class="field"><label class="f">${t === 'ssl' ? 'Domain or URL' : 'Hostname'}</label><input name="url" required value="${esc(d.url || '')}" placeholder="${t === 'ssl' ? 'https://example.com' : 'example.com'}"></div>`}
        ${t === 'tcp' ? `<div class="field"><label class="f">Port</label><input name="port" type="number" value="${esc(d.port || '')}" placeholder="5432"></div>` : ''}
        ${t === 'ssl' ? `<div class="field"><label class="f">Alert when expiring within (days)</label><input name="ssl_warn_days" type="number" value="${d.ssl_warn_days}"></div>` : ''}
        ${t === 'dns' ? `<div class="grid g2"><div class="field"><label class="f">Record type</label><select name="dns_record_type">${['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'].map(x => `<option ${d.dns_record_type === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div><div class="field"><label class="f">Expected values (optional)</label><input name="dns_expected" value="${esc(d.dns_expected || '')}" placeholder="93.184.216.34, ..."></div></div>` : ''}
        ${t === 'keyword' ? `<div class="grid g2"><div class="field"><label class="f">Keyword</label><input name="keyword" value="${esc(d.keyword || '')}" placeholder="Welcome"></div><div class="field"><label class="f">Alert when keyword is</label><select name="keyword_mode"><option value="contains" ${d.keyword_mode === 'contains' ? 'selected' : ''}>Missing from response</option><option value="absent" ${d.keyword_mode === 'absent' ? 'selected' : ''}>Present in response</option></select></div></div>` : ''}
      </div>
      ${http ? `<div class="card"><div class="tabs" id="reqTabs">${['Params', 'Headers', 'Auth', 'Body', 'Cookies'].map((x, i) => `<button type="button" data-tab="${x}" class="${i === 0 ? 'active' : ''}">${x} <span class="muted" data-cnt="${x}"></span></button>`).join('')}</div>
        <div data-pane="Params"><div id="kv-query">${kvRows('query', rq.query)}</div><button type="button" class="btn sm" data-add="query">${I('plus')}Add param</button></div>
        <div data-pane="Headers" hidden><div id="kv-headers">${kvRows('headers', rq.headers)}</div><button type="button" class="btn sm" data-add="headers">${I('plus')}Add header</button></div>
        <div data-pane="Auth" hidden><div class="field"><label class="f">Type</label><select id="authType">${[['none', 'No auth'], ['basic', 'Basic auth'], ['bearer', 'Bearer token'], ['apikey', 'API key']].map(([k, l]) => `<option value="${k}" ${rq.auth.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div id="authFields"></div><p class="help">🔒 Credentials are encrypted at rest with AES-256-GCM.</p></div>
        <div data-pane="Body" hidden><div class="field"><select id="bodyType" style="width:200px">${[['none', 'No body'], ['json', 'JSON'], ['text', 'Raw text'], ['form', 'Form URL-encoded']].map(([k, l]) => `<option value="${k}" ${rq.body.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div><textarea id="bodyContent" rows="8" placeholder='{"key":"value"}'>${esc(rq.body.content || '')}</textarea><div class="help" id="bodyHelp"></div></div>
        <div data-pane="Cookies" hidden><div id="kv-cookies">${kvRows('cookies', rq.cookies)}</div><button type="button" class="btn sm" data-add="cookies">${I('plus')}Add cookie</button></div>
        <div class="row mt"><button type="button" class="btn" id="testBtn">${I('play')}Send test request</button><span id="testOut" class="small"></span></div><div id="testDetail"></div></div>` : `<div class="card"><button type="button" class="btn" id="testBtn">${I('play')}Run test check</button> <span id="testOut" class="small"></span><div id="testDetail"></div></div>`}
      ${http || t === 'dns' ? `<div class="card"><h2>Response validation & change detection</h2>
        ${http ? `<div class="grid g2"><div class="field"><label class="f">Accepted status codes</label><input name="expected_status" value="${esc(d.expected_status)}" placeholder="200-399, 401"><div class="help">Ranges, lists or "2xx"</div></div><div class="field"><label class="f">Slow response threshold (ms)</label><input name="max_response_ms" type="number" value="${esc(d.max_response_ms || '')}" placeholder="e.g. 2000"></div></div>
        ${t !== 'keyword' ? `<div class="grid g2"><div class="field"><label class="f">Keyword validation (optional)</label><input name="keyword" value="${esc(d.keyword || '')}" placeholder='"status":"ok"'></div><div class="field"><label class="f">Alert when keyword is</label><select name="keyword_mode"><option value="contains" ${d.keyword_mode === 'contains' ? 'selected' : ''}>Missing</option><option value="absent" ${d.keyword_mode === 'absent' ? 'selected' : ''}>Present</option></select></div></div>` : ''}` : ''}
        <div class="field"><label class="f">Detect response changes</label><select name="compare_mode">${(http ? [['none', 'Off'], ['json', 'JSON body (structural diff)'], ['text', 'Text body'], ['headers', 'Response headers'], ['status', 'Status code']] : [['none', 'Off'], ['records', 'DNS records']]).map(([k, l]) => `<option value="${k}" ${(d.compare_mode === k || (k === 'records' && d.compare_mode !== 'none' && t === 'dns')) ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="help">The first successful response becomes the baseline. Any later difference raises a change incident and alerts.</div></div>
        <div id="cmpOpts"></div></div>` : ''}
    </div>
    <div class="grid">
      <div class="card"><h2>Schedule</h2>
        <div class="field"><label class="f">Check interval</label><select name="interval_sec">${intervals.map(s => `<option value="${s}" ${+d.interval_sec === s ? 'selected' : ''}>Every ${ivLabel(s)}</option>`).join('')}</select></div>
        <div class="field"><label class="f">Timeout (ms)</label><input name="timeout_ms" type="number" value="${d.timeout_ms}"></div>
        <div class="field"><label class="f">Mark down after</label><select name="confirm_after">${[1, 2, 3, 5].map(n => `<option value="${n}" ${+d.confirm_after === n ? 'selected' : ''}>${n} consecutive failure${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
        ${http ? `<label class="row small"><input type="checkbox" name="follow_redirects" ${d.follow_redirects ? 'checked' : ''}> Follow redirects</label>` : ''}</div>
      <div class="card"><h2>Alerts</h2><p class="help" style="margin-top:0">Leave all unchecked to notify every channel.</p>
        ${channels.length ? channels.map(c => `<label class="row small" style="margin-bottom:8px"><input type="checkbox" name="ch" value="${c.id}" ${d.alert_channel_ids.includes(c.id) ? 'checked' : ''}> ${esc(c.name)} <span class="muted">(${c.type})</span></label>`).join('') : '<p class="small muted">No channels — <a href="#/alerts">add one</a>.</p>'}</div>
      <div class="card"><h2>Reporting</h2><div class="field"><label class="f">SLA target (%)</label><input name="sla_target" type="number" step="0.01" value="${d.sla_target}"></div><div class="field"><label class="f">Tags</label><input name="tags" value="${esc(d.tags || '')}" placeholder="production, payments"></div></div>
      <button class="btn primary" style="justify-content:center;padding:12px">${isNew ? 'Create monitor' : 'Save changes'}</button>
    </div></div></form>`);
    bind();
  };
  function collectKV(name) { return $$(`[data-kv="${name}"]`).map(r => ({ key: r.querySelector('[data-k]').value.trim(), value: r.querySelector('[data-v]').value })).filter(r => r.key); }
  function snapshotForm() {
    const f = $('#monForm'); if (!f) return;
    const fd = new FormData(f);
    for (const [k, v] of fd.entries()) if (k !== 'ch') d[k] = v;
    d.follow_redirects = f.follow_redirects ? (f.follow_redirects.checked ? 1 : 0) : d.follow_redirects;
    d.alert_channel_ids = fd.getAll('ch').map(Number);
    if ($('#kv-query')) { rq.query = collectKV('query'); rq.headers = collectKV('headers'); rq.cookies = collectKV('cookies'); rq.body = { type: $('#bodyType').value, content: $('#bodyContent').value }; rq.auth = readAuth(); }
  }
  function readAuth() { const t = $('#authType').value; const g = n => $(`#authFields [name=a_${n}]`)?.value || ''; return t === 'basic' ? { type: t, username: g('username'), password: g('password') } : t === 'bearer' ? { type: t, token: g('token') } : t === 'apikey' ? { type: t, key: g('key'), value: g('value'), in: g('in') || 'header' } : { type: 'none' }; }
  function payload() {
    snapshotForm();
    const p = { ...d, request: ['http', 'api', 'keyword'].includes(d.type) ? rq : {} };
    if (d.type === 'dns' && d.compare_mode === 'records') p.compare_mode = 'records';
    ['interval_sec', 'timeout_ms', 'port', 'ssl_warn_days', 'max_response_ms', 'confirm_after', 'sla_target'].forEach(k => { if (p[k] !== '' && p[k] != null) p[k] = +p[k]; else p[k] = null; });
    p.follow_redirects = !!d.follow_redirects;
    return p;
  }
  function bind() {
    $$('[data-type]').forEach(el => el.onclick = () => { snapshotForm(); d.type = el.dataset.type; if (d.type === 'keyword' || d.type === 'http') d.method = d.method || 'GET'; render(); });
    $('#curlBtn') && ($('#curlBtn').onclick = () => { snapshotForm(); curlModal(p => { applyParsed(p); render(); toast('cURL imported', `${p.method} request populated — review and save.`, 'success'); }); });
    $$('#reqTabs [data-tab]').forEach(b => b.onclick = () => { $$('#reqTabs button').forEach(x => x.classList.toggle('active', x === b)); $$('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab); });
    $$('[data-add]').forEach(b => b.onclick = () => { const c = $('#kv-' + b.dataset.add); c.insertAdjacentHTML('beforeend', kvRows(b.dataset.add, [{ key: '', value: '' }])); bindKV(); counts(); c.lastElementChild.querySelector('input').focus(); });
    bindKV();
    if ($('#authType')) { const af = () => { const a = rq.auth; const t = $('#authType').value; $('#authFields').innerHTML = t === 'basic' ? `<div class="grid g2"><div class="field"><label class="f">Username</label><input name="a_username" value="${esc(a.username || '')}"></div><div class="field"><label class="f">Password</label><input name="a_password" type="password" value="${esc(a.password || '')}"></div></div>` : t === 'bearer' ? `<div class="field"><label class="f">Token</label><input name="a_token" class="mono" value="${esc(a.token || '')}"></div>` : t === 'apikey' ? `<div class="grid g3"><div class="field"><label class="f">Key name</label><input name="a_key" value="${esc(a.key || 'X-API-Key')}"></div><div class="field"><label class="f">Value</label><input name="a_value" type="password" value="${esc(a.value || '')}"></div><div class="field"><label class="f">Add to</label><select name="a_in"><option value="header">Header</option><option value="query" ${a.in === 'query' ? 'selected' : ''}>Query</option></select></div></div>` : ''; counts(); }; $('#authType').onchange = af; af(); }
    if ($('#bodyContent')) { const bc = () => { const t = $('#bodyType').value; $('#bodyContent').style.display = t === 'none' ? 'none' : ''; let h = ''; if (t === 'json' && $('#bodyContent').value.trim()) { try { JSON.parse($('#bodyContent').value); h = '<span style="color:var(--up)">✓ Valid JSON</span> · <a href="#" id="fmtJson">Format</a>'; } catch (e) { h = `<span style="color:var(--down)">✗ ${esc(e.message)}</span>`; } } $('#bodyHelp').innerHTML = h; $('#fmtJson') && ($('#fmtJson').onclick = ev => { ev.preventDefault(); $('#bodyContent').value = JSON.stringify(JSON.parse($('#bodyContent').value), null, 2); }); counts(); }; $('#bodyType').onchange = bc; $('#bodyContent').oninput = bc; bc(); }
    const cmp = $('[name=compare_mode]'); if (cmp) { const co = () => { const v = cmp.value; $('#cmpOpts').innerHTML = v === 'json' ? `<div class="grid g2"><div class="field"><label class="f">Compare</label><select name="json_compare"><option value="values" ${d.json_compare === 'values' ? 'selected' : ''}>Values & structure</option><option value="schema" ${d.json_compare === 'schema' ? 'selected' : ''}>Structure / schema only</option></select></div><div class="field"><label class="f">Ignore paths</label><input name="ignore_paths" value="${esc(d.ignore_paths || '')}" placeholder="timestamp, meta.requestId"><div class="help">Comma-separated dot paths</div></div></div>` : v === 'text' ? `<div class="field"><label class="f">Ignore patterns (regex, comma-separated)</label><input name="ignore_paths" value="${esc(d.ignore_paths || '')}" placeholder="\\d{2}:\\d{2}:\\d{2}, csrf=[a-z0-9]+"></div>` : v === 'headers' ? `<div class="field"><label class="f">Ignore headers</label><input name="ignore_paths" value="${esc(d.ignore_paths || '')}" placeholder="x-version, vary"><div class="help">Volatile headers (date, etag, set-cookie, request ids…) are ignored automatically.</div></div>` : ''; }; cmp.onchange = co; co(); }
    $('#testBtn').onclick = guard(async () => {
      const b = $('#testBtn'); b.disabled = true; $('#testOut').innerHTML = '<span class="spin"></span>'; $('#testDetail').innerHTML = '';
      try {
        const r = await api('/monitors/test', { body: payload() });
        $('#testOut').innerHTML = `<span class="pill ${r.ok ? 'up' : 'down'}">${r.ok ? 'Success' : 'Failed'}</span> ${r.status_code ? `HTTP ${r.status_code} · ` : ''}${fmtMs(r.ms)} ${r.error ? `<span style="color:var(--down)">${esc(r.error)}</span>` : ''}${r.warn ? `<span style="color:var(--warn)">${esc(r.warn)}</span>` : ''}`;
        const ex = r.extras || {};
        if (ex.sample) { let body = ex.sample.body; try { body = JSON.stringify(JSON.parse(body), null, 2); } catch {} $('#testDetail').innerHTML = `<details class="mt" open><summary class="small muted" style="cursor:pointer">Response</summary><pre class="diff">${esc(Object.entries(ex.sample.headers).map(([k, v]) => `${k}: ${v}`).join('\n'))}\n\n${esc(body)}</pre></details>`; }
        if (ex.ssl) $('#testDetail').innerHTML += `<p class="small">🔒 ${esc(ex.ssl.subject)} — issued by ${esc(ex.ssl.issuer)}, expires ${new Date(ex.ssl.expiresAt).toDateString()} (${ex.ssl.daysLeft} days)</p>`;
        if (ex.dns) $('#testDetail').innerHTML += `<p class="small">Records: <code>${esc(ex.dns.join(', '))}</code></p>`;
      } finally { b.disabled = false; }
    });
    $('#monForm').onsubmit = guard(async e => {
      e.preventDefault(); const p = payload();
      if (isNew) { const r = await api('/monitors', { body: p }); toast('Monitor created', 'First check is running now.', 'success'); ME.usage.monitors++; location.hash = '#/monitors/' + r.id; }
      else { const r = await api('/monitors/' + mon.id, { method: 'PUT', body: p }); toast('Saved', r.baselineReset ? 'Comparison baseline was reset.' : '', 'success'); location.hash = '#/monitors/' + mon.id; }
    });
    counts();
  }
  function bindKV() { $$('[data-rm]').forEach(b => b.onclick = () => { b.parentElement.remove(); counts(); }); $$('[data-kv] input').forEach(i => i.oninput = counts); }
  function counts() {
    if (!$('#reqTabs')) return;
    const c = { Params: collectKV('query').length, Headers: collectKV('headers').length, Cookies: collectKV('cookies').length, Auth: $('#authType').value !== 'none' ? '●' : '', Body: $('#bodyType').value !== 'none' ? '●' : '' };
    for (const [k, v] of Object.entries(c)) $(`[data-cnt="${k}"]`).textContent = v || '';
  }
  render();
}

// ---------- monitor detail ----------
route(/^\/monitors\/(\d+)$/, async (m, q) => {
  const id = m[1]; const range = q.get('r') || '24h';
  const [mon, st] = await Promise.all([api('/monitors/' + id), api(`/monitors/${id}/stats?range=${range}`)]);
  const http = ['http', 'api', 'keyword'].includes(mon.type);
  shell(`<div class="page-head"><div style="min-width:0"><a href="#/monitors" class="small">← Monitors</a><div class="row" style="margin-top:6px"><h1>${esc(mon.name)}</h1>${statusPill(mon)}</div>
    <div class="sub">${http ? `<span class="method ${mon.method}">${mon.method}</span> ` : `<span class="pill">${TYPE_LABEL[mon.type]}</span> `}<a href="${/^https?:/.test(mon.url) ? esc(mon.url) : '#'}" target="_blank" rel="noopener">${esc(mon.url)}</a>${mon.port ? ':' + mon.port : ''} · every ${ivLabel(mon.interval_sec)} · checked ${ago(mon.last_checked)}</div></div>
    <div class="grow"></div>${can('member') ? `<button class="btn" id="checkNow">${I('refresh')}Check now</button><button class="btn" id="pauseBtn">${I(mon.paused ? 'play' : 'pause')}${mon.paused ? 'Resume' : 'Pause'}</button><a class="btn" href="#/monitors/${id}/edit">${I('edit')}Edit</a>` : ''}${can('admin') ? `<button class="btn danger" id="delBtn">${I('trash')}</button>` : ''}</div>
  ${mon.last_error ? `<div class="card mb" style="border-color:${mon.status === 'down' ? 'var(--down)' : 'var(--warn)'}"><b style="color:${mon.status === 'down' ? 'var(--down)' : 'var(--warn)'}">${mon.status === 'down' ? 'Current error' : 'Warning'}:</b> ${esc(mon.last_error)}</div>` : ''}
  <div class="grid g4 mb">
    <div class="card stat"><div class="label">Uptime (${range})</div><div class="val" style="color:${st.uptime == null || st.uptime >= mon.sla_target ? 'var(--up)' : 'var(--down)'}">${fmtPct(st.uptime)}</div><div class="hint">SLA target ${mon.sla_target}% · ${st.checks} checks</div></div>
    <div class="card stat"><div class="label">Avg response</div><div class="val">${fmtMs(st.avg)}</div><div class="hint">p50 ${fmtMs(st.p50)} · p95 ${fmtMs(st.p95)} · p99 ${fmtMs(st.p99)}</div></div>
    <div class="card stat"><div class="label">Last response</div><div class="val" id="lastMs">${fmtMs(mon.last_response_ms)}</div><div class="hint">${mon.confirm_after > 1 ? `down after ${mon.confirm_after} failures` : 'down on first failure'}</div></div>
    <div class="card stat"><div class="label">SSL certificate</div><div class="val" style="color:${mon.ssl_days_left == null ? 'inherit' : mon.ssl_days_left < 14 ? 'var(--down)' : mon.ssl_days_left < 30 ? 'var(--warn)' : 'var(--up)'}">${mon.ssl_days_left == null ? '—' : mon.ssl_days_left + ' days'}</div><div class="hint">${mon.ssl_expires_at ? 'expires ' + new Date(mon.ssl_expires_at).toLocaleDateString() + (mon.ssl_issuer ? ' · ' + esc(mon.ssl_issuer) : '') : 'n/a'}</div></div>
  </div>
  <div class="card mb"><div class="row between wrap"><h2 style="margin:0">Response time</h2><div class="seg">${['1h', '24h', '7d', '30d', '90d'].map(r => `<button class="${r === range ? 'active' : ''}" data-r="${r}">${r}</button>`).join('')}</div></div><div class="mt">${lineChart(st.series, { h: 240 })}</div></div>
  <div class="card mb"><div class="row between"><h2>90-day uptime</h2><span class="small muted">${fmtPct(st.days.length ? st.days.reduce((a, b) => a + b.up * b.n, 0) / st.days.reduce((a, b) => a + b.n, 0) : null)}</span></div>${uptimeStrip(st.days)}<div class="row between small muted" style="margin-top:6px"><span>90 days ago</span><span>Today</span></div></div>
  ${mon.compare_mode && mon.compare_mode !== 'none' ? `<div class="card mb"><div class="row between"><h2 style="margin:0">Change detection · ${esc(mon.compare_mode)}</h2>${can('member') ? `<button class="btn sm" id="resetBase">Reset baseline</button>` : ''}</div><p class="small muted">${mon.has_baseline ? 'Baseline captured — differences from it trigger a change incident, then the baseline rolls forward.' : 'Waiting for first successful response to capture the baseline.'}${mon.ignore_paths ? ' Ignoring: <code>' + esc(mon.ignore_paths) + '</code>' : ''}</p>
    ${mon.baseline ? `<details><summary class="small" style="cursor:pointer">View baseline snapshot</summary><pre class="diff">${esc(JSON.stringify(mon.baseline.json ?? mon.baseline.records ?? (mon.compare_mode === 'headers' ? mon.baseline.headers : mon.compare_mode === 'status' ? { status: mon.baseline.status } : (mon.baseline.text || '').slice(0, 3000)), null, 2))}</pre></details>` : ''}</div>` : ''}
  <div class="grid g2"><div class="card flush"><div style="padding:16px 20px 0"><h2>Recent checks</h2></div><div style="max-height:420px;overflow:auto"><table><thead><tr><th>Time</th><th>Result</th><th>Code</th><th>Response</th></tr></thead><tbody id="checksBody">
    ${st.recent.map(c => checkRow(c)).join('') || '<tr><td colspan="4" class="muted">No checks yet</td></tr>'}</tbody></table></div></div>
    <div class="card flush"><div style="padding:16px 20px 0"><h2>Incidents</h2></div><div style="max-height:420px;overflow:auto">${st.incidents.length ? `<table><tbody>${st.incidents.map(i => `<tr><td><span class="pill ${i.kind}">${i.kind}</span></td><td><div class="small">${esc(i.cause || '')}</div><div class="small muted">${dt(i.started_at)} · ${i.resolved_at ? (i.kind === 'change' ? 'detected' : 'lasted ' + dur(i.resolved_at - i.started_at)) : '<b style="color:var(--down)">ongoing ' + dur(Date.now() - i.started_at) + '</b>'}</div>${i.details ? `<details><summary class="small" style="cursor:pointer">View diff</summary>${diffHtml(i.details)}</details>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty small">No incidents in history 🎉</div>'}</div></div></div>`);
  $$('[data-r]').forEach(b => b.onclick = () => { location.hash = `#/monitors/${id}?r=${b.dataset.r}`; });
  $('#checkNow') && ($('#checkNow').onclick = guard(async () => { const b = $('#checkNow'); b.disabled = true; b.innerHTML = '<span class="spin"></span>Checking'; const r = await api(`/monitors/${id}/check`, { body: {} }); toast(r.ok ? 'Check passed' : 'Check failed', r.error || fmtMs(r.ms), r.ok ? 'success' : 'error'); route_(); }));
  $('#pauseBtn') && ($('#pauseBtn').onclick = guard(async () => { await api(`/monitors/${id}/pause`, { body: { paused: !mon.paused } }); route_(); }));
  $('#delBtn') && ($('#delBtn').onclick = guard(async () => { if (await confirmBox('Delete monitor', `Delete "${mon.name}" and all of its history? This cannot be undone.`, 'Delete')) { await api('/monitors/' + id, { method: 'DELETE' }); ME.usage.monitors--; location.hash = '#/monitors'; } }));
  $('#resetBase') && ($('#resetBase').onclick = guard(async () => { await api(`/monitors/${id}/reset-baseline`, { body: {} }); toast('Baseline reset', 'Next response becomes the new baseline.', 'success'); route_(); }));
  liveHandlers.push(c => { if (c.monitor_id !== +id) return; const tb = $('#checksBody'); if (tb) tb.insertAdjacentHTML('afterbegin', checkRow({ ts: c.ts, ok: c.ok, status_code: c.code, response_ms: c.ms, error: c.error, changed: c.changed })); if ($('#lastMs')) $('#lastMs').textContent = fmtMs(c.ms); if (c.status !== mon.status) setTimeout(route_, 300); });
});
const checkRow = c => `<tr><td class="small nowrap">${new Date(c.ts).toLocaleTimeString()}<div class="muted">${new Date(c.ts).toLocaleDateString()}</div></td><td>${c.ok ? '<span class="pill up">OK</span>' : `<span class="pill down" title="${esc(c.error)}">Fail</span>`}${c.changed ? ' <span class="pill change">Δ</span>' : ''}${!c.ok && c.error ? `<div class="small muted" style="max-width:240px">${esc(c.error)}</div>` : ''}</td><td class="mono">${c.status_code || '—'}</td><td>${fmtMs(c.response_ms)}</td></tr>`;

// ---------- incidents ----------
route(/^\/incidents$/, async (m, q) => {
  const st = q.get('s') || '', kind = q.get('k') || '';
  const list = await api(`/incidents?status=${st}&kind=${kind}`);
  shell(`<div class="page-head"><div><h1>Incidents</h1><div class="sub">Downtime, response changes, SSL and performance events</div></div></div>
  <div class="row wrap mb"><div class="seg">${[['', 'All'], ['open', 'Open'], ['resolved', 'Resolved']].map(([k, l]) => `<button data-s="${k}" class="${st === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    <div class="seg">${[['', 'All types'], ['down', 'Downtime'], ['change', 'Changes'], ['ssl', 'SSL'], ['slow', 'Slow']].map(([k, l]) => `<button data-k="${k}" class="${kind === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
  <div class="card flush">${list.length ? `<table><thead><tr><th>Type</th><th>Monitor</th><th>Cause</th><th>Started</th><th>Status</th><th></th></tr></thead><tbody>
  ${list.map(i => `<tr><td><span class="pill ${i.kind}">${i.kind}</span></td><td><a href="#/monitors/${i.monitor_id}" class="mon-name">${esc(i.monitor_name)}</a><div class="mon-url">${esc(i.monitor_url)}</div></td>
   <td class="small" style="max-width:380px">${esc(i.cause || '')}${i.details ? `<details><summary style="cursor:pointer">Diff</summary>${diffHtml(i.details)}</details>` : ''}${i.ack_name ? `<div class="muted">Acknowledged by ${esc(i.ack_name)}</div>` : ''}${i.resolved_at && i.kind !== 'change' ? `<div class="muted">${i.resolved_by_name ? `Resolved by ${esc(i.resolved_by_name)}` : 'Auto-resolved (monitor recovered)'} · ${dt(i.resolved_at)}</div>` : ''}</td>
   <td class="small nowrap">${dt(i.started_at)}</td><td class="small nowrap">${i.resolved_at ? `<span class="pill up">Resolved</span><div class="muted" style="margin-top:4px">${i.kind === 'change' ? 'Change recorded' : dur(i.resolved_at - i.started_at)}</div>` : `<span class="pill down">Ongoing</span><div style="margin-top:4px;color:var(--down)"><b>${dur(Date.now() - i.started_at)}</b></div>`}</td>
   <td class="nowrap">${!i.resolved_at && can('member') ? `${!i.acknowledged_by ? `<button class="btn sm" data-ack="${i.id}">Ack</button> ` : ''}<button class="btn sm" data-res="${i.id}">Resolve</button>` : ''}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${I('inc')}<h3>No incidents</h3><p>Everything has been running smoothly.</p></div>`}</div>`);
  $$('[data-s]').forEach(b => b.onclick = () => { location.hash = `#/incidents?s=${b.dataset.s}&k=${kind}`; });
  $$('[data-k]').forEach(b => b.onclick = () => { location.hash = `#/incidents?s=${st}&k=${b.dataset.k}`; });
  $$('[data-ack]').forEach(b => b.onclick = guard(async () => { await api(`/incidents/${b.dataset.ack}/ack`, { body: {} }); route_(); }));
  $$('[data-res]').forEach(b => b.onclick = guard(async () => { await api(`/incidents/${b.dataset.res}/resolve`, { body: {} }); route_(); }));
});

// ---------- reports ----------
route(/^\/reports$/, async (m, q) => {
  const days = +(q.get('d') || 30); const to = Date.now(); const from = to - days * 86400e3;
  const r = await api(`/reports/sla?from=${from}&to=${to}`);
  const rows = r.rows; const withData = rows.filter(x => x.uptime != null);
  const overall = withData.length ? withData.reduce((a, b) => a + b.uptime, 0) / withData.length : null;
  shell(`<div class="page-head"><div><h1>Reports & SLA</h1><div class="sub">${new Date(from).toLocaleDateString()} – ${new Date(to).toLocaleDateString()}</div></div><div class="grow"></div>
    <div class="seg">${[7, 30, 90].map(d => `<button data-d="${d}" class="${d === days ? 'active' : ''}">${d} days</button>`).join('')}</div>
    <a class="btn" href="/api/reports/sla?from=${from}&to=${to}&format=csv" id="csvBtn">${I('dl')}Export CSV</a><button class="btn" onclick="print()">Print / PDF</button></div>
  <div class="grid g4 mb"><div class="card stat"><div class="label">Average uptime</div><div class="val">${fmtPct(overall)}</div></div>
    <div class="card stat"><div class="label">SLAs met</div><div class="val" style="color:var(--up)">${withData.filter(x => x.met).length}<span class="muted" style="font-size:16px"> / ${withData.length}</span></div></div>
    <div class="card stat"><div class="label">Total downtime</div><div class="val">${dur(rows.reduce((a, b) => a + b.downtimeMin, 0) * 60000)}</div></div>
    <div class="card stat"><div class="label">Downtime incidents</div><div class="val">${rows.reduce((a, b) => a + b.incidents, 0)}</div></div></div>
  <div class="card flush"><table><thead><tr><th>Monitor</th><th>SLA target</th><th>Uptime</th><th>Status</th><th class="hide-sm">Downtime</th><th class="hide-sm">Error budget left</th><th class="hide-sm">Avg response</th><th class="hide-sm">Incidents</th></tr></thead><tbody>
  ${rows.map(x => { const left = (x.budgetLeftMs ?? (x.errorBudgetMin - x.downtimeMin) * 60000) / 60000; return `<tr><td><a class="mon-name" href="#/monitors/${x.id}">${esc(x.name)}</a><div class="mon-url">${esc(x.url)}</div></td><td>${x.target}%</td><td><b>${fmtPct(x.uptime)}</b></td><td>${x.met == null ? '<span class="pill">No data</span>' : x.met ? (x.atRisk ? '<span class="pill warn">At risk</span>' : '<span class="pill up">Met</span>') : '<span class="pill down">Breached</span>'}</td>
   <td class="hide-sm">${dur(x.downtimeMs ?? x.downtimeMin * 60000)}</td><td class="hide-sm"><div class="small" style="color:${left < 0 ? 'var(--down)' : 'inherit'}">${left < 0 ? 'Exhausted' : dur(left * 60000)}</div><div class="progress" style="width:110px;margin-top:4px"><i style="width:${Math.max(0, Math.min(100, left * 60000 / Math.max(1, x.budgetMs ?? x.errorBudgetMin * 60000) * 100))}%"></i></div></td><td class="hide-sm">${fmtMs(x.avgMs)}</td><td class="hide-sm">${x.incidents}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No monitors</td></tr>'}</tbody></table></div>`);
  $$('[data-d]').forEach(b => b.onclick = () => { location.hash = '#/reports?d=' + b.dataset.d; });
});

// ---------- alerts ----------
route(/^\/alerts$/, async () => {
  const [chs, log] = await Promise.all([api('/channels'), api('/alert-log')]);
  const allowed = ME.plan.channels;
  const desc = c => c.type === 'email' ? esc(c.config.emails) : c.type === 'push' ? 'Browser/device push to subscribed members' : esc(c.config.url);
  shell(`<div class="page-head"><div><h1>Alert channels</h1><div class="sub">In-app alerts are always on. Add email, push, Slack and webhook destinations.</div></div><div class="grow"></div>${can('admin') ? `<button class="btn primary" id="addCh">${I('plus')}Add channel</button>` : ''}</div>
  <div class="card mb row wrap"><div class="grow"><b>Push notifications on this device</b><div class="small muted">Get instant OS-level alerts in this browser, even when the tab is in the background.</div></div><button class="btn" id="pushBtn">Enable push on this device</button></div>
  <div class="card flush mb">${chs.length ? `<table><thead><tr><th>Name</th><th>Type</th><th>Destination</th><th>Enabled</th><th></th></tr></thead><tbody>${chs.map(c => `<tr><td class="mon-name">${esc(c.name)}</td><td><span class="pill">${c.type}</span></td><td class="small mon-url">${desc(c)}</td>
    <td><input type="checkbox" data-tog="${c.id}" ${c.enabled ? 'checked' : ''} ${can('admin') ? '' : 'disabled'}></td><td class="right nowrap"><button class="btn sm" data-test="${c.id}">Send test</button> ${can('admin') ? `<button class="btn sm" data-edit="${c.id}">${I('edit')}</button> <button class="btn sm danger" data-del="${c.id}">${I('trash')}</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No channels yet</div>'}</div>
  <div class="card flush"><div style="padding:16px 20px 0"><h2>Delivery log</h2></div><table><thead><tr><th>Time</th><th>Channel</th><th>Event</th><th>Result</th></tr></thead><tbody>${log.map(l => `<tr><td class="small nowrap">${dt(l.ts)}</td><td><span class="pill">${l.channel_type}</span></td><td class="small">${esc(l.event)}</td><td>${l.ok ? '<span class="pill up">Delivered</span>' : `<span class="pill down" title="${esc(l.error)}">Failed</span> <span class="small muted">${esc(l.error)}</span>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No deliveries yet</td></tr>'}</tbody></table></div>`);
  const chForm = (c = { type: 'email', name: '', config: {} }) => {
    const md = modal(c.id ? 'Edit channel' : 'Add alert channel', `<form id="chF"><div class="field"><label class="f">Type</label><select name="type" ${c.id ? 'disabled' : ''}>${[['email', 'Email'], ['slack', 'Slack (incoming webhook)'], ['webhook', 'Custom webhook'], ['push', 'Push notifications']].map(([k, l]) => `<option value="${k}" ${c.type === k ? 'selected' : ''} >${l}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Name</label><input name="name" value="${esc(c.name)}" placeholder="On-call team" required></div><div id="chCfg"></div></form>`, { actions: '<button class="btn primary" id="chSave">Save</button>' });
    const cfg = () => { const t = md.el.querySelector('[name=type]').value; md.el.querySelector('#chCfg').innerHTML = t === 'email' ? `<div class="field"><label class="f">Recipients</label><input name="emails" value="${esc(c.config.emails || '')}" placeholder="ops@acme.com, oncall@acme.com"></div>` : t === 'push' ? '<p class="small muted">Sends to every device where a team member clicked "Enable push".</p>' : `<div class="field"><label class="f">${t === 'slack' ? 'Slack webhook URL' : 'Endpoint URL'}</label><input name="url" value="${esc(c.config.url || '')}" placeholder="https://hooks.slack.com/services/..."></div>${t === 'webhook' ? `<div class="field"><label class="f">Signing secret (optional)</label><input name="secret" value="${esc(c.config.secret || '')}"><div class="help">Requests include <code>X-PulseGuard-Signature: sha256=HMAC(body)</code></div></div>` : ''}`; };
    md.el.querySelector('[name=type]').onchange = cfg; cfg();
    md.el.querySelector('#chSave').onclick = guard(async () => {
      const fd = Object.fromEntries(new FormData(md.el.querySelector('#chF'))); const type = c.type && c.id ? c.type : fd.type;
      const body = { type, name: fd.name || type, config: { emails: fd.emails, url: fd.url, secret: fd.secret } };
      if (c.id) await api('/channels/' + c.id, { method: 'PUT', body }); else await api('/channels', { body });
      md.close(); route_();
    });
  };
  $('#addCh') && ($('#addCh').onclick = () => chForm());
  $$('[data-edit]').forEach(b => b.onclick = () => chForm(chs.find(c => c.id === +b.dataset.edit)));
  $$('[data-del]').forEach(b => b.onclick = guard(async () => { if (await confirmBox('Delete channel', 'Remove this alert channel?', 'Delete')) { await api('/channels/' + b.dataset.del, { method: 'DELETE' }); route_(); } }));
  $$('[data-tog]').forEach(b => b.onchange = guard(async () => { await api('/channels/' + b.dataset.tog, { method: 'PUT', body: { enabled: b.checked } }); }));
  $$('[data-test]').forEach(b => b.onclick = guard(async () => { b.disabled = true; const r = await api(`/channels/${b.dataset.test}/test`, { body: {} }); b.disabled = false; toast(r.ok ? 'Test sent' : 'Test failed', r.error || 'Check your destination.', r.ok ? 'success' : 'error'); setTimeout(route_, 600); }));
  $('#pushBtn').onclick = guard(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Push is not supported in this browser');
    const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error('Notification permission denied');
    const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(ME.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - ME.vapidPublicKey.length % 4) % 4)), c => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api('/push/subscribe', { body: sub.toJSON() });
    if (!chs.some(c => c.type === 'push') && can('admin') && allowed.includes('push')) { await api('/channels', { body: { type: 'push', name: 'Push notifications', config: {} } }); }
    toast('Push enabled', 'This device will receive alerts.', 'success'); route_();
  });
});

// ---------- status pages ----------
route(/^\/status-pages$/, async () => {
  const [pages, mons] = await Promise.all([api('/status-pages'), api('/monitors')]);
  shell(`<div class="page-head"><div><h1>Status pages</h1><div class="sub">Public, branded pages showing live status and 90-day uptime.</div></div><div class="grow"></div>${can('admin') ? `<button class="btn primary" id="addSp">${I('plus')}New status page</button>` : ''}</div>
  <div class="grid g3">${pages.map(p => `<div class="card"><div class="row between"><h2 style="margin:0">${esc(p.title)}</h2><span class="dot" style="background:${esc(p.accent)}"></span></div><p class="small muted">${esc(p.description || 'No description')}</p><p class="small">${p.monitor_ids.length} monitor(s)</p><a class="small" href="${esc(p.url)}" target="_blank">${esc(p.url)}</a>
    <div class="row mt"><a class="btn sm" href="/status/${esc(p.slug)}" target="_blank">${I('ext')}Open</a>${can('admin') ? `<button class="btn sm" data-edit="${p.id}">${I('edit')}Edit</button><button class="btn sm danger" data-del="${p.id}">${I('trash')}</button>` : ''}</div></div>`).join('') || '<div class="card empty" style="grid-column:1/-1">No status pages yet</div>'}</div>`);
  const form = (p = { title: '', slug: '', description: '', monitor_ids: [], accent: '#6366f1' }) => {
    const md = modal(p.id ? 'Edit status page' : 'New status page', `<form id="spF"><div class="grid g2"><div class="field"><label class="f">Title</label><input name="title" value="${esc(p.title)}" placeholder="Acme Status" required></div><div class="field"><label class="f">URL slug</label><input name="slug" value="${esc(p.slug)}" placeholder="acme" required></div></div>
      <div class="field"><label class="f">Description</label><input name="description" value="${esc(p.description)}"></div><div class="field"><label class="f">Brand colour</label><input name="accent" type="color" value="${esc(p.accent)}" style="height:40px;padding:4px"></div>
      <label class="f">Monitors shown</label><div style="max-height:200px;overflow:auto;border:1px solid var(--border);border-radius:9px;padding:10px">${mons.map(m => `<label class="row small" style="margin-bottom:6px"><input type="checkbox" name="mid" value="${m.id}" ${p.monitor_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('') || '<span class="muted small">Create monitors first</span>'}</div></form>`, { actions: '<button class="btn primary" id="spSave">Save</button>' });
    md.el.querySelector('#spSave').onclick = guard(async () => {
      const f = md.el.querySelector('#spF'); const fd = new FormData(f);
      const body = { title: fd.get('title'), slug: fd.get('slug'), description: fd.get('description'), accent: fd.get('accent'), monitor_ids: fd.getAll('mid').map(Number) };
      if (p.id) await api('/status-pages/' + p.id, { method: 'PUT', body }); else await api('/status-pages', { body });
      md.close(); route_();
    });
  };
  $('#addSp') && ($('#addSp').onclick = () => form());
  $$('[data-edit]').forEach(b => b.onclick = () => form(pages.find(p => p.id === +b.dataset.edit)));
  $$('[data-del]').forEach(b => b.onclick = guard(async () => { if (await confirmBox('Delete status page', 'This public page will stop working.', 'Delete')) { await api('/status-pages/' + b.dataset.del, { method: 'DELETE' }); route_(); } }));
});

// ---------- team ----------
route(/^\/team$/, async () => {
  const t = await api('/team');
  shell(`<div class="page-head"><div><h1>Team</h1><div class="sub">${t.members.length} member${t.members.length === 1 ? '' : 's'}</div></div><div class="grow"></div>${can('admin') ? `<button class="btn primary" id="invBtn">${I('plus')}Invite member</button>` : ''}</div>
  ${can('admin') ? `<div class="card mb row"><div class="field grow" style="margin:0"><label class="f">Workspace name</label><input id="tName" value="${esc(t.team.name)}"></div><button class="btn" id="tSave" style="align-self:flex-end">Save</button></div>` : ''}
  <div class="card flush mb"><table><thead><tr><th>Member</th><th>Role</th><th></th></tr></thead><tbody>${t.members.map(m => `<tr><td><b>${esc(m.name)}</b>${m.id === ME.user.id ? ' <span class="pill">You</span>' : ''}<div class="small muted">${esc(m.email)}</div></td>
    <td>${can('admin') && m.role !== 'owner' && m.id !== ME.user.id ? `<select data-role="${m.id}" style="width:130px">${['viewer', 'member', 'admin'].map(r => `<option ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>` : `<span class="pill">${m.role}</span>`}</td>
    <td class="right">${can('admin') && m.role !== 'owner' && m.id !== ME.user.id ? `<button class="btn sm danger" data-rm="${m.id}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
  ${t.invites.length ? `<div class="card flush mb"><div style="padding:16px 20px 0"><h2>Pending invitations</h2></div><table><tbody>${t.invites.map(i => `<tr><td>${esc(i.email)} <span class="pill">${i.role}</span></td><td class="small"><input readonly value="${esc(i.link)}" onclick="this.select()"></td><td class="right"><button class="btn sm danger" data-rinv="${i.token}">Revoke</button></td></tr>`).join('')}</tbody></table></div>` : ''}
  <div class="card"><h2>Roles</h2><div class="grid g4 small"><div><b>Owner</b><div class="muted">Everything, incl. workspace settings</div></div><div><b>Admin</b><div class="muted">Members, channels, status pages, delete</div></div><div><b>Member</b><div class="muted">Create & edit monitors, ack incidents</div></div><div><b>Viewer</b><div class="muted">Read-only, secrets masked</div></div></div></div>
  ${t.audit.length ? `<div class="card flush mt"><div style="padding:16px 20px 0"><h2>Audit log</h2></div><table><tbody>${t.audit.map(a => `<tr><td class="small nowrap">${dt(a.ts)}</td><td class="small">${esc(a.user_name || '')}</td><td><code>${esc(a.action)}</code></td><td class="small muted">${esc(a.detail || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}`);
  $('#invBtn') && ($('#invBtn').onclick = () => {
    const md = modal('Invite team member', `<div class="field"><label class="f">Email</label><input id="iEmail" type="email" placeholder="colleague@acme.com"></div><div class="field"><label class="f">Role</label><select id="iRole"><option>member</option><option>viewer</option><option>admin</option></select></div><div id="iOut"></div>`, { actions: '<button class="btn primary" id="iSend">Send invite</button>' });
    md.el.querySelector('#iSend').onclick = guard(async () => {
      const r = await api('/team/invite', { body: { email: md.el.querySelector('#iEmail').value, role: md.el.querySelector('#iRole').value } });
      if (r.added) { toast('Member added', 'They already had an account.', 'success'); md.close(); route_(); }
      else md.el.querySelector('#iOut').innerHTML = `<p class="small">Invitation emailed. You can also share this link:</p><input readonly value="${esc(r.link)}" onclick="this.select()">`;
    });
  });
  $('#tSave') && ($('#tSave').onclick = guard(async () => { await api('/team', { method: 'PUT', body: { name: $('#tName').value } }); await loadMe(); route_(); toast('Saved', '', 'success'); }));
  $$('[data-role]').forEach(s => s.onchange = guard(async () => { await api('/team/members/' + s.dataset.role, { method: 'PUT', body: { role: s.value } }); toast('Role updated', '', 'success'); }));
  $$('[data-rm]').forEach(b => b.onclick = guard(async () => { if (await confirmBox('Remove member', 'Remove this person from the workspace?', 'Remove')) { await api('/team/members/' + b.dataset.rm, { method: 'DELETE' }); route_(); } }));
  $$('[data-rinv]').forEach(b => b.onclick = guard(async () => { await api('/team/invites/' + b.dataset.rinv, { method: 'DELETE' }); route_(); }));
});


// ---------- settings ----------
route(/^\/settings$/, async () => {
  shell(`<div class="page-head"><h1>Settings</h1></div><div class="grid g2">
  <form class="card" id="profF"><h2>Profile</h2><div class="field"><label class="f">Name</label><input name="name" value="${esc(ME.user.name)}"></div><div class="field"><label class="f">Email</label><input value="${esc(ME.user.email)}" disabled></div><button class="btn primary">Save profile</button></form>
  <form class="card" id="pwF"><h2>Change password</h2><div class="field"><label class="f">Current password</label><input name="currentPassword" type="password" required></div><div class="field"><label class="f">New password</label><input name="newPassword" type="password" minlength="8" required></div><button class="btn primary">Update password</button></form>
  <div class="card"><h2>Appearance</h2><div class="seg"><button data-th="dark" class="${document.documentElement.dataset.theme === 'dark' ? 'active' : ''}">${I('moon')} Dark</button><button data-th="light" class="${document.documentElement.dataset.theme === 'light' ? 'active' : ''}">${I('sun')} Light</button></div></div>
  <div class="card"><h2>Security</h2><p class="small muted">Monitor credentials (headers, tokens, cookies, bodies) and alert secrets are encrypted with AES-256-GCM. Passwords are hashed with bcrypt. Sessions use HttpOnly SameSite cookies.</p></div></div>`);
  $('#profF').onsubmit = guard(async e => { e.preventDefault(); await api('/account', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); await loadMe(); toast('Profile saved', '', 'success'); route_(); });
  $('#pwF').onsubmit = guard(async e => { e.preventDefault(); await api('/account', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast('Password updated', '', 'success'); });
  $$('[data-th]').forEach(b => b.onclick = () => { document.documentElement.dataset.theme = b.dataset.th; try { localStorage.setItem('pg-theme', b.dataset.th); } catch {} route_(); });
});

route_();
})();
