# PulseGuard: website and API monitoring SaaS

PulseGuard is a self-hosted alternative to UptimeRobot. It runs real checks in the background, detects when responses change, sends alerts, publishes status pages and handles teams and workspaces.

## Quick start
```bash
# Requires Node.js 22+
npm ci --ignore-scripts   # better-sqlite3 ships prebuilt binaries; skips a needless native rebuild
cp .env.example .env      # then fill in SMTP settings for email alerts
npm start                 # http://localhost:4000
```
Open the app and create an account. This is a self-hosted build for personal/team use: every feature is free and unlimited, and there is no billing.

Docker:
```bash
docker build -t pulseguard . && docker run -p 4000:4000 -v pulseguard-data:/data pulseguard
```

## Features
| Area | What it does |
|---|---|
| Monitor types | HTTP(S), API endpoint (GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS), keyword, SSL certificate, DNS (A/AAAA/CNAME/MX/TXT/NS), TCP port |
| cURL import | Paste any `curl …` command. It extracts the URL, method, headers, Bearer/Basic/API-key auth, cookies (`-b` / `Cookie:`), query params, and the body (`-d`, `--data-raw`, `--json`, `--data-urlencode`, `-F`, `-G`) and fills in the form so you can edit it |
| Validation | Accepted status codes (`200-299, 401`, `2xx`), keyword present or absent, slow-response threshold, a down alert only after N consecutive failures |
| Change detection | **JSON** structural diff (values or schema-only, ignores the paths you list), **text** diff (regex ignore list), **headers** (volatile headers are ignored automatically), **status code**, and **DNS records**. The first response becomes the baseline. A change creates an incident, sends an alert with the diff, and makes the new response the baseline |
| SSL | Days left, issuer and trust status. HTTPS monitors also track their certificate every 6 hours |
| Alerts | In-app (real-time via SSE), email (SMTP, HTML template), Web Push (VAPID + service worker), Slack, signed webhooks (`X-PulseGuard-Signature: sha256=HMAC`). Failed sends are retried 3 times and every attempt is recorded in a delivery log |
| Incidents | Down, change, SSL and slow incidents, with acknowledge, resolve, durations and diffs |
| Analytics | Uptime %, average/p50/p95/p99 response time, response-time chart (1h–90d), 90-day uptime bars |
| SLA reports | Per-monitor target, uptime, downtime, remaining error budget, met, at risk or breached. CSV export and print-to-PDF |
| Status pages | Public `/status/<slug>` page with brand colour, 90-day history and incident history |
| Teams | Owner, admin, member and viewer roles (viewers see secrets masked), email invitations, audit log, multiple workspaces |
| Plans | None. Every workspace gets every feature: unlimited monitors, members, status pages and channels, 10-second checks, change detection, CSV export, 1-year history |
| Security | AES-256-GCM encryption for all stored request credentials and channel secrets, bcrypt passwords, HttpOnly SameSite session cookies, rate-limited login, security headers |

## Architecture
- `server.js`: Express REST API and static SPA
- `src/checker.js`: probe engine and scheduler. Every second it picks up monitors that are due, runs up to 25 checks at once, and claims each job first so checks never run twice
- `src/alerts.js`: alert dispatch, SSE hub and Web Push
- `src/core.js`: SQLite schema (WAL mode), encryption, plans and config
- `public/`: vanilla-JS SPA (no build step), `curl-parser.js` (shared by browser and server), `sw.js` (push) and `status.html`

## Going to production
1. Set `BASE_URL`, a stable `ENCRYPTION_KEY` and `JWT_SECRET`, and your SMTP settings (see `.env.example`). If you leave the keys unset, they are generated into `data/`. **Back them up**, because losing `ENCRYPTION_KEY` makes stored credentials unreadable.
2. Run behind HTTPS (Nginx or Caddy). Web Push needs HTTPS.
3. Run it as a single instance, because the scheduler runs inside the process. To scale out, move it to Postgres and a job queue.

## API (session cookie or `Authorization: Bearer <token>`)
`POST /api/auth/register|login` · `GET/POST/PUT/DELETE /api/monitors[/:id]` · `POST /api/monitors/:id/check|pause|reset-baseline` · `POST /api/monitors/test` · `POST /api/curl/parse` · `GET /api/monitors/:id/stats?range=24h` · `GET /api/incidents` · `GET /api/reports/sla[?format=csv]` · `/api/channels` · `/api/status-pages` · `/api/team` · `GET /api/stream` (SSE) · `GET /api/public/status/:slug`
