// Checker engine + scheduler: HTTP/API, keyword, SSL, DNS, TCP + response-change detection
const tls = require('tls');
const net = require('net');
const dns = require('dns').promises;
const crypto = require('crypto');
const { db, decrypt, encrypt, now, PLANS, config } = require('./core');
const { dispatch, broadcast } = require('./alerts');

const VOLATILE_HEADERS = new Set(['date', 'age', 'expires', 'set-cookie', 'etag', 'last-modified', 'x-request-id', 'x-amzn-requestid', 'x-amz-cf-id', 'cf-ray', 'x-trace-id', 'traceparent', 'x-runtime', 'server-timing', 'x-cache', 'x-served-by', 'x-timer', 'report-to', 'nel', 'content-length', 'via', 'x-amzn-trace-id', 'x-response-time', 'alt-svc', 'cf-cache-status']);
const MAX_BODY = 2 * 1024 * 1024;

function statusMatches(code, spec) {
  return String(spec || '200-399').split(',').map(s => s.trim()).filter(Boolean).some(p => {
    if (/^\dxx$/i.test(p)) return Math.floor(code / 100) === +p[0];
    const m = p.match(/^(\d{3})\s*-\s*(\d{3})$/); if (m) return code >= +m[1] && code <= +m[2];
    return code === +p;
  });
}

/** Build the outgoing request from monitor + decrypted request config */
function buildRequest(m) {
  const rq = decrypt(m.request_enc, {}) || {};
  const url = new URL(m.url);
  (rq.query || []).filter(q => q.key).forEach(q => url.searchParams.append(q.key, q.value ?? ''));
  const headers = {};
  (rq.headers || []).filter(h => h.key).forEach(h => { headers[h.key] = h.value ?? ''; });
  const cookies = (rq.cookies || []).filter(c => c.key).map(c => `${c.key}=${c.value ?? ''}`);
  if (cookies.length) headers['Cookie'] = cookies.join('; ');
  const a = rq.auth || {};
  if (a.type === 'basic') headers['Authorization'] = 'Basic ' + Buffer.from(`${a.username || ''}:${a.password || ''}`).toString('base64');
  else if (a.type === 'bearer') headers['Authorization'] = 'Bearer ' + (a.token || '');
  else if (a.type === 'apikey' && a.key) { if (a.in === 'query') url.searchParams.set(a.key, a.value || ''); else headers[a.key] = a.value || ''; }
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'user-agent')) headers['User-Agent'] = 'PulseGuard-Monitor/1.0 (+uptime)';
  let body;
  const method = (m.method || 'GET').toUpperCase();
  if (rq.body && rq.body.type !== 'none' && rq.body.content && !['GET', 'HEAD'].includes(method)) {
    body = rq.body.content;
    const hasCT = Object.keys(headers).some(k => k.toLowerCase() === 'content-type');
    if (!hasCT) headers['Content-Type'] = rq.body.type === 'json' ? 'application/json' : rq.body.type === 'form' ? 'application/x-www-form-urlencoded' : 'text/plain';
  }
  return { url: url.toString(), method, headers, body };
}

async function readBody(res) {
  if (!res.body) return '';
  const reader = res.body.getReader(); const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.length; if (size > MAX_BODY) { chunks.push(value.subarray(0, value.length - (size - MAX_BODY))); reader.cancel().catch(() => {}); break; }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
}

async function httpProbe(m) {
  const req = buildRequest(m);
  const t0 = performance.now();
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: m.follow_redirects ? 'follow' : 'manual', signal: AbortSignal.timeout(m.timeout_ms || 15000) });
  const ttfb = Math.round(performance.now() - t0);
  const body = req.method === 'HEAD' ? '' : await readBody(res);
  const ms = Math.round(performance.now() - t0);
  const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
  return { status: res.status, headers, body, ms, ttfb };
}

function sslProbe(host, port = 443, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout }, () => {
      const cert = sock.getPeerCertificate();
      const authorized = sock.authorized; const authErr = sock.authorizationError;
      sock.end();
      if (!cert || !cert.valid_to) return reject(new Error('No certificate presented'));
      const exp = new Date(cert.valid_to).getTime();
      resolve({ expiresAt: exp, daysLeft: Math.floor((exp - Date.now()) / 86400000), issuer: cert.issuer?.O || cert.issuer?.CN || '', subject: cert.subject?.CN || '', authorized, authErr: authErr ? String(authErr) : null, ms: Date.now() - t0 });
    });
    sock.on('error', reject);
    sock.on('timeout', () => { sock.destroy(); reject(new Error('TLS handshake timed out')); });
  });
}

function tcpProbe(host, port, timeout) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const s = net.connect({ host, port, timeout }, () => { s.end(); resolve(Date.now() - t0); });
    s.on('error', reject); s.on('timeout', () => { s.destroy(); reject(new Error('Connection timed out')); });
  });
}

// ---- Response-change detection ----
function stripPaths(obj, paths) {
  for (const p of paths) {
    const parts = p.split('.'); let o = obj;
    for (let i = 0; i < parts.length - 1 && o; i++) o = o[parts[i] === '*' ? 0 : parts[i]];
    if (o && typeof o === 'object') delete o[parts[parts.length - 1]];
  }
  return obj;
}
function jsonDiff(a, b, mode, path = '$', out = []) {
  if (out.length > 50) return out;
  const ta = Array.isArray(a) ? 'array' : a === null ? 'null' : typeof a;
  const tb = Array.isArray(b) ? 'array' : b === null ? 'null' : typeof b;
  if (ta !== tb) { out.push(`~ ${path}: type ${ta} → ${tb}`); return out; }
  if (ta === 'object') {
    for (const k of Object.keys(a)) if (!(k in b)) out.push(`- ${path}.${k} removed`);
    for (const k of Object.keys(b)) {
      if (!(k in a)) out.push(`+ ${path}.${k} added${mode === 'values' ? ' = ' + short(b[k]) : ''}`);
      else jsonDiff(a[k], b[k], mode, `${path}.${k}`, out);
    }
  } else if (ta === 'array') {
    if (mode === 'values' && a.length !== b.length) out.push(`~ ${path}: length ${a.length} → ${b.length}`);
    const n = mode === 'schema' ? Math.min(1, a.length, b.length) : Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) jsonDiff(a[i], b[i], mode, `${path}[${i}]`, out);
  } else if (mode === 'values' && a !== b) out.push(`~ ${path}: ${short(a)} → ${short(b)}`);
  return out;
}
const short = v => { const s = JSON.stringify(v); return s && s.length > 80 ? s.slice(0, 77) + '...' : s; };

function snapshot(m, r) {
  const ignore = (m.ignore_paths || '').split(',').map(s => s.trim()).filter(Boolean);
  const snap = { status: r.status };
  const hdrs = {};
  for (const [k, v] of Object.entries(r.headers)) if (!VOLATILE_HEADERS.has(k) && !ignore.includes(k)) hdrs[k] = v;
  snap.headers = hdrs;
  if (m.compare_mode === 'json') {
    try { snap.json = stripPaths(JSON.parse(r.body), ignore); } catch { snap.jsonError = 'Response is not valid JSON'; }
  }
  if (m.compare_mode === 'text') {
    let text = r.body;
    for (const p of ignore) { try { text = text.replace(new RegExp(p, 'g'), ''); } catch { /* invalid regex */ } }
    snap.textHash = crypto.createHash('sha256').update(text).digest('hex');
    snap.text = text.slice(0, 20000);
  }
  return snap;
}
function compare(m, base, cur) {
  switch (m.compare_mode) {
    case 'status': return base.status !== cur.status ? [`~ status: ${base.status} → ${cur.status}`] : [];
    case 'headers': {
      const d = [];
      for (const k of Object.keys(base.headers)) if (!(k in cur.headers)) d.push(`- header ${k} removed`); else if (base.headers[k] !== cur.headers[k]) d.push(`~ header ${k}: ${base.headers[k]} → ${cur.headers[k]}`);
      for (const k of Object.keys(cur.headers)) if (!(k in base.headers)) d.push(`+ header ${k}: ${cur.headers[k]}`);
      return d;
    }
    case 'json':
      if (cur.jsonError && !base.jsonError) return ['~ body is no longer valid JSON'];
      if (base.jsonError && !cur.jsonError) return ['~ body became valid JSON'];
      if (cur.jsonError) return [];
      return jsonDiff(base.json, cur.json, m.json_compare || 'values');
    case 'text': {
      if (base.textHash === cur.textHash) return [];
      const a = (base.text || '').split('\n'), b = (cur.text || '').split('\n');
      const sa = new Set(a), sb = new Set(b); const d = [];
      b.filter(l => !sa.has(l)).slice(0, 15).forEach(l => d.push('+ ' + l.slice(0, 160)));
      a.filter(l => !sb.has(l)).slice(0, 15).forEach(l => d.push('- ' + l.slice(0, 160)));
      return d.length ? d : ['~ content changed (whitespace/order)'];
    }
  }
  return [];
}

/** Run a single check. Returns a result object; does not persist. */
async function runProbe(m) {
  const r = { ok: false, status_code: null, ms: null, error: null, diff: null, extras: {} };
  try {
    if (m.type === 'ssl') {
      const u = new URL(/^https?:/.test(m.url) ? m.url : 'https://' + m.url);
      const s = await sslProbe(u.hostname, +u.port || m.port || 443, m.timeout_ms);
      r.ms = s.ms; r.extras.ssl = s;
      if (s.daysLeft < 0) r.error = `Certificate expired ${-s.daysLeft} days ago`;
      else if (!s.authorized) r.error = `Certificate not trusted: ${s.authErr}`;
      else if (s.daysLeft <= (m.ssl_warn_days ?? 14)) { r.ok = true; r.warn = `Certificate expires in ${s.daysLeft} days`; }
      else r.ok = true;
    } else if (m.type === 'dns') {
      const host = m.url.replace(/^https?:\/\//, '').split(/[/:]/)[0];
      const t0 = Date.now();
      const recs = await dns.resolve(host, m.dns_record_type || 'A');
      r.ms = Date.now() - t0;
      const flat = recs.map(x => typeof x === 'string' ? x : Array.isArray(x) ? x.join('') : (x.exchange ? `${x.priority} ${x.exchange}` : JSON.stringify(x))).sort();
      r.extras.dns = flat;
      if (m.dns_expected) {
        const exp = m.dns_expected.split(',').map(s => s.trim()).filter(Boolean).sort();
        const missing = exp.filter(e => !flat.includes(e));
        if (missing.length) r.error = `DNS mismatch: expected ${missing.join(', ')}; got ${flat.join(', ')}`; else r.ok = true;
      } else r.ok = true;
      if (m.compare_mode && m.compare_mode !== 'none') {
        const snap = { records: flat }; const base = decrypt(m.baseline_enc);
        if (base && JSON.stringify(base.records) !== JSON.stringify(flat)) r.diff = [`~ ${m.dns_record_type} records: ${base.records.join(', ')} → ${flat.join(', ')}`];
        r.snapshot = snap;
      }
    } else if (m.type === 'tcp') {
      const host = m.url.replace(/^\w+:\/\//, '').split(/[/:]/)[0];
      r.ms = await tcpProbe(host, m.port || 80, m.timeout_ms || 10000); r.ok = true;
    } else {
      const res = await httpProbe(m);
      r.status_code = res.status; r.ms = res.ms; r.extras.ttfb = res.ttfb;
      r.extras.sample = { headers: res.headers, body: res.body.slice(0, 5000) };
      if (!statusMatches(res.status, m.expected_status)) r.error = `Unexpected HTTP status ${res.status} (expected ${m.expected_status || '200-399'})`;
      else if (m.keyword) {
        const found = res.body.includes(m.keyword);
        if (m.keyword_mode === 'absent' ? found : !found) r.error = m.keyword_mode === 'absent' ? `Keyword "${m.keyword}" was found` : `Keyword "${m.keyword}" not found`;
        else r.ok = true;
      } else r.ok = true;
      if (r.ok && m.max_response_ms && res.ms > m.max_response_ms) r.warn = `Slow response: ${res.ms}ms (threshold ${m.max_response_ms}ms)`;
      if (m.compare_mode && m.compare_mode !== 'none' && statusMatches(res.status, m.expected_status)) {
        r.snapshot = snapshot(m, res);
        const base = decrypt(m.baseline_enc);
        if (base) { const d = compare(m, base, r.snapshot); if (d.length) r.diff = d; }
      }
      // Opportunistic SSL tracking for HTTPS monitors (every ~6h)
      if (m.url.startsWith('https://') && (!m.ssl_expires_at || !m._sslCheckedRecently)) {
        const last = sslCache.get(m.id) || 0;
        if (Date.now() - last > 6 * 3600e3) {
          sslCache.set(m.id, Date.now());
          try { const u = new URL(m.url); r.extras.ssl = await sslProbe(u.hostname, +u.port || 443, 8000); } catch { /* ignore */ }
        }
      }
    }
  } catch (e) {
    r.error = e.name === 'TimeoutError' || e.name === 'AbortError' ? `Timed out after ${m.timeout_ms}ms` : (e.cause?.code ? `${e.cause.code}: ${e.cause.message || e.message}` : e.message);
  }
  return r;
}
const sslCache = new Map();

/** Run check, persist result, manage incidents and alerts. */
async function checkMonitor(probeM) {
  const r = await runProbe(probeM);
  const ts = now();
  // Re-read the monitor AFTER the probe: a manual "Check now", the scheduler, pause/resume
  // or an edit may have changed its state while the probe was in flight. Everything below
  // is synchronous (better-sqlite3), so these state transitions can't interleave.
  const fresh = db.prepare('SELECT * FROM monitors WHERE id=?').get(probeM.id);
  if (!fresh) return { ...r, status: 'deleted' };
  const m = { ...fresh, _probeUrl: probeM.url };
  const changed = r.diff ? 1 : 0;
  db.prepare('INSERT INTO checks(monitor_id,ts,ok,status_code,response_ms,error,changed) VALUES(?,?,?,?,?,?,?)')
    .run(m.id, ts, r.ok ? 1 : 0, r.status_code, r.ms, r.error, changed);

  const failCount = r.ok ? 0 : (m.fail_count || 0) + 1;
  let status = m.status;
  const confirm = Math.max(1, m.confirm_after || 1);
  if (m.paused) status = 'paused'; else if (r.ok) status = 'up'; else if (failCount >= confirm) status = 'down';
  const upd = { status, fail_count: failCount, last_checked: ts, next_check: ts + m.interval_sec * 1000, last_response_ms: r.ms, last_error: r.error || r.warn || null };
  if (r.extras.ssl) Object.assign(upd, { ssl_days_left: r.extras.ssl.daysLeft, ssl_expires_at: r.extras.ssl.expiresAt, ssl_issuer: r.extras.ssl.issuer });
  // Baseline: first snapshot becomes baseline; on change we alert then roll baseline forward
  if (r.snapshot && (!m.baseline_enc || r.diff)) upd.baseline_enc = encrypt(r.snapshot);
  const sets = Object.keys(upd).map(k => `${k}=@${k}`).join(',');
  db.prepare(`UPDATE monitors SET ${sets} WHERE id=@id`).run({ ...upd, id: m.id });
  const mon = { ...m, ...upd };

  // Tell live UIs about the new status first, so lists update before the alert toast arrives.
  broadcast(m.team_id, 'check', { monitor_id: m.id, status, ok: r.ok, ms: r.ms, code: r.status_code, error: r.error, ts, changed });

  // State transitions → incidents + alerts. Decided from the open-incident table, not the
  // previous status, so one outage = one incident even across pause/resume or parallel checks.
  const target = displayTarget({ ...m, url: m._probeUrl || m.url });
  // Certificate monitors file their failures as 'ssl' incidents (expired, self-signed, wrong host…)
  const outageKind = m.type === 'ssl' ? 'ssl' : 'down';
  const openDown = db.prepare("SELECT * FROM incidents WHERE monitor_id=? AND kind=? AND resolved_at IS NULL AND cause NOT LIKE 'Certificate expires in%' ORDER BY started_at").all(m.id, outageKind);
  if (status === 'down' && !openDown.length) {
    const inc = db.prepare('INSERT INTO incidents(monitor_id,team_id,kind,started_at,cause,target) VALUES(?,?,?,?,?,?)').run(m.id, m.team_id, outageKind, ts, r.error, target);
    dispatch(m.team_id, { kind: 'down', monitor: mon, incidentId: inc.lastInsertRowid, title: `${m.name} is DOWN`, body: `Reason: ${r.error}\nTarget: ${target}`, info: { target, reason: r.error, statusCode: r.status_code, responseMs: r.ms, startedAt: ts, checkedAt: ts } }).catch(() => {});
  } else if (status === 'up' && openDown.length) {
    db.prepare(`UPDATE incidents SET resolved_at=? WHERE id IN (${openDown.map(i => i.id).join(',')})`).run(ts);
    const dur = fmtDur(ts - openDown[0].started_at);
    dispatch(m.team_id, { kind: 'up', monitor: mon, incidentId: openDown[openDown.length - 1].id, title: `${m.name} is back UP`, body: `Recovered after ${dur}. Response time ${r.ms}ms.`, info: { target, statusCode: r.status_code, responseMs: r.ms, startedAt: openDown[0].started_at, resolvedAt: ts, duration: dur, reason: openDown[0].cause } }).catch(() => {});
  }
  if (r.diff) {
    const diff = r.diff.join('\n');
    const inc = db.prepare('INSERT INTO incidents(monitor_id,team_id,kind,started_at,resolved_at,cause,details,target) VALUES(?,?,?,?,?,?,?,?)').run(m.id, m.team_id, 'change', ts, ts, `Response ${m.compare_mode} changed (${r.diff.length} difference${r.diff.length > 1 ? 's' : ''})`, diff, target);
    dispatch(m.team_id, { kind: 'change', monitor: mon, incidentId: inc.lastInsertRowid, title: `${m.name}: response changed`, body: `${r.diff.length} change(s) detected in ${m.compare_mode} comparison.`, diff, info: { target, statusCode: r.status_code, responseMs: r.ms, checkedAt: ts, changes: r.diff.length, compareMode: m.compare_mode } }).catch(() => {});
  }
  if (r.warn && r.ok) {
    const kind = r.warn.startsWith('Slow') ? 'slow' : 'ssl';
    const open = db.prepare('SELECT id FROM incidents WHERE monitor_id=? AND kind=? AND resolved_at IS NULL').get(m.id, kind);
    if (!open) {
      const inc = db.prepare('INSERT INTO incidents(monitor_id,team_id,kind,started_at,cause,target) VALUES(?,?,?,?,?,?)').run(m.id, m.team_id, kind, ts, r.warn, target);
      dispatch(m.team_id, { kind, monitor: mon, incidentId: inc.lastInsertRowid, title: `${m.name}: ${kind === 'ssl' ? 'SSL expiring soon' : 'degraded performance'}`, body: r.warn, info: { target, reason: r.warn, statusCode: r.status_code, responseMs: r.ms, checkedAt: ts, threshold: m.max_response_ms, sslDaysLeft: r.extras?.ssl?.daysLeft } }).catch(() => {});
    }
  } else if (r.ok) {
    db.prepare("UPDATE incidents SET resolved_at=? WHERE monitor_id=? AND kind IN ('slow','ssl') AND resolved_at IS NULL").run(ts, m.id);
  }
  return { ...r, status };
}
/** What a user sees as the target: host:port for TCP, the URL otherwise. */
function displayTarget(m) {
  if (m.type !== 'tcp') return m.url;
  const host = String(m.url || '').replace(/^\w+:\/\//, '').split(/[/:]/)[0];
  return `${host}:${m.port || 80}`;
}
function fmtDur(ms) { const s = Math.round(ms / 1000); if (s < 60) return s + 's'; if (s < 3600) return Math.round(s / 60) + 'm'; return (s / 3600).toFixed(1) + 'h'; }

// ---- Scheduler ----
const inFlight = new Set();
const CONCURRENCY = +process.env.CHECK_CONCURRENCY || 25;
function tick() {
  const slots = CONCURRENCY - inFlight.size; if (slots <= 0) return;
  const due = db.prepare('SELECT * FROM monitors WHERE paused=0 AND next_check<=? ORDER BY next_check LIMIT ?').all(now(), slots + inFlight.size);
  for (const m of due) {
    if (inFlight.has(m.id) || inFlight.size >= CONCURRENCY) continue;
    inFlight.add(m.id);
    db.prepare('UPDATE monitors SET next_check=? WHERE id=?').run(now() + m.interval_sec * 1000, m.id); // claim
    checkMonitor(m).catch(e => console.error('check failed', m.id, e)).finally(() => inFlight.delete(m.id));
  }
}
function cleanup() {
  for (const t of db.prepare('SELECT id, plan FROM teams').all()) {
    const days = Math.min((PLANS[t.plan] || PLANS.free).retentionDays, config.retentionDays * 4);
    db.prepare('DELETE FROM checks WHERE ts<? AND monitor_id IN (SELECT id FROM monitors WHERE team_id=?)').run(now() - days * 86400e3, t.id);
  }
  db.prepare('DELETE FROM notifications WHERE ts<?').run(now() - 90 * 86400e3);
  db.prepare('DELETE FROM alert_log WHERE ts<?').run(now() - 30 * 86400e3);
}
function startScheduler() {
  setInterval(tick, 1000).unref?.();
  setInterval(cleanup, 3600e3);
  setTimeout(tick, 500);
  console.log('Scheduler started (concurrency', CONCURRENCY + ')');
}

module.exports = { displayTarget, startScheduler, checkMonitor, runProbe, buildRequest, statusMatches, jsonDiff };
