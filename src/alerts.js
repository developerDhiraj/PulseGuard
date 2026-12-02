// Alerts: in-app (SSE), email, webhook, Slack, Web Push — with retry and delivery log
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const webpush = require('web-push');
const { db, config, decrypt, kvGet, kvSet, now } = require('./core');

// ---- Real-time hub (Server-Sent Events) ----
const clients = new Map(); // teamId -> Set(res)
function subscribe(teamId, res) {
  if (!clients.has(teamId)) clients.set(teamId, new Set());
  clients.get(teamId).add(res);
  return () => clients.get(teamId)?.delete(res);
}
function broadcast(teamId, event, data) {
  const set = clients.get(teamId); if (!set) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) { try { res.write(msg); } catch { /* closed */ } }
}

// ---- Web Push (VAPID keys persisted) ----
let vapid = kvGet('vapid');
if (!vapid) { vapid = webpush.generateVAPIDKeys(); kvSet('vapid', vapid); }
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@pulseguard.local', vapid.publicKey, vapid.privateKey);

// ---- Email ----
// Without SMTP there is no way to deliver mail: fail loudly instead of pretending ("Delivered").
const transporter = config.smtp ? nodemailer.createTransport(config.smtp) : null;
class PermanentError extends Error {} // not worth retrying (misconfiguration, rejected address)
if (transporter && !config.smtp.auth) console.warn(`SMTP ${config.smtp.host} has no SMTP_USER/SMTP_PASS set: most providers will refuse to send. Fill them in .env`);
if (transporter) transporter.verify().then(() => console.log(`SMTP ${config.smtp.auth ? 'login OK' : 'reachable (no login)'}: ${config.smtp.host}:${config.smtp.port}`), e => console.error(`SMTP NOT working (${config.smtp.host}:${config.smtp.port}): ${e.message}`));
else console.warn('SMTP not configured: email alerts will be logged as Failed. Set SMTP_HOST/SMTP_USER/SMTP_PASS in .env');

const COLORS = { down: '#ef4444', up: '#22c55e', change: '#f59e0b', ssl: '#f59e0b', slow: '#f59e0b', test: '#6366f1' };

// ---- Email content: a clear subject, a plain-English explanation and a details table ----
const TYPE_NAMES = { http: 'Website (HTTP)', api: 'API endpoint', keyword: 'Keyword check', ssl: 'SSL certificate', dns: 'DNS record', tcp: 'TCP port' };
const fmtTime = t => t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }) : '';

/** Everything an alert email says, per event type. Shared by the HTML and plain-text versions. */
function emailContent(ev) {
  const m = ev.monitor || {}; const i = ev.info || {};
  const name = m.name || 'Monitor';
  const target = i.target || m.url || '';
  const status = i.statusCode ? `HTTP ${i.statusCode}` : null;
  const resp = i.responseMs != null ? `${i.responseMs} ms` : null;
  const base = [['Monitor', name], ['Type', TYPE_NAMES[m.type] || m.type], ['Target', target]];
  switch (ev.kind) {
    case 'down': return {
      subject: `[DOWN] ${name} is not responding`, label: 'Service down', color: '#dc2626',
      headline: `${name} is down`,
      summary: `PulseGuard detected that ${name} is not working as expected. The latest check against ${target} failed. An incident has been opened, and you will receive another email as soon as the service recovers.`,
      rows: [...base, ['Status', 'DOWN'], ['Reason', i.reason || ev.body], ['Response', status], ['Response time', resp], ['Detected at', fmtTime(i.startedAt || ev.ts)], ['Incident', ev.incidentId ? `#${ev.incidentId}` : null]],
      next: ['Check that the service or server is running and reachable.', 'Review recent deployments, configuration or certificate changes.', 'Acknowledge the incident in PulseGuard so your team knows it is being handled.'],
    };
    case 'up': return {
      subject: `[RESOLVED] ${name} is back up${i.duration ? ` after ${i.duration}` : ''}`, label: 'Service recovered', color: '#16a34a',
      headline: `${name} is back up`,
      summary: `Good news: ${name} is responding normally again. The outage lasted ${i.duration || 'a short time'}, and the incident has been resolved automatically.`,
      rows: [...base, ['Status', 'UP'], ['Downtime', i.duration], ['Down since', fmtTime(i.startedAt)], ['Recovered at', fmtTime(i.resolvedAt || ev.ts)], ['Original cause', i.reason], ['Response', status], ['Response time', resp], ['Incident', ev.incidentId ? `#${ev.incidentId} (resolved)` : null]],
      next: ['No action is needed. You may want to review the cause above to prevent it from happening again.'],
    };
    case 'change': return {
      subject: `[CHANGED] ${name}: response content changed`, label: 'Response changed', color: '#d97706',
      headline: `The response from ${name} has changed`,
      summary: `PulseGuard noticed ${i.changes || 'some'} difference${i.changes === 1 ? '' : 's'} between the latest response and the saved baseline (${i.compareMode || 'content'} comparison). The new response is now the baseline. The exact changes are listed below.`,
      rows: [...base, ['Changes found', i.changes], ['Comparison', i.compareMode], ['Response', status], ['Response time', resp], ['Detected at', fmtTime(i.checkedAt || ev.ts)], ['Incident', ev.incidentId ? `#${ev.incidentId}` : null]],
      next: ['Confirm the change was expected (for example, a planned release).', 'If it was not expected, investigate the service before your users notice.'],
    };
    case 'ssl': return {
      subject: `[SSL WARNING] ${name}: certificate needs attention`, label: 'SSL certificate warning', color: '#d97706',
      headline: `SSL certificate for ${name} needs attention`,
      summary: `${i.reason || ev.body}. If the certificate expires, visitors will see security warnings and API clients may refuse to connect.`,
      rows: [...base, ['Issue', i.reason || ev.body], ['Days left', i.sslDaysLeft], ['Detected at', fmtTime(i.checkedAt || ev.ts)], ['Incident', ev.incidentId ? `#${ev.incidentId}` : null]],
      next: ['Renew or replace the certificate before it expires.', 'Make sure automatic renewal (for example, Let’s Encrypt) is working.'],
    };
    case 'slow': return {
      subject: `[SLOW] ${name} is responding slowly`, label: 'Degraded performance', color: '#d97706',
      headline: `${name} is responding slowly`,
      summary: `${name} is up, but it took longer to respond than your configured threshold. Users may notice slow page loads or timeouts.`,
      rows: [...base, ['Response time', resp], ['Threshold', i.threshold ? `${i.threshold} ms` : null], ['Response', status], ['Detected at', fmtTime(i.checkedAt || ev.ts)], ['Incident', ev.incidentId ? `#${ev.incidentId}` : null]],
      next: ['Check server load, database performance and recent changes.'],
    };
    default: return {
      subject: `[TEST] PulseGuard email alerts are working`, label: 'Test notification', color: '#4f46e5',
      headline: 'Your email alerts are set up correctly',
      summary: `${ev.body} You will receive emails like this when a monitor goes down, recovers, changes, or has a certificate or performance problem.`,
      rows: [['Channel', 'Email'], ['Sent at', fmtTime(ev.ts)]],
      next: [],
    };
  }
}

function emailHtml(ev, c = emailContent(ev)) {
  const rows = c.rows.filter(([, v]) => v != null && v !== '');
  const link = ev.monitor?.id ? `${config.baseUrl}/#/monitors/${ev.monitor.id}` : `${config.baseUrl}/#/`;
  const cell = 'padding:10px 14px;border-bottom:1px solid #eef0f3;font-size:14px;vertical-align:top';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f5f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#111827">
 <tr><td style="padding:18px 28px;border-bottom:1px solid #eef0f3;font-size:15px;font-weight:700;color:#4f46e5">PulseGuard <span style="color:#9ca3af;font-weight:500">· Monitoring alert</span></td></tr>
 <tr><td style="background:${c.color};padding:22px 28px;color:#ffffff">
   <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.9;font-weight:600">${esc(c.label)}</div>
   <div style="font-size:22px;font-weight:700;margin-top:4px">${esc(c.headline)}</div></td></tr>
 <tr><td style="padding:24px 28px 8px;font-size:15px;line-height:1.6;color:#374151">${esc(c.summary)}</td></tr>
 ${rows.length ? `<tr><td style="padding:12px 28px">
   <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eef0f3;border-radius:8px;border-collapse:separate">
   ${rows.map(([k, v]) => `<tr><td style="${cell};width:34%;color:#6b7280;font-weight:600;background:#fafbfc">${esc(k)}</td><td style="${cell};word-break:break-word">${k === 'Status' ? `<b style="color:${c.color}">${esc(v)}</b>` : esc(v)}</td></tr>`).join('')}
   </table></td></tr>` : ''}
 ${ev.diff ? `<tr><td style="padding:12px 28px"><div style="font-size:13px;font-weight:600;color:#374151;margin-bottom:6px">What changed</div>
   <pre style="margin:0;background:#f6f7f9;border:1px solid #eef0f3;padding:12px 14px;border-radius:8px;white-space:pre-wrap;font-size:12px;line-height:1.5;font-family:Consolas,Menlo,monospace;color:#1f2937">${esc(ev.diff.slice(0, 6000))}</pre></td></tr>` : ''}
 ${c.next.length ? `<tr><td style="padding:12px 28px"><div style="font-size:13px;font-weight:600;color:#374151;margin-bottom:6px">Recommended next steps</div>
   <ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.7;color:#374151">${c.next.map(n => `<li>${esc(n)}</li>`).join('')}</ul></td></tr>` : ''}
 <tr><td style="padding:20px 28px 28px"><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px">${ev.monitor ? 'View monitor' : 'Open PulseGuard'}</a></td></tr>
 <tr><td style="padding:16px 28px;background:#fafbfc;border-top:1px solid #eef0f3;font-size:12px;line-height:1.6;color:#9ca3af">
   You are receiving this because this address is set up as an alert channel in PulseGuard. To change who gets alerts, go to Alerts in PulseGuard.<br>Sent ${esc(fmtTime(ev.ts))}</td></tr>
</table></td></tr></table></body></html>`;
}

function emailText(ev, c = emailContent(ev)) {
  const rows = c.rows.filter(([, v]) => v != null && v !== '');
  const link = ev.monitor?.id ? `${config.baseUrl}/#/monitors/${ev.monitor.id}` : config.baseUrl;
  return [`${c.label.toUpperCase()}: ${c.headline}`, '', c.summary, '', ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(ev.diff ? ['', 'What changed:', ev.diff.slice(0, 6000)] : []),
    ...(c.next.length ? ['', 'Recommended next steps:', ...c.next.map(n => `- ${n}`)] : []),
    '', `View in PulseGuard: ${link}`, '', '— PulseGuard monitoring'].join('\n');
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

async function withRetry(fn, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { err = e; if (e instanceof PermanentError) throw e;await new Promise(r => setTimeout(r, 500 * 2 ** i)); }
  }
  throw err;
}

async function sendToChannel(ch, ev, recipients) {
  const cfg = decrypt(ch.config_enc, {});
  const payload = {
    event: ev.kind, title: ev.title, message: ev.body, timestamp: new Date(ev.ts).toISOString(),
    monitor: ev.monitor ? { id: ev.monitor.id, name: ev.monitor.name, url: ev.monitor.url, type: ev.monitor.type, status: ev.monitor.status } : null,
    incident_id: ev.incidentId || null, diff: ev.diff || null,
  };
  switch (ch.type) {
    case 'email': {
      const to = recipients || emailList(cfg);
      if (!to.length) throw new PermanentError('No recipients');
      if (!transporter) throw new PermanentError('SMTP is not configured on the server (set SMTP_HOST, SMTP_USER, SMTP_PASS in .env), so no email was sent');
      let info;
      try { info = await transporter.sendMail({ from: config.mailFrom, to, subject: emailContent(ev).subject, text: emailText(ev), html: emailHtml(ev) }); }
      catch (e) { if (e.code === 'EAUTH' || e.responseCode >= 500) throw new PermanentError(`SMTP error: ${e.message}`); throw new Error(`SMTP error: ${e.message}`); }
      if (info.rejected?.length) throw new PermanentError(`SMTP server rejected: ${info.rejected.join(', ')}`);
      return;
    }
    case 'webhook': {
      const body = JSON.stringify(payload);
      const headers = { 'Content-Type': 'application/json', 'User-Agent': 'PulseGuard-Webhook/1.0' };
      if (cfg.secret) headers['X-PulseGuard-Signature'] = 'sha256=' + crypto.createHmac('sha256', cfg.secret).update(body).digest('hex');
      const r = await fetch(cfg.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('Webhook HTTP ' + r.status);
      return;
    }
    case 'slack': {
      const emoji = { down: ':red_circle:', up: ':large_green_circle:', change: ':large_yellow_circle:', ssl: ':lock:', slow: ':snail:', test: ':bell:' }[ev.kind] || ':bell:';
      const r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ text: `${emoji} *${ev.title}*\n${ev.body}${ev.diff ? '\n```' + ev.diff.slice(0, 2500) + '```' : ''}` }) });
      if (!r.ok) throw new Error('Slack HTTP ' + r.status);
      return;
    }
    case 'push': {
      const subs = db.prepare('SELECT * FROM push_subs WHERE team_id=?').all(ch.team_id);
      const data = JSON.stringify({ title: ev.title, body: ev.body, url: ev.monitor ? `/#/monitors/${ev.monitor.id}` : '/' });
      await Promise.all(subs.map(s => webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, data).catch(e => {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE id=?').run(s.id);
      })));
      return;
    }
  }
}

/** Dispatch an event to in-app + all configured channels for the team (or monitor-specific channels). */
async function dispatch(teamId, ev) {
  ev.ts = ev.ts || now();
  const level = ev.kind === 'down' ? 'critical' : ev.kind === 'up' ? 'success' : 'warning';
  const info = db.prepare('INSERT INTO notifications(team_id,monitor_id,level,title,body,ts) VALUES(?,?,?,?,?,?)')
    .run(teamId, ev.monitor?.id || null, level, ev.title, ev.body, ev.ts);
  broadcast(teamId, 'notification', { id: info.lastInsertRowid, level, title: ev.title, body: ev.body, monitor_id: ev.monitor?.id, ts: ev.ts });

  let channels = db.prepare('SELECT * FROM alert_channels WHERE team_id=? AND enabled=1').all(teamId);
  if (!ev.onlyChannel) {
    const ids = ev.monitor?.alert_channel_ids ? JSON.parse(ev.monitor.alert_channel_ids) : null;
    if (ids && ids.length) channels = channels.filter(c => ids.includes(c.id));
  } else channels = db.prepare('SELECT * FROM alert_channels WHERE id=? AND team_id=?').all(ev.onlyChannel, teamId);

  const results = [];
  const emailed = new Set(); // one email per address per event, even if several channels list it
  for (const ch of channels) {
    let recipients;
    if (ch.type === 'email') {
      recipients = emailList(decrypt(ch.config_enc, {})).filter(a => !emailed.has(a));
      if (!recipients.length && !ev.onlyChannel) { results.push({ channel: ch.id, ok: true, skipped: 'duplicate address' }); continue; }
      recipients.forEach(a => emailed.add(a));
    }
    try {
      await withRetry(() => sendToChannel(ch, ev, recipients));
      db.prepare('INSERT INTO alert_log(team_id,channel_id,channel_type,event,ok,ts) VALUES(?,?,?,?,1,?)').run(teamId, ch.id, ch.type, ev.title, now());
      results.push({ channel: ch.id, ok: true });
    } catch (e) {
      db.prepare('INSERT INTO alert_log(team_id,channel_id,channel_type,event,ok,error,ts) VALUES(?,?,?,?,0,?,?)').run(teamId, ch.id, ch.type, ev.title, String(e.message).slice(0, 300), now());
      results.push({ channel: ch.id, ok: false, error: e.message });
    }
  }
  return results;
}

function emailList(cfg) { return [...new Set((cfg.emails || '').split(/[,;\s]+/).map(e => e.trim().toLowerCase()).filter(Boolean))]; }

module.exports = { emailContent, emailHtml, emailText, subscribe, broadcast, dispatch, vapidPublicKey: vapid.publicKey };
