// PulseGuard — website & API monitoring SaaS
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, config, encrypt, decrypt, PLANS, now, audit } = require('./src/core');
const { subscribe, dispatch, vapidPublicKey } = require('./src/alerts');
const { startScheduler, checkMonitor, runProbe } = require('./src/checker');
const { parseCurl } = require('./public/curl-parser');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
  next();
});

// ---------- helpers ----------
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const fail = (s, m) => { throw new HttpError(s, m); };
const ROLE_RANK = { viewer: 0, member: 1, admin: 2, owner: 3 };

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
function setSession(res, user, teamId) {
  const token = jwt.sign({ uid: user.id, tid: teamId }, config.jwtSecret, { expiresIn: '14d' });
  res.setHeader('Set-Cookie', `pg_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${14 * 86400}${config.baseUrl.startsWith('https') ? '; Secure' : ''}`);
  return token;
}
function auth(minRole = 'viewer') {
  return (req, res, next) => {
    try {
      const token = parseCookies(req).pg_session || (req.headers.authorization || '').replace(/^Bearer /, '');
      const p = jwt.verify(token, config.jwtSecret);
      const user = db.prepare('SELECT id,email,name FROM users WHERE id=?').get(p.uid);
      const mem = db.prepare('SELECT role FROM team_members WHERE team_id=? AND user_id=?').get(p.tid, p.uid);
      if (!user || !mem) return res.status(401).json({ error: 'Session expired' });
      if (ROLE_RANK[mem.role] < ROLE_RANK[minRole]) return res.status(403).json({ error: `Requires ${minRole} role` });
      req.user = user; req.teamId = p.tid; req.role = mem.role;
      req.team = db.prepare('SELECT * FROM teams WHERE id=?').get(p.tid);
      req.plan = PLANS[req.team.plan] || PLANS.free;
      next();
    } catch { res.status(401).json({ error: 'Not authenticated' }); }
  };
}
// Simple in-memory rate limiter
const buckets = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip + req.path; const t = Date.now();
    const b = (buckets.get(key) || []).filter(x => t - x < windowMs); b.push(t); buckets.set(key, b);
    if (b.length > max) return res.status(429).json({ error: 'Too many requests, slow down.' });
    next();
  };
}

// ---------- auth ----------
app.post('/api/auth/register', rateLimit(10, 60000), wrap(async (req, res) => {
  const { email, password, name, teamName, invite } = req.body || {};
  if (!/^\S+@\S+\.\S+$/.test(email || '')) fail(400, 'Valid email required');
  if (!password || password.length < 8) fail(400, 'Password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) fail(409, 'An account with this email already exists');
  const hash = await bcrypt.hash(password, 11);
  const tx = db.transaction(() => {
    const u = db.prepare('INSERT INTO users(email,name,password_hash,created_at) VALUES(?,?,?,?)').run(email.toLowerCase(), name || email.split('@')[0], hash, now());
    const uid = u.lastInsertRowid;
    const inv = invite && db.prepare('SELECT * FROM invites WHERE token=?').get(invite);
    let tid;
    if (inv && inv.email.toLowerCase() === email.toLowerCase()) {
      db.prepare('INSERT INTO team_members VALUES(?,?,?)').run(inv.team_id, uid, inv.role);
      db.prepare('DELETE FROM invites WHERE token=?').run(invite); tid = inv.team_id;
    } else {
      tid = db.prepare('INSERT INTO teams(name,plan,owner_id,created_at) VALUES(?,?,?,?)').run(teamName || `${name || 'My'}'s Workspace`, 'unlimited', uid, now()).lastInsertRowid;
      db.prepare('INSERT INTO team_members VALUES(?,?,?)').run(tid, uid, 'owner');
      db.prepare('INSERT INTO alert_channels(team_id,type,name,config_enc,created_at) VALUES(?,?,?,?,?)').run(tid, 'email', 'Account email', encrypt({ emails: email.toLowerCase() }), now());
    }
    return { uid, tid };
  });
  const { uid, tid } = tx();
  audit(tid, uid, 'user.register', email);
  setSession(res, { id: uid }, tid);
  res.json({ ok: true });
}));

app.post('/api/auth/login', rateLimit(10, 60000), wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').toLowerCase());
  if (!u || !(await bcrypt.compare(password || '', u.password_hash))) fail(401, 'Invalid email or password');
  const m = db.prepare('SELECT team_id FROM team_members WHERE user_id=? ORDER BY rowid LIMIT 1').get(u.id);
  setSession(res, u, m.team_id);
  audit(m.team_id, u.id, 'user.login');
  res.json({ ok: true });
}));
app.post('/api/auth/logout', (req, res) => { res.setHeader('Set-Cookie', 'pg_session=; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/me', auth(), (req, res) => {
  const teams = db.prepare('SELECT t.id,t.name,tm.role FROM teams t JOIN team_members tm ON tm.team_id=t.id WHERE tm.user_id=?').all(req.user.id);
  const usage = { monitors: db.prepare('SELECT COUNT(*) c FROM monitors WHERE team_id=?').get(req.teamId).c, members: db.prepare('SELECT COUNT(*) c FROM team_members WHERE team_id=?').get(req.teamId).c, statusPages: db.prepare('SELECT COUNT(*) c FROM status_pages WHERE team_id=?').get(req.teamId).c };
  res.json({ user: req.user, team: req.team, role: req.role, plan: req.plan, teams, usage, vapidPublicKey });
});
app.post('/api/teams/switch', auth(), (req, res) => {
  const m = db.prepare('SELECT 1 FROM team_members WHERE team_id=? AND user_id=?').get(req.body.teamId, req.user.id);
  if (!m) return res.status(403).json({ error: 'Not a member' });
  setSession(res, req.user, req.body.teamId); res.json({ ok: true });
});
app.put('/api/account', auth(), wrap(async (req, res) => {
  const { name, currentPassword, newPassword } = req.body;
  if (name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, req.user.id);
  if (newPassword) {
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user.id);
    if (!(await bcrypt.compare(currentPassword || '', u.password_hash))) fail(400, 'Current password is incorrect');
    if (newPassword.length < 8) fail(400, 'Password must be at least 8 characters');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(newPassword, 11), req.user.id);
  }
  res.json({ ok: true });
}));

// ---------- real-time ----------
app.get('/api/stream', auth(), (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders(); res.write('retry: 3000\n\n');
  const off = subscribe(req.teamId, res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); off(); });
});

// ---------- monitors ----------
const MON_FIELDS = ['name', 'type', 'url', 'method', 'interval_sec', 'timeout_ms', 'expected_status', 'keyword', 'keyword_mode', 'compare_mode', 'ignore_paths', 'json_compare', 'dns_record_type', 'dns_expected', 'port', 'ssl_warn_days', 'max_response_ms', 'confirm_after', 'follow_redirects', 'sla_target', 'tags'];
const TYPES = ['http', 'api', 'keyword', 'ssl', 'dns', 'tcp'];
function maskSecrets(rq) {
  const c = JSON.parse(JSON.stringify(rq || {}));
  if (c.auth) for (const k of ['password', 'token', 'value']) if (c.auth[k]) c.auth[k] = '••••••••';
  (c.headers || []).forEach(h => { if (/auth|token|key|secret/i.test(h.key)) h.value = '••••••••'; });
  (c.cookies || []).forEach(h => { h.value = '••••••••'; });
  return c;
}
function serializeMonitor(m, role) {
  const { request_enc, baseline_enc, ...rest } = m;
  const rq = decrypt(request_enc, {});
  return { ...rest, request: role === 'viewer' ? maskSecrets(rq) : rq, has_baseline: !!baseline_enc, alert_channel_ids: m.alert_channel_ids ? JSON.parse(m.alert_channel_ids) : [] };
}
function validateMonitor(b, plan) {
  if (!b.name || !String(b.name).trim()) fail(400, 'Name is required');
  if (!TYPES.includes(b.type)) fail(400, 'Invalid monitor type');
  if (!b.url) fail(400, 'URL / host is required');
  if (['http', 'api', 'keyword'].includes(b.type)) { try { const u = new URL(b.url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { fail(400, 'URL must start with http:// or https://'); } }
  if (b.type === 'tcp' && !(b.port > 0 && b.port < 65536)) fail(400, 'Valid port required for TCP monitors');
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes((b.method || 'GET').toUpperCase())) fail(400, 'Unsupported HTTP method');
  b.interval_sec = Math.max(plan.minInterval, +b.interval_sec || 300);
  b.timeout_ms = Math.min(60000, Math.max(1000, +b.timeout_ms || 15000));
  if (b.type === 'keyword' && !b.keyword) fail(400, 'Keyword is required for keyword monitors');
  if (b.request?.body?.type === 'json' && b.request.body.content) { try { JSON.parse(b.request.body.content); } catch { fail(400, 'Request body is not valid JSON'); } }
}
function monitorParams(b) {
  const p = {}; for (const f of MON_FIELDS) p[f] = b[f] === '' ? null : (b[f] ?? null);
  p.method = (b.method || 'GET').toUpperCase();
  p.follow_redirects = b.follow_redirects === false ? 0 : 1;
  p.request_enc = encrypt(b.request || {});
  p.alert_channel_ids = Array.isArray(b.alert_channel_ids) && b.alert_channel_ids.length ? JSON.stringify(b.alert_channel_ids.map(Number)) : null;
  return p;
}

app.get('/api/monitors', auth(), (req, res) => {
  const rows = db.prepare('SELECT * FROM monitors WHERE team_id=? ORDER BY name COLLATE NOCASE').all(req.teamId);
  const since = now() - 86400e3;
  const stats = db.prepare('SELECT monitor_id, AVG(ok)*100 up, AVG(response_ms) avg FROM checks WHERE ts>? AND monitor_id IN (SELECT id FROM monitors WHERE team_id=?) GROUP BY monitor_id').all(since, req.teamId);
  const sm = Object.fromEntries(stats.map(s => [s.monitor_id, s]));
  const spark = db.prepare('SELECT ok, response_ms FROM checks WHERE monitor_id=? ORDER BY ts DESC LIMIT 30');
  res.json(rows.map(m => ({ ...serializeMonitor(m, req.role), uptime24h: sm[m.id]?.up ?? null, avg24h: sm[m.id]?.avg ? Math.round(sm[m.id].avg) : null, recent: spark.all(m.id).reverse() })));
});
app.get('/api/monitors/:id', auth(), (req, res) => {
  const m = db.prepare('SELECT * FROM monitors WHERE id=? AND team_id=?').get(req.params.id, req.teamId);
  if (!m) return res.status(404).json({ error: 'Not found' });
  const out = serializeMonitor(m, req.role);
  out.baseline = req.role === 'viewer' ? null : decrypt(m.baseline_enc);
  res.json(out);
});
app.post('/api/monitors', auth('member'), (req, res) => {
  validateMonitor(req.body, req.plan);
  const p = monitorParams(req.body);
  const cols = Object.keys(p);
  const info = db.prepare(`INSERT INTO monitors(team_id,created_at,next_check,${cols.join(',')}) VALUES(@team_id,@created_at,0,${cols.map(c => '@' + c).join(',')})`).run({ ...p, team_id: req.teamId, created_at: now() });
  audit(req.teamId, req.user.id, 'monitor.create', req.body.name);
  res.json({ id: info.lastInsertRowid });
});
app.put('/api/monitors/:id', auth('member'), (req, res) => {
  const m = db.prepare('SELECT * FROM monitors WHERE id=? AND team_id=?').get(req.params.id, req.teamId);
  if (!m) fail(404, 'Not found');
  validateMonitor(req.body, req.plan);
  const p = monitorParams(req.body);
  // Keep masked secrets if a viewer-masked payload was sent back
  const changesComparison = ['url', 'method', 'compare_mode', 'ignore_paths', 'json_compare', 'type', 'dns_record_type'].some(k => String(p[k] ?? '') !== String(m[k] ?? '')) || p.request_enc && JSON.stringify(req.body.request) !== JSON.stringify(decrypt(m.request_enc, {}));
  const sets = Object.keys(p).map(k => `${k}=@${k}`).join(',');
  db.prepare(`UPDATE monitors SET ${sets}, next_check=0 ${changesComparison ? ', baseline_enc=NULL' : ''} WHERE id=@id`).run({ ...p, id: m.id });
  audit(req.teamId, req.user.id, 'monitor.update', m.name);
  res.json({ ok: true, baselineReset: !!changesComparison });
});
app.delete('/api/monitors/:id', auth('admin'), (req, res) => {
  const r = db.prepare('DELETE FROM monitors WHERE id=? AND team_id=?').run(req.params.id, req.teamId);
  audit(req.teamId, req.user.id, 'monitor.delete', req.params.id);
  res.json({ ok: r.changes > 0 });
});
app.post('/api/monitors/:id/pause', auth('member'), (req, res) => {
  const paused = req.body.paused ? 1 : 0;
  db.prepare(`UPDATE monitors SET paused=?, status=CASE WHEN ?=1 THEN 'paused' ELSE 'pending' END, next_check=0 WHERE id=? AND team_id=?`).run(paused, paused, req.params.id, req.teamId);
  res.json({ ok: true });
});
app.post('/api/monitors/:id/check', auth('member'), rateLimit(20, 60000), wrap(async (req, res) => {
  const m = db.prepare('SELECT * FROM monitors WHERE id=? AND team_id=?').get(req.params.id, req.teamId);
  if (!m) fail(404, 'Not found');
  res.json(await checkMonitor(m));
}));
app.post('/api/monitors/:id/reset-baseline', auth('member'), (req, res) => {
  db.prepare('UPDATE monitors SET baseline_enc=NULL, next_check=0 WHERE id=? AND team_id=?').run(req.params.id, req.teamId);
  res.json({ ok: true });
});
// Test a configuration without saving (used by the form "Send test request")
app.post('/api/monitors/test', auth('member'), rateLimit(30, 60000), wrap(async (req, res) => {
  const b = { ...req.body }; validateMonitor({ ...b, interval_sec: 9999, compare_mode: 'none' }, PLANS.enterprise);
  const m = { ...monitorParams(b), id: -1, compare_mode: 'none', baseline_enc: null };
  const r = await runProbe(m);
  res.json({ ok: r.ok, status_code: r.status_code, ms: r.ms, error: r.error, warn: r.warn, extras: r.extras });
}));
app.post('/api/curl/parse', auth(), (req, res) => {
  try { res.json(parseCurl(req.body.curl || '')); } catch (e) { res.status(400).json({ error: e.message }); }
});

// ---------- analytics ----------
const RANGES = { '1h': 3600e3, '24h': 86400e3, '7d': 7 * 86400e3, '30d': 30 * 86400e3, '90d': 90 * 86400e3 };
app.get('/api/monitors/:id/stats', auth(), (req, res) => {
  const m = db.prepare('SELECT id FROM monitors WHERE id=? AND team_id=?').get(req.params.id, req.teamId);
  if (!m) return res.status(404).json({ error: 'Not found' });
  const span = RANGES[req.query.range] || RANGES['24h']; const from = now() - span;
  const bucket = Math.max(60e3, Math.floor(span / 60));
  const series = db.prepare(`SELECT (ts/@b)*@b t, AVG(response_ms) avg, MIN(response_ms) min, MAX(response_ms) max, AVG(ok)*100 up, COUNT(*) n FROM checks WHERE monitor_id=@id AND ts>@from GROUP BY ts/@b ORDER BY t`).all({ b: bucket, id: m.id, from });
  const agg = db.prepare('SELECT COUNT(*) n, SUM(ok) okn, AVG(response_ms) avg FROM checks WHERE monitor_id=? AND ts>?').get(m.id, from);
  const times = db.prepare('SELECT response_ms FROM checks WHERE monitor_id=? AND ts>? AND ok=1 AND response_ms IS NOT NULL ORDER BY response_ms').all(m.id, from).map(r => r.response_ms);
  const pct = p => times.length ? times[Math.min(times.length - 1, Math.floor(times.length * p))] : null;
  const recent = db.prepare('SELECT * FROM checks WHERE monitor_id=? ORDER BY ts DESC LIMIT 50').all(m.id);
  const incidents = db.prepare('SELECT * FROM incidents WHERE monitor_id=? ORDER BY started_at DESC LIMIT 50').all(m.id);
  const days = db.prepare(`SELECT (ts/86400000)*86400000 d, AVG(ok)*100 up, COUNT(*) n FROM checks WHERE monitor_id=? AND ts>? GROUP BY ts/86400000 ORDER BY d`).all(m.id, now() - 90 * 86400e3);
  res.json({ series, uptime: agg.n ? (agg.okn / agg.n) * 100 : null, checks: agg.n, avg: agg.avg ? Math.round(agg.avg) : null, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), recent, incidents, days });
});
app.get('/api/overview', auth(), (req, res) => {
  const mons = db.prepare('SELECT status, paused, ssl_days_left FROM monitors WHERE team_id=?').all(req.teamId);
  const from = now() - 86400e3;
  const agg = db.prepare('SELECT COUNT(*) n, SUM(ok) okn, AVG(response_ms) avg FROM checks c JOIN monitors m ON m.id=c.monitor_id WHERE m.team_id=? AND c.ts>?').get(req.teamId, from);
  const series = db.prepare('SELECT (c.ts/1800000)*1800000 t, AVG(c.response_ms) avg, AVG(c.ok)*100 up FROM checks c JOIN monitors m ON m.id=c.monitor_id WHERE m.team_id=? AND c.ts>? GROUP BY c.ts/1800000 ORDER BY t').all(req.teamId, from);
  const openIncidents = db.prepare("SELECT i.*, m.name monitor_name FROM incidents i JOIN monitors m ON m.id=i.monitor_id WHERE i.team_id=? AND i.resolved_at IS NULL ORDER BY started_at DESC").all(req.teamId);
  const recentIncidents = db.prepare('SELECT i.*, m.name monitor_name FROM incidents i JOIN monitors m ON m.id=i.monitor_id WHERE i.team_id=? ORDER BY started_at DESC LIMIT 8').all(req.teamId);
  res.json({
    total: mons.length, up: mons.filter(m => m.status === 'up').length, down: mons.filter(m => m.status === 'down').length,
    paused: mons.filter(m => m.paused).length, pending: mons.filter(m => m.status === 'pending').length,
    sslExpiring: mons.filter(m => m.ssl_days_left != null && m.ssl_days_left < 30).length,
    uptime24h: agg.n ? (agg.okn / agg.n) * 100 : null, avg24h: agg.avg ? Math.round(agg.avg) : null, checks24h: agg.n,
    series, openIncidents, recentIncidents,
  });
});

// ---------- incidents ----------
app.get('/api/incidents', auth(), (req, res) => {
  const { status, kind, monitor } = req.query;
  let q = "SELECT i.*, m.name monitor_name, COALESCE(i.target, CASE WHEN m.type='tcp' THEN m.url || ':' || COALESCE(m.port, 80) ELSE m.url END) monitor_url, u.name ack_name, r.name resolved_by_name FROM incidents i JOIN monitors m ON m.id=i.monitor_id LEFT JOIN users u ON u.id=i.acknowledged_by LEFT JOIN users r ON r.id=i.resolved_by WHERE i.team_id=?"; const a = [req.teamId];
  if (status === 'open') q += ' AND i.resolved_at IS NULL'; if (status === 'resolved') q += ' AND i.resolved_at IS NOT NULL';
  if (kind) { q += ' AND i.kind=?'; a.push(kind); } if (monitor) { q += ' AND i.monitor_id=?'; a.push(monitor); }
  res.json(db.prepare(q + ' ORDER BY i.started_at DESC LIMIT 300').all(...a));
});
app.post('/api/incidents/:id/ack', auth('member'), (req, res) => {
  db.prepare('UPDATE incidents SET acknowledged_by=? WHERE id=? AND team_id=?').run(req.user.id, req.params.id, req.teamId); res.json({ ok: true });
});
app.post('/api/incidents/:id/resolve', auth('member'), (req, res) => {
  db.prepare('UPDATE incidents SET resolved_at=?, resolved_by=? WHERE id=? AND team_id=? AND resolved_at IS NULL').run(now(), req.user.id, req.params.id, req.teamId); res.json({ ok: true });
});

// ---------- SLA reports ----------
function slaReport(teamId, from, to) {
  const mons = db.prepare('SELECT id,name,url,type,sla_target,interval_sec FROM monitors WHERE team_id=? ORDER BY name').all(teamId);
  return mons.map(m => {
    const a = db.prepare('SELECT COUNT(*) n, SUM(ok) okn, AVG(response_ms) avg FROM checks WHERE monitor_id=? AND ts BETWEEN ? AND ?').get(m.id, from, to);
    const inc = db.prepare("SELECT started_at, COALESCE(resolved_at, ?) e FROM incidents WHERE monitor_id=? AND (kind='down' OR (kind='ssl' AND cause NOT LIKE 'Certificate expires in%')) AND started_at<? AND COALESCE(resolved_at, ?)>?").all(now(), m.id, to, now(), from);
    // One source of truth for the verdict: the Uptime % shown in the table (checks passed / run).
    //  - Met / Breached = uptime >= target, so "SLAs met" and the Uptime column always agree.
    //  - Error budget = report window × (1 − target)  (30 days at 99.9% ≈ 43m 12s).
    //  - Budget left = budget × (uptime − target) / (100 − target): 100% uptime keeps the full
    //    43m, exactly-on-target leaves 0, anything below target is exhausted (negative).
    //  - At risk = Met but under 25% of the budget left.
    //  - Downtime column = real down-incident time (not failed checks × interval).
    const target = m.sla_target || 99.9;
    const uptime = a.n ? (a.okn / a.n) * 100 : null;
    const allowed = (to - from) * (1 - target / 100);
    const downMs = inc.reduce((s, i) => s + Math.max(0, Math.min(i.e, to) - Math.max(i.started_at, from)), 0);
    const left = uptime == null ? allowed : allowed * (uptime - target) / (100 - target);
    const met = uptime == null ? null : uptime >= target;
    const atRisk = met === true && left < allowed * 0.25;
    return { id: m.id, name: m.name, url: m.url, type: m.type, target, uptime, checks: a.n, avgMs: a.avg ? Math.round(a.avg) : null, incidents: inc.length, downtimeMs: Math.round(downMs), downtimeMin: Math.round(downMs / 60000), errorBudgetMin: Math.round(allowed / 60000), budgetLeftMs: Math.round(left), budgetMs: Math.round(allowed), met, atRisk };
  });
}
app.get('/api/reports/sla', auth(), (req, res) => {
  const to = +req.query.to || now(); const from = +req.query.from || to - 30 * 86400e3;
  const rows = slaReport(req.teamId, from, to);
  if (req.query.format === 'csv') {
    const head = 'Monitor,URL,Type,SLA Target %,Uptime %,Met,Checks,Avg Response ms,Incidents,Downtime min,Error Budget min\n';
    const csv = head + rows.map(r => [r.name, r.url, r.type, r.target, r.uptime?.toFixed(3) ?? '', r.met ?? '', r.checks, r.avgMs ?? '', r.incidents, r.downtimeMin, r.errorBudgetMin].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    res.set({ 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="sla-report-${new Date(to).toISOString().slice(0, 10)}.csv"` });
    return res.send(csv);
  }
  res.json({ from, to, rows });
});

// ---------- alert channels ----------
const CH_TYPES = ['email', 'webhook', 'slack', 'push'];
function channelOut(c) { const cfg = decrypt(c.config_enc, {}); if (cfg.secret) cfg.secret = '••••••••'; return { id: c.id, type: c.type, name: c.name, enabled: !!c.enabled, config: cfg }; }
app.get('/api/channels', auth(), (req, res) => res.json(db.prepare('SELECT * FROM alert_channels WHERE team_id=? ORDER BY id').all(req.teamId).map(channelOut)));
app.post('/api/channels', auth('admin'), (req, res) => {
  const { type, name, config: cfg = {} } = req.body;
  if (!CH_TYPES.includes(type)) fail(400, 'Invalid channel type');
  if (['webhook', 'slack'].includes(type)) { try { new URL(cfg.url); } catch { fail(400, 'Valid URL required'); } }
  if (type === 'email' && !cfg.emails) fail(400, 'At least one email required');
  const r = db.prepare('INSERT INTO alert_channels(team_id,type,name,config_enc,created_at) VALUES(?,?,?,?,?)').run(req.teamId, type, name || type, encrypt(cfg), now());
  res.json({ id: r.lastInsertRowid });
});
app.put('/api/channels/:id', auth('admin'), (req, res) => {
  const c = db.prepare('SELECT * FROM alert_channels WHERE id=? AND team_id=?').get(req.params.id, req.teamId); if (!c) fail(404, 'Not found');
  const old = decrypt(c.config_enc, {}); const cfg = { ...old, ...(req.body.config || {}) };
  if (cfg.secret === '••••••••') cfg.secret = old.secret;
  db.prepare('UPDATE alert_channels SET name=?, enabled=?, config_enc=? WHERE id=?').run(req.body.name ?? c.name, req.body.enabled === false ? 0 : 1, encrypt(cfg), c.id);
  res.json({ ok: true });
});
app.delete('/api/channels/:id', auth('admin'), (req, res) => { db.prepare('DELETE FROM alert_channels WHERE id=? AND team_id=?').run(req.params.id, req.teamId); res.json({ ok: true }); });
app.post('/api/channels/:id/test', auth('member'), wrap(async (req, res) => {
  const r = await dispatch(req.teamId, { kind: 'test', onlyChannel: +req.params.id, title: 'Test alert from PulseGuard', body: `This is a test notification sent by ${req.user.name}. If you can read this, the channel works.` });
  res.json(r[0] || { ok: false, error: 'Channel not found' });
}));
app.get('/api/alert-log', auth(), (req, res) => res.json(db.prepare('SELECT * FROM alert_log WHERE team_id=? ORDER BY ts DESC LIMIT 100').all(req.teamId)));
app.post('/api/push/subscribe', auth(), (req, res) => {
  const s = req.body; if (!s?.endpoint || !s.keys) fail(400, 'Invalid subscription');
  db.prepare('INSERT INTO push_subs(user_id,team_id,endpoint,keys,created_at) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET team_id=excluded.team_id').run(req.user.id, req.teamId, s.endpoint, JSON.stringify(s.keys), now());
  res.json({ ok: true });
});

// ---------- notifications ----------
app.get('/api/notifications', auth(), (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM notifications WHERE team_id=? ORDER BY ts DESC LIMIT 50').all(req.teamId), unread: db.prepare('SELECT COUNT(*) c FROM notifications WHERE team_id=? AND read=0').get(req.teamId).c });
});
app.post('/api/notifications/read', auth(), (req, res) => { db.prepare('UPDATE notifications SET read=1 WHERE team_id=?').run(req.teamId); res.json({ ok: true }); });

// ---------- team ----------
app.get('/api/team', auth(), (req, res) => {
  res.json({
    team: req.team,
    members: db.prepare('SELECT u.id,u.email,u.name,tm.role FROM team_members tm JOIN users u ON u.id=tm.user_id WHERE tm.team_id=? ORDER BY tm.rowid').all(req.teamId),
    invites: ROLE_RANK[req.role] >= 2 ? db.prepare('SELECT token,email,role,created_at FROM invites WHERE team_id=?').all(req.teamId).map(i => ({ ...i, link: `${config.baseUrl}/#/register?invite=${i.token}&email=${encodeURIComponent(i.email)}` })) : [],
    audit: ROLE_RANK[req.role] >= 2 ? db.prepare('SELECT a.*, u.name user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.team_id=? ORDER BY ts DESC LIMIT 50').all(req.teamId) : [],
  });
});
app.put('/api/team', auth('admin'), (req, res) => { db.prepare('UPDATE teams SET name=? WHERE id=?').run(String(req.body.name || '').slice(0, 80) || req.team.name, req.teamId); res.json({ ok: true }); });
app.post('/api/team/invite', auth('admin'), wrap(async (req, res) => {
  const { email, role = 'member' } = req.body;
  if (!/^\S+@\S+\.\S+$/.test(email || '')) fail(400, 'Valid email required');
  if (!['viewer', 'member', 'admin'].includes(role)) fail(400, 'Invalid role');
  const existing = db.prepare('SELECT id FROM users WHERE email=?').get(email.toLowerCase());
  if (existing) {
    db.prepare('INSERT OR IGNORE INTO team_members VALUES(?,?,?)').run(req.teamId, existing.id, role);
    audit(req.teamId, req.user.id, 'team.add', email);
    return res.json({ added: true });
  }
  const token = crypto.randomBytes(18).toString('hex');
  db.prepare('INSERT INTO invites VALUES(?,?,?,?,?)').run(token, req.teamId, email.toLowerCase(), role, now());
  const link = `${config.baseUrl}/#/register?invite=${token}&email=${encodeURIComponent(email)}`;
  const nodemailer = require('nodemailer');
  const t = config.smtp ? nodemailer.createTransport(config.smtp) : nodemailer.createTransport({ jsonTransport: true });
  t.sendMail({ from: config.mailFrom, to: email, subject: `${req.user.name} invited you to ${req.team.name} on PulseGuard`, text: `Join here: ${link}` }).catch(() => {});
  audit(req.teamId, req.user.id, 'team.invite', email);
  res.json({ invited: true, link });
}));
app.put('/api/team/members/:uid', auth('admin'), (req, res) => {
  if (!['viewer', 'member', 'admin'].includes(req.body.role)) fail(400, 'Invalid role');
  const t = db.prepare('SELECT role FROM team_members WHERE team_id=? AND user_id=?').get(req.teamId, req.params.uid);
  if (!t || t.role === 'owner') fail(400, 'Cannot change owner role');
  db.prepare('UPDATE team_members SET role=? WHERE team_id=? AND user_id=?').run(req.body.role, req.teamId, req.params.uid); res.json({ ok: true });
});
app.delete('/api/team/members/:uid', auth('admin'), (req, res) => {
  const t = db.prepare('SELECT role FROM team_members WHERE team_id=? AND user_id=?').get(req.teamId, req.params.uid);
  if (!t || t.role === 'owner') fail(400, 'Cannot remove the owner');
  db.prepare('DELETE FROM team_members WHERE team_id=? AND user_id=?').run(req.teamId, req.params.uid); res.json({ ok: true });
});
app.delete('/api/team/invites/:token', auth('admin'), (req, res) => { db.prepare('DELETE FROM invites WHERE token=? AND team_id=?').run(req.params.token, req.teamId); res.json({ ok: true }); });

// ---------- status pages ----------
app.get('/api/status-pages', auth(), (req, res) => res.json(db.prepare('SELECT * FROM status_pages WHERE team_id=?').all(req.teamId).map(p => ({ ...p, monitor_ids: JSON.parse(p.monitor_ids || '[]'), url: `${config.baseUrl}/status/${p.slug}` }))));
function spBody(b) {
  const slug = String(b.slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (slug.length < 3) fail(400, 'Slug must be at least 3 characters');
  return { slug, title: b.title || 'Service Status', description: b.description || '', monitor_ids: JSON.stringify((b.monitor_ids || []).map(Number)), accent: /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : '#6366f1' };
}
app.post('/api/status-pages', auth('admin'), (req, res) => {
  const p = spBody(req.body);
  if (db.prepare('SELECT 1 FROM status_pages WHERE slug=?').get(p.slug)) fail(409, 'Slug is taken');
  const r = db.prepare('INSERT INTO status_pages(team_id,slug,title,description,monitor_ids,accent,created_at) VALUES(?,?,?,?,?,?,?)').run(req.teamId, p.slug, p.title, p.description, p.monitor_ids, p.accent, now());
  res.json({ id: r.lastInsertRowid });
});
app.put('/api/status-pages/:id', auth('admin'), (req, res) => {
  const p = spBody(req.body);
  if (db.prepare('SELECT 1 FROM status_pages WHERE slug=? AND id<>?').get(p.slug, req.params.id)) fail(409, 'Slug is taken');
  db.prepare('UPDATE status_pages SET slug=?,title=?,description=?,monitor_ids=?,accent=? WHERE id=? AND team_id=?').run(p.slug, p.title, p.description, p.monitor_ids, p.accent, req.params.id, req.teamId);
  res.json({ ok: true });
});
app.delete('/api/status-pages/:id', auth('admin'), (req, res) => { db.prepare('DELETE FROM status_pages WHERE id=? AND team_id=?').run(req.params.id, req.teamId); res.json({ ok: true }); });
app.get('/api/public/status/:slug', (req, res) => {
  const p = db.prepare('SELECT * FROM status_pages WHERE slug=?').get(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Status page not found' });
  const ids = JSON.parse(p.monitor_ids || '[]');
  const mons = ids.length ? db.prepare(`SELECT id,name,type,status,paused,last_checked FROM monitors WHERE team_id=? AND id IN (${ids.map(() => '?').join(',')})`).all(p.team_id, ...ids) : [];
  const out = mons.map(m => ({
    name: m.name, type: m.type, status: m.paused ? 'paused' : m.status, last_checked: m.last_checked,
    uptime90: db.prepare('SELECT AVG(ok)*100 u FROM checks WHERE monitor_id=? AND ts>?').get(m.id, now() - 90 * 86400e3).u,
    days: db.prepare('SELECT (ts/86400000)*86400000 d, AVG(ok)*100 up FROM checks WHERE monitor_id=? AND ts>? GROUP BY ts/86400000').all(m.id, now() - 90 * 86400e3),
  }));
  const incidents = ids.length ? db.prepare(`SELECT i.kind,i.started_at,i.resolved_at,i.cause,m.name monitor FROM incidents i JOIN monitors m ON m.id=i.monitor_id WHERE i.team_id=? AND i.kind='down' AND i.monitor_id IN (${ids.map(() => '?').join(',')}) ORDER BY started_at DESC LIMIT 20`).all(p.team_id, ...ids) : [];
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ title: p.title, description: p.description, accent: p.accent, monitors: out, incidents: incidents.map(i => ({ ...i, cause: undefined })) });
});
app.get('/status/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'status.html')));
app.get('/health', (req, res) => res.json({ ok: true, ts: now() }));

// no-cache: browsers re-check files on every load, so an update is never hidden behind an old copy
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (!(err instanceof HttpError)) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Internal server error' });
});

if (require.main === module) {
  app.listen(config.port, () => { console.log(`PulseGuard running at ${config.baseUrl}`); startScheduler(); });
}
module.exports = app;
