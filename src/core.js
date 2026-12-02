// Core: config, database, encryption, plans
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

// Load settings from .env (SMTP etc.) if present. Real environment variables win.
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env file */ }

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function persistentSecret(name, bytes) {
  const envKey = process.env[name];
  if (envKey) return envKey;
  const f = path.join(DATA_DIR, name.toLowerCase() + '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(bytes).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

const config = {
  port: +process.env.PORT || 4000,
  baseUrl: process.env.BASE_URL || `http://localhost:${+process.env.PORT || 4000}`,
  jwtSecret: persistentSecret('JWT_SECRET', 48),
  encKey: Buffer.from(persistentSecret('ENCRYPTION_KEY', 32), 'hex'),
  smtp: process.env.SMTP_HOST ? {
    host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  } : null,
  mailFrom: process.env.MAIL_FROM || 'PulseGuard <alerts@pulseguard.local>',
  retentionDays: +process.env.RETENTION_DAYS || 90,
  allowPrivateTargets: process.env.ALLOW_PRIVATE_TARGETS !== 'false',
};

// ---- AES-256-GCM credential encryption ----
function encrypt(obj) {
  if (obj == null) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.encKey, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(str, fallback = null) {
  if (!str) return fallback;
  try {
    const raw = Buffer.from(str.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', config.encKey, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch { return fallback; }
}

// ---- Plans ----
// Self-hosted for personal/team use: every feature is free and unlimited.
// All legacy plan ids (free/pro/business/enterprise) map to the same plan.
const ALL_FEATURES = { id: 'unlimited', name: 'Self-hosted', price: 0, monitors: 100000, minInterval: 10, members: 100000, statusPages: 100000, retentionDays: 365, channels: ['email', 'inapp', 'webhook', 'push', 'slack'], features: ['All features included'] };
const PLANS = { unlimited: ALL_FEATURES, free: ALL_FEATURES, pro: ALL_FEATURES, business: ALL_FEATURES, enterprise: ALL_FEATURES };

// ---- Database ----
const db = new Database(path.join(DATA_DIR, 'pulseguard.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS teams (id INTEGER PRIMARY KEY, name TEXT, plan TEXT DEFAULT 'free', plan_renews_at INTEGER, owner_id INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS team_members (team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, role TEXT, PRIMARY KEY(team_id, user_id));
CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, email TEXT, role TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS monitors (
  id INTEGER PRIMARY KEY, team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, name TEXT, type TEXT, url TEXT, method TEXT DEFAULT 'GET',
  request_enc TEXT, interval_sec INTEGER DEFAULT 300, timeout_ms INTEGER DEFAULT 15000, expected_status TEXT DEFAULT '200-399',
  keyword TEXT, keyword_mode TEXT DEFAULT 'contains', compare_mode TEXT DEFAULT 'none', ignore_paths TEXT, json_compare TEXT DEFAULT 'values',
  dns_record_type TEXT DEFAULT 'A', dns_expected TEXT, port INTEGER, ssl_warn_days INTEGER DEFAULT 14, max_response_ms INTEGER,
  confirm_after INTEGER DEFAULT 1, follow_redirects INTEGER DEFAULT 1, alert_channel_ids TEXT, sla_target REAL DEFAULT 99.9, tags TEXT,
  paused INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', fail_count INTEGER DEFAULT 0, last_checked INTEGER, next_check INTEGER DEFAULT 0,
  last_response_ms INTEGER, last_error TEXT, ssl_days_left INTEGER, ssl_expires_at INTEGER, ssl_issuer TEXT,
  baseline_enc TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS checks (id INTEGER PRIMARY KEY, monitor_id INTEGER REFERENCES monitors(id) ON DELETE CASCADE, ts INTEGER, ok INTEGER, status_code INTEGER, response_ms INTEGER, error TEXT, changed INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_checks_mon_ts ON checks(monitor_id, ts);
CREATE TABLE IF NOT EXISTS incidents (id INTEGER PRIMARY KEY, monitor_id INTEGER REFERENCES monitors(id) ON DELETE CASCADE, team_id INTEGER, kind TEXT, started_at INTEGER, resolved_at INTEGER, cause TEXT, details TEXT, acknowledged_by INTEGER);
CREATE INDEX IF NOT EXISTS idx_inc_team ON incidents(team_id, started_at);
CREATE TABLE IF NOT EXISTS alert_channels (id INTEGER PRIMARY KEY, team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, type TEXT, name TEXT, config_enc TEXT, enabled INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY, team_id INTEGER, monitor_id INTEGER, level TEXT, title TEXT, body TEXT, read INTEGER DEFAULT 0, ts INTEGER);
CREATE INDEX IF NOT EXISTS idx_notif_team ON notifications(team_id, ts);
CREATE TABLE IF NOT EXISTS status_pages (id INTEGER PRIMARY KEY, team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, slug TEXT UNIQUE, title TEXT, description TEXT, monitor_ids TEXT, accent TEXT DEFAULT '#6366f1', created_at INTEGER);
CREATE TABLE IF NOT EXISTS push_subs (id INTEGER PRIMARY KEY, user_id INTEGER, team_id INTEGER, endpoint TEXT UNIQUE, keys TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS alert_log (id INTEGER PRIMARY KEY, team_id INTEGER, channel_id INTEGER, channel_type TEXT, event TEXT, ok INTEGER, error TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY, team_id INTEGER, user_id INTEGER, action TEXT, detail TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`);
// ---- Migrations ----
// Incidents remember the URL that was actually checked, so editing a monitor doesn't rewrite history.
if (!db.prepare('PRAGMA table_info(incidents)').all().some(c => c.name === 'target')) {
  db.exec('ALTER TABLE incidents ADD COLUMN target TEXT');
}
// Who closed an incident by hand (NULL + resolved_at = auto-resolved when the monitor recovered)
if (!db.prepare('PRAGMA table_info(incidents)').all().some(c => c.name === 'resolved_by')) {
  db.exec('ALTER TABLE incidents ADD COLUMN resolved_by INTEGER');
}
// Everything is free in this self-hosted build: move every workspace onto the single plan.
db.prepare("UPDATE teams SET plan='unlimited', plan_renews_at=NULL WHERE plan IS NOT 'unlimited'").run();

function kvGet(k) { const r = db.prepare('SELECT v FROM kv WHERE k=?').get(k); return r ? JSON.parse(r.v) : null; }
function kvSet(k, v) { db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v)); }

const now = () => Date.now();
function audit(teamId, userId, action, detail) { db.prepare('INSERT INTO audit_log(team_id,user_id,action,detail,ts) VALUES(?,?,?,?,?)').run(teamId, userId, action, detail ? String(detail).slice(0, 500) : null, now()); }

module.exports = { db, config, encrypt, decrypt, PLANS, kvGet, kvSet, now, audit, DATA_DIR };
