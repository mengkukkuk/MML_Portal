# MMLPortal — SCADA Stack Deployment Guide

FastAPI backend + React 19 SPA, JWT auth backed by PostgreSQL, deployed on Windows behind IIS.
This file is the **deployment-focused** guide; deeper internals live in
[`MML_DEVELOPMENT.md`](MML_DEVELOPMENT.md). An interactive system workflow ships at
[`workflow.html`](workflow.html) — open it in any browser.

---

## 1. Project structure

```
C:\dev\
├── docs\                          ← documentation: this file (README.md), MML_DEVELOPMENT.md
│                                     (architecture & developer reference), CLAUDE.md / AGENTS.md
│                                     (agent guides), workflow.html + other interactive flow diagrams
├── installer\                      ← Inno Setup offline installer (MMLPortal.iss, scripts\build.ps1, …)
├── verify_prod.ps1                 ← admin script: verifies service + IIS proxy
│
├── scada-mml-backend\              ← FastAPI service (Python 3.14)
│   ├── main.py                     ← app factory: CORS, /health, mounts routers,
│   │                                 init_*_table() on startup, runs on :8088
│   ├── config.py                   ← reads .env (DB, JWT, account, Brevo, SMTP, cookie)
│   ├── db/                         ← psycopg 3 access layer, a package split by domain behind
│   │                                 an `import db` facade (users + readings + tags + panels +
│   │                                 dashboards + datasources + mimic + reports)
│   ├── security.py                 ← scrypt hashing + JWT (access/refresh/reset) + Fernet
│   │                                 encrypt/decrypt for saved datasource passwords
│   ├── auth.py                     ← /api/auth router (login, register, me, refresh,
│   │                                 logout, change-password, forgot-password, reset-password)
│   ├── users.py                    ← /api/users router (admin user CRUD, require_admin)
│   ├── readings.py                 ← /api/readings router (sensor_readings: devices, metrics,
│   │                                 latest, sliding-window series)
│   ├── tags.py                     ← /api/tags router (public.variables_tag: names, dynamic numeric
│   │                                 fields, latest row)
│   ├── schema.py                   ← /api/schema router (generic table/column introspection)
│   ├── panels.py                   ← /api/panels router (Live dashboard CRUD; writes need admin)
│   ├── dashboards.py               ← /api/dashboards router (multi-board Live grid metadata)
│   ├── datasources.py              ← /api/datasources router (saved PostgreSQL connections)
│   ├── mimic.py                    ← /api/mimic router (SCADA mimic layout + symbols)
│   ├── events.py                   ← /api/events router (read-only event log aggregation)
│   ├── alarms.py                   ← /api/alarms router (read-only alarm logs + acknowledgement)
│   ├── cameras.py                  ← /api/cameras router (camera source, defect summaries, NG/OK frames + thumbs)
│   ├── camera_files.py             ← the only reader of CAMERA_IMAGE_ROOT (read-only, traversal-hardened)
│   ├── camera_thumbs.py            ← bounded in-memory JPEG thumbnail cache (Pillow)
│   ├── licensing.py                ← /api/license router + offline Ed25519 license verification
│   ├── verify_license.py           ← CLI license check (used by install.ps1)
│   ├── system.py                   ← /api/system router (admin: DB + credential-encryption status)
│   ├── production_log.py           ← hourly aggregation of cumulative production counters
│   ├── vision_report_engine.py     ← camera-QC (defect) report math
│   ├── reports.py                  ← /api/reports router (OEE / production reporting)
│   ├── report_engine.py            ← report generation state-machine + interval logic
│   ├── mailer.py                   ← Brevo HTTP API → SMTP fallback → log-only delivery
│   ├── seed_users.py               ← idempotent migration + mock-user seed
│   ├── simulate_data.py            ← writes synthetic sensor_readings (5s tick, optional 2h seed)
│   ├── simulate_events.py          ← writes synthetic event_logs for testing
│   ├── install.ps1 / install.bat   ← one-shot interactive installer (self-elevates)
│   ├── uninstall.ps1 / .bat        ← stop + remove the NSSM service
│   ├── nssm.exe                    ← vendored NSSM binary
│   ├── init_db.sql                 ← aspirational multi-schema reference (not loaded today)
│   ├── tests\                      ← pytest suite
│   ├── requirements.txt            ← runtime deps only (this is what the installer bundles)
│   ├── requirements-dev.txt        ← requirements.txt + pytest, for local dev/test
│   ├── .env.example                ← copy to .env and fill JWT_SECRET (+ ENCRYPTION_KEY, Brevo/SMTP)
│   ├── .env                        ← LOCAL SECRETS — do NOT commit
│   ├── logs\                       ← NSSM stdout/stderr (installer creates this)
│   └── venv\                       ← Python 3.14 virtual environment (created by installer)
│
└── scada-frontend\                 ← React 19 + Vite SPA
    ├── package.json                ← react 19, react-router-dom 7, zustand, axios, @mui/material,
    │                                 echarts, echarts-for-react
    ├── vite.config.js              ← dev proxy /api,/ws → 127.0.0.1:8088
    ├── public\
    │   └── web.config              ← IIS rewrite rules (copied into dist on build)
    ├── src\
    │   ├── api\                    ← client.js (axios + auth interceptor), auth.js, users.js,
    │   │                             devices.js, alarms.js, readings.js, tags.js, panels.js,
    │   │                             dashboards.js, datasources.js, mimic.js, events.js, reports.js,
    │   │                             cameras.js, license.js, health.js, schema.js,
    │   │                             latestBatcher.js (many latest reads → one POST /schema/latest/batch)
    │   ├── stores\                 ← Zustand: auth, connection, license, settings, datasourceSelection
    │   ├── i18n\                   ← English / Thai UI strings (useTranslation)
    │   ├── pages\                  ← page components:
    │   │  ├── LoginPage, ResetPasswordPage (public)
    │   │  ├── DevicesPage, AlarmsPage, EventPage, SettingsPage (authenticated)
    │   │  ├── AccountsPage (admin-only; Users / Access network-monitor views)
    │   │  ├── ActivateLicensePage (replaces the shell when the license is missing/blocked)
    │   │  ├── ap/APPage (A&P prototype on fixture data)
    │   │  ├── live/LivePage + multi-page boards, management-block palette/inspector
    │   │  ├── monitor/MonitorPage + mimic editor, camera rail/lightbox, view/ + hooks/
    │   │  ├── reports/ReportPage, ReportBuilderPage
    │   │  └── NotFoundPage
    │   ├── components\             ← shared UI:
    │   │  ├── AppSidebar, ConnectionPill
    │   │  ├── charts/EChart (generic ECharts wrapper)
    │   │  ├── live/LivePanel + options/ (viz-type builders) + polling hooks,
    │   │  │   KpiPanel + blocks/ (management blocks: loss meter, andon, waterfall, …)
    │   │  ├── mimic/symbol library + hooks
    │   │  └── report/report blocks + signal-trend modules
    │   ├── utils\                  ← mathExpr.js (safe transform evaluator),
    │   │                             seriesPalette.js (deterministic colour pick),
    │   │                             alertConditions.js, numberFormat.js
    │   ├── lib\, layouts\          ← utilities, layout wrappers
    │   ├── theme\, styles\         ← MUI theme + global styles
    │   └── router\routes.jsx       ← React Router v7 routes + RequireAuth guard
    └── dist\                       ← PRODUCTION BUILD OUTPUT (deploy this to IIS)
```

`dist\` is the artifact deployed to IIS; everything else under `scada-frontend\` is source.

---

## 2. Required stacks

| Component | Version / Edition | Why it's needed |
|---|---|---|
| **Python** | 3.14.x | Runs the FastAPI backend |
| **Node.js + npm** | Node 20+ / npm 10+ | Builds the React SPA |
| **PostgreSQL** | 18 (`postgresql-x64-18` Windows service) | Stores users, dashboard panels, `sensor_readings`, `variables_tag` |
| **NSSM** | any recent build (`nssm.exe` is vendored at `scada-mml-backend\nssm.exe`) | Runs uvicorn as a Windows service `mml-api` |
| **IIS** | 10+ on Windows Server / Windows 11 Pro | Serves the SPA and reverse-proxies `/api` and `/ws` |
| **IIS — URL Rewrite Module** | 2.x | Required by the `<rewrite>` rules in `web.config` |
| **IIS — Application Request Routing (ARR)** | 3.x | Performs the actual reverse-proxy forwarding to `127.0.0.1:8088` |
| **IIS — WebSocket Protocol feature** | Server Manager → Roles → Web Server → WebSocket Protocol | Lets ARR proxy WebSocket upgrades for `/ws` |
| **Brevo API key** *(recommended)* | any v3 key (`xkeysib-…`) | Password-reset HTTP delivery — **no IP allow-list required** |
| **SMTP relay** *(optional fallback)* | any | Legacy fallback used only when `BREVO_API_KEY` is empty |

`psql` lives at `C:\Program Files\PostgreSQL\18\bin\psql.exe` (not on PATH by default).

---

## 3. Installation — step by step

Open an **elevated PowerShell** for steps that touch services / IIS. Steps marked *(admin)* require it.

### 3.1 Get the source

Place (or clone) both projects under `C:\dev`:

```
C:\dev\scada-mml-backend\
C:\dev\scada-frontend\
```

### 3.2 Database — confirm Postgres running

```powershell
Get-Service postgresql-x64-18    # should be Running
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d postgres -h localhost -c "SELECT version();"
```

### 3.3 Backend — one-shot installer (recommended) — *(admin)*

The installer self-elevates, so right-click → **Run as Administrator** isn't required from a normal shell:

```powershell
cd C:\dev\scada-mml-backend
.\install.ps1                       # default: bind 127.0.0.1:8088 (behind IIS)
# or
.\install.ps1 -BindHost 0.0.0.0     # standalone direct access (no IIS)
.\install.ps1 -Port 9000 -ServiceName mml-api
```

What it does:

1. Checks Python is in PATH.
2. Locates `nssm.exe` (vendored, project dir, or PATH).
3. Creates `venv\` if missing, installs `requirements.txt`.
4. On first run, copies `.env.example` → `.env` and **interactively** prompts for:
   - `JWT_SECRET` (Enter = auto-generate `secrets.token_hex(32)`)
   - `ENCRYPTION_KEY` (Enter = auto-generate a Fernet key; encrypts saved plant passwords at rest)
   - `CORS_ORIGINS` (default `http://localhost:5173`)
5. Creates `scada-mml-backend\logs\` for NSSM stdout/stderr.
6. Runs `seed_users.py` (idempotent, non-fatal if DB isn't reachable yet).
7. Removes any existing `mml-api` service, registers a new one (auto-start, daily log rotation).
8. Starts the service and hits `GET /health` to confirm.

After the installer finishes, log files are at `scada-mml-backend\logs\stdout.log` and `stderr.log`.

To remove the service later (logs and `.env` are left in place):

```powershell
cd C:\dev\scada-mml-backend
.\uninstall.ps1
```

### 3.4 Backend — manual install (alternative) — *(admin)*

If you'd rather not use `install.ps1`:

```powershell
cd C:\dev\scada-mml-backend
py -3.14 -m venv venv
.\venv\Scripts\python.exe -m pip install --upgrade pip
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env         # then edit .env (set JWT_SECRET, optionally ENCRYPTION_KEY)
.\venv\Scripts\python.exe seed_users.py

# Register the NSSM service by hand
nssm install mml-api `
  "C:\dev\scada-mml-backend\venv\Scripts\python.exe" `
  "-m uvicorn main:app --host 127.0.0.1 --port 8088"
nssm set mml-api AppDirectory "C:\dev\scada-mml-backend"
nssm set mml-api AppStdout    "C:\dev\scada-mml-backend\logs\stdout.log"
nssm set mml-api AppStderr    "C:\dev\scada-mml-backend\logs\stderr.log"
New-Item -Force -ItemType Directory C:\dev\scada-mml-backend\logs | Out-Null
Start-Service mml-api
```

Binding to `127.0.0.1` is intentional behind IIS — the service is only reached via the reverse proxy.
Verify: `curl http://127.0.0.1:8088/health` → `{"status":"ok"}` and Swagger at
`http://127.0.0.1:8088/docs`.

`JWT_SECRET` must be set to a real value here — the service refuses to start (fails the health
check above) if it's left blank or at a known placeholder value. There's no interactive prompt
on this manual path, so generate one yourself before starting the service:
`python -c "import secrets; print(secrets.token_hex(32))"`.

### 3.5 (Optional) Keep the demo data flowing

The Live and Trends pages read `public.sensor_readings`. In dev, generate fake data with the
simulator:

```powershell
cd C:\dev\scada-mml-backend
.\venv\Scripts\python.exe simulate_data.py            # forever, 5s tick
.\venv\Scripts\python.exe simulate_data.py --seed     # seed ~2h of history first, then run live
```

In production this is replaced by your real ingest pipeline; the SCADA system writes
`public.variables_tag` directly and the API only reads it.

### 3.6 Frontend — build for production

```powershell
cd C:\dev\scada-frontend
npm install
npm run build           # writes scada-frontend\dist\ (includes web.config)
```
### 3.6a Frontend — install Node.js if bug in `npm install`

```powershell

```powershell
cd scada-frontend
& "C:\Program Files\nodejs\npm.cmd" install
```

Or enable the normal command for the current terminal:

```powershell
$env:Path = "C:\Program Files\nodejs;$env:Path"
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
cd scada-frontend
npm install
```

For local dev instead: `npm run dev` → `http://localhost:5173` (the dev server proxies
`/api` and `/ws` to `127.0.0.1:8088`).

### 3.7 IIS site + reverse proxy — *(admin)*

1. Install **URL Rewrite 2.x** and **Application Request Routing 3.x** (Web Platform Installer or
   standalone MSIs).
2. Add the **WebSocket Protocol** feature: *Server Manager → Add Roles and Features → Web Server →
   WebSocket Protocol* (or `Enable-WindowsOptionalFeature -Online -FeatureName IIS-WebSockets`).
3. **Enable ARR proxy at server level** *(easy to miss)*: IIS Manager → server node →
   *Application Request Routing Cache* → *Server Proxy Settings* → tick **Enable proxy** → Apply.
4. Create an IIS **Site** whose physical path is `C:\dev\scada-frontend\dist`. App pool can be
   **No Managed Code**. Add a binding (e.g. http\:80, or https with a certificate).

The deployed `web.config` (already in `dist\`) does the rewriting:

| Rule | Match | Action |
|---|---|---|
| Proxy `/ws` | `^ws(/.*)?$` | `http://127.0.0.1:8088/ws{R:1}` (ARR auto-detects upgrade) |
| Proxy `/api` | `^api/(.*)$` | `http://127.0.0.1:8088/api/{R:1}` |
| SPA fallback | non-file, non-`/api`, non-`/ws` | rewrite to `index.html` (React Router v7 history) |

It also passes through backend errors (`httpErrors errorMode="PassThrough"`) so the SPA sees real
`401` / `400` bodies, and disables caching on `index.html`.

### 3.8 Verify *(admin)*

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\verify_prod.ps1
```

Output goes to **`C:\dev\verify_prod.log`**. All sections should show `PASS`. See [§5.3](#53-production-verification).

---

## 4. Configuration

All backend settings come from `C:\dev\scada-mml-backend\.env`. Defaults below are what the code
falls back to when a variable is unset; example values are illustrative.

### 4.1 Database

The app uses **two kinds of database**, and the distinction is the reason there is almost
nothing to configure here.

| Key | Default | Example | Purpose |
|---|---|---|---|
| `DB_CONNECT_TIMEOUT` | `5` | `5` | Seconds to wait for a TCP connect to a *plant* database. Keep it small — without it an unreachable host blocks on the OS timeout. |

There is deliberately **no** `DB_HOST` / `DB_NAME` / `DB_USER` / `DB_PASSWORD`. Setting them
has no effect.

#### 4.1.1 App/config database vs plant data

**The app/config database is hardcoded** to `localhost:5432`, database `postgres`, user
`postgres`, password `P@ssw0rd` (`config.py`, `APP_DB_*`). It holds only MMLPortal's own
configuration: users, dashboards, panels, mimic layouts/assets/symbols, report templates and
settings, the saved datasource list, and each user's datasource selection.

It is hardcoded on purpose. Login and every page's chrome depend on it, so putting it on the
same machine as the API means the product **always boots and always logs in** regardless of
what the network is doing. That removes the failure this section used to describe, and the
failover machinery that worked around it (`DB_FALLBACK_*`, `DB_TARGET`,
`POST /api/system/db/failback`) has been removed with it.

> **Secure the local Postgres.** The password is in source control. Restrict `postgres` to
> local connections in `pg_hba.conf` and do not expose port 5432.

**Plant data** — readings, tags, events, alarms, report logs — comes from the rows in the
`datasources` table, managed on the Settings page. Each operator picks one or more in the
**data source selector in the top nav bar**, and every data endpoint answers for that
selection:

- **Live** panels draw one series per selected source, labelled with the source name.
- **Events** and **Alarms** merge rows from all selected sources, each tagged with its origin.
- **Reports** treat a machine as `(source, line, machine)`, so two plants that both have a
  `Line 1 / M01` are never added together.
- **Monitor** (mimic) reads the **first** selected source only — a symbol is one physical
  asset, so fanning it out would draw several plants' numbers onto one piece of equipment.

Monitor camera symbols are the exception: Settings requires one dedicated **Camera source**.
Their identity and defect batches come from that datasource's `cameras` and `camera_defect`
tables by camera code, independently of the top-nav selection. NG images remain filesystem-backed.

Each source is queried concurrently and independently. One unreachable plant costs its
connect timeout and appears as a warning banner on the page; the healthy sources still render.
A user with no explicit selection falls back to the lowest-id saved datasource, so a
single-plant site needs no configuration at all.

Admins can see the app database and the health of every saved datasource at
`GET /api/system/db`.

#### 4.1.2 Migrating an existing install

If your configuration currently lives in a remote database (the old `DB_HOST`), copy it to
localhost once:

```powershell
cd C:\dev\scada-mml-backend
.\venv\Scripts\python.exe migrate_config_to_local.py            # dry run — reports what it would copy
.\venv\Scripts\python.exe migrate_config_to_local.py --apply
```

It reads the source connection from the old `.env` values, copies only the config tables
(never plant data), preserves ids, resets sequences, and registers the remote as a datasource
selected for every user — so the app behaves exactly as it did before the split.

**Back up localhost from day one.** Configuration saved after the cutover exists *only* there.

If the source install had `ENCRYPTION_KEY` set, its `datasources.password` values are copied
byte-for-byte and will only decrypt here if this install's `ENCRYPTION_KEY` matches. The
migration prints a warning listing any datasource it can't decrypt after copying — re-enter
that connection's password from Settings → Data sources.

### 4.2 JWT & secrets at rest

| Key | Default | Purpose |
|---|---|---|
| `JWT_SECRET` | `dev-insecure-change-me` | HMAC signing key. **Required** — the service refuses to start if this is blank, or left at `dev-insecure-change-me` or the `.env.example` placeholder. Generate with `python -c "import secrets;print(secrets.token_hex(32))"`. |
| `ACCESS_EXPIRE_MIN` | `30` | Access-token lifetime (minutes) |
| `REFRESH_EXPIRE_DAYS` | `7` | Refresh-token lifetime (days). Stored as `HttpOnly` cookie. |
| `RESET_EXPIRE_MIN` | `30` | Password-reset-token lifetime (minutes) |
| `ENCRYPTION_KEY` / `ENCRYPTION_KEY_FILE` | *(empty)* | Fernet key that encrypts saved plant-datasource passwords at rest. **Fail-closed:** with no usable key the API refuses to save a non-empty datasource password rather than storing it in cleartext. The offline installer provisions a machine-bound, DPAPI-wrapped key in ProgramData (`ENCRYPTION_KEY_FILE`, authoritative when set) so it survives reinstalls — **back it up**: if it is lost, saved passwords become unreadable (`recovery_required` on `GET /api/system/db`) until an admin re-enters them. Generate with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Setting it encrypts new/changed passwords immediately and sweeps existing plaintext rows into the encrypted form on the next boot; a value without the `fernet$` prefix is always treated as legacy plaintext, so turning this on is never disruptive. |

### 4.3 Account management

| Key | Default | Purpose |
|---|---|---|
| `APP_BASE_URL` | `http://localhost:5173` | Base URL the frontend is served from. Reset-link emails are built as `${APP_BASE_URL}/reset-password?token=…`. **Set this to your real prod URL.** |
| `MIN_PASSWORD_LEN` | `8` | Minimum password length (enforced on register, change-password, reset-password, and admin create-user) |

### 4.4 Password-reset email delivery

`mailer.py` picks the first configured path, in this order:

| Priority | Activated when | Notes |
|---|---|---|
| 1. **Brevo HTTP API** *(recommended)* | `BREVO_API_KEY` is set | No IP allow-list required — survives dynamic ISP IPs. Get a key at *Brevo dashboard → SMTP & API → API Keys*. Token format `xkeysib-…`. |
| 2. **SMTP relay** *(legacy fallback)* | `BREVO_API_KEY` empty AND `SMTP_HOST` set | Standard SMTP. Brevo's SMTP path requires authorizing the host's public IP. |
| 3. **Dev console / log-only** | both empty | Reset link is **logged** to `logs\stdout.log`. Useful for dev / air-gapped environments. |

| Key | Default | Example | Purpose |
|---|---|---|---|
| `BREVO_API_KEY` | *(empty)* | `xkeysib-aaa...zzz` | **Preferred** — Brevo v3 API key for HTTP send |
| `SMTP_HOST` | *(empty)* | `smtp-relay.brevo.com` | SMTP relay hostname (fallback only) |
| `SMTP_PORT` | `587` | `587` (STARTTLS) / `465` (SSL) | SMTP server port |
| `SMTP_USER` | *(empty)* | `ad6e01001@smtp-brevo.com` | SMTP auth username |
| `SMTP_PASS` | *(empty)* | `bskFpl3Jl0dutjj` | SMTP password |
| `SMTP_FROM` | *(falls back to `SMTP_USER`)* | `"MMLPortal <no-reply@yourdomain.com>"` | `From:` header. Quoted display name is fine. |
| `SMTP_SECURITY` | `starttls` | `starttls` / `ssl` / `none` | Connection security |
| `SMTP_TIMEOUT` | `10` | `10` | Socket timeout (seconds) |

**Worked example — Brevo HTTP (recommended):**

```env
BREVO_API_KEY=xkeysib-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
SMTP_FROM="MMLPortal <no-reply@yourdomain.com>"
```

**Worked example — Brevo SMTP fallback:**

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_USER=ad6e01001@smtp-brevo.com
SMTP_PASS=bskFpl3Jl0dutjj
SMTP_FROM="MMLPortal <no-reply@smtp-brevo.com>"
SMTP_SECURITY=starttls
```

After editing `.env`, **restart the service** so the new vars are loaded:
`Restart-Service mml-api` *(admin)*.

### 4.5 CORS + cookie security (read by `main.py` / `auth.py`)

| Key | Default | Purpose |
|---|---|---|
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated list of allowed browser origins. **Must include your production URL** (e.g. `https://scada.example.local`) once deployed — wildcards are not allowed because `allow_credentials=True`. |
| `COOKIE_SECURE` | `false` | When `true`, the refresh-token cookie has `Secure` set (HTTPS only). **Set to `true` in production behind HTTPS.** |

### 4.6 Licensing and camera images

| Key | Default | Purpose |
|---|---|---|
| `LICENSE_FILE_PATH` | `C:\TBCLC\tbclicense.lic` | Where the signed license file is read from and where **Activate** writes it. |
| `LICENSE_WARNING_WINDOW_DAYS` | `14` | Days before expiry that the UI shows an "expiring soon" banner (cosmetic only). |
| `CAMERA_IMAGE_ROOT` | *(empty)* | Root of the vision system's frame folders: `<root>\<camera code>\NG\<date>\defect_<slot>\*.png` and `<root>\<camera code>\OK\<date>\*.png`. Read-only; only the newest date folder is listed. Empty → camera panels show no frames. |

The license is verified **offline** (Ed25519 signature, no license server). States: `valid` → `grace`
(full function, banner shown) → `blocked`. While it is `missing` or `blocked` the SPA shows the
activation page instead of the app; an admin pastes the token or uploads the `.lic` file there
(`POST /api/license/activate` verifies it before writing, so a bad paste never replaces a good license).
`GET /api/license/status` is unauthenticated, like `/health`.

> **Check the license path after an install.** `install.ps1` offers to save a pasted license to
> `C:\ProgramData\MMLPortal\license.lic` (and `.env.example` shows that path commented out), but the
> backend's built-in default is `C:\TBCLC\tbclicense.lic`. Unless `LICENSE_FILE_PATH` is set in `.env`
> to the same path the installer wrote, the service will not see the installer-written license — set
> it explicitly, or activate from the UI instead.

---

## 5. Deployment

### 5.1 Local development

Two (or three) terminals:

```powershell
# Terminal 1 — backend
cd C:\dev\scada-mml-backend
.\venv\Scripts\python.exe main.py       # uvicorn on 0.0.0.0:8088

# Terminal 2 — frontend
cd C:\dev\scada-frontend
npm run dev                              # vite on http://localhost:5173

# Terminal 3 (optional) — fake data so /live and /trends have something to plot
cd C:\dev\scada-mml-backend
.\venv\Scripts\python.exe simulate_data.py --seed
```

Open `http://localhost:5173/login` and sign in with `admin` / `admin123`. Swagger:
`http://localhost:8088/docs`.

### 5.2 Production — single Windows host (NSSM + IIS)

The flow is exactly steps 3.3 and 3.7 above. After both are in place:

1. `Get-Service mml-api` → **Running**.
2. The IIS site responds at its binding URL (e.g. `https://scada.example.local`).
3. Open the binding URL in a browser → login page renders, sign-in works.

To pick up backend code or `.env` changes: `Restart-Service mml-api` *(admin)*.
To redeploy the frontend: `npm run build` then copy `scada-frontend\dist\*` to the IIS site folder.

### 5.3 Production verification

[`C:\dev\verify_prod.ps1`](../verify_prod.ps1) runs the full deployment smoke test (must be elevated):

```powershell
powershell -ExecutionPolicy Bypass -File C:\dev\verify_prod.ps1
type C:\dev\verify_prod.log
```

It checks, in order:

1. NSSM service is **Running** and something is listening on `127.0.0.1:8088`.
2. Direct backend login: `POST http://127.0.0.1:8088/api/auth/login` returns a token.
3. Enumerates **every IIS site**, prints bindings + physical paths, and identifies the one whose
   path contains `scada-frontend`.
4. **ARR proxy enabled** (reads `applicationHost.config`).
5. Login **through the IIS proxy** at the site's URL.
6. **SPA fallback** — `GET <site>/login` returns the `index.html` shell.

All sections should print `PASS` / a non-empty payload. If §4 reports the proxy disabled, re-do
step 3.7 above.

### 5.4 Offline installer (industrial network deployment)

For a plant-floor PC with **no internet access** and no Python/Node/PostgreSQL preinstalled, the
[`installer/`](installer/) directory produces a single double-clickable
`MMLPortalSetup-<version>.exe` (Inno Setup) that provisions everything unattended: a silent
PostgreSQL 18 install, a self-contained Python + backend deps, the built SPA, IIS + ARR
reverse proxy, the `mml-api` NSSM service, and a local hostname binding — no manual steps.

Two variants are built from the same script:

| Variant | File | Size | PostgreSQL |
|---------|------|------|------------|
| **Lite** (default) | `MMLPortalSetup-<version>.exe` | ~25 MB | Not embedded. On a PC without PostgreSQL 18, put `postgresql-18-windows-x64.exe` **in the same folder as the setup** (`build.ps1` copies it into `installer\Output\`). A PC that already runs PostgreSQL 18 needs nothing extra. |
| **Full** (`build.ps1 -Full`) | `MMLPortalSetup-<version>-Full.exe` | ~400 MB | Embedded — single self-contained file. |

PostgreSQL's EDB installer is ~94 % of the full size and is already compressed, so it is the only
thing worth leaving out. To keep the Lite build small, `build.ps1` also trims the bundled Python
(removes `pip` and `__pycache__` — nothing on the target PC calls pip) and leaves `venv`, `logs`,
`tests` and `.claude` out of the backend payload; `tzdata` and Pillow (camera thumbnails) must stay.

**Upgrading or moving an install.** The wizard always shows the install-folder page, pre-filled
with the previous location. Choosing a *different* folder is treated as a move: Setup asks for
confirmation, copies `backend\.env` (database password and login secret, DPAPI-protected) into the
new folder — never overwriting an `.env` already there — and `postinstall.ps1` rebuilds the
`mml-api` service and IIS site from the new path. **The old folder is left in place**; delete it
once the new install works. If the `.env` copy fails, Setup tells you to copy it by hand before
starting MMLPortal (without it the backend falls back to the default DB password and cannot connect).

> **Before deploying: allowlist with the plant's antivirus/EDR.** The installer is not
> code-signed (see the comment in `installer/MMLPortal.iss`) and it bundles several binaries
> that commonly trigger AV/EDR heuristics on first run: `MMLPortalSetup-*.exe` itself, the
> extracted `nssm.exe`, and the bundled `postgresql-18-windows-x64.exe` /
> `rewrite_amd64_en-US.msi` / `requestRouter_amd64.msi` under `{app}\redist\`. On a locked-down
> industrial PC (managed AV, EDR, or AppLocker/WDAC policy) any of these can be silently
> quarantined *after* Setup extracts them but *before* `postinstall.ps1` uses them, causing a
> partial install (e.g. the NSSM service registration fails because `tools\nssm.exe` vanished
> mid-run) with no obvious error dialog. Before running on a production plant PC:
> 1. Get the target PC's AV/EDR to allowlist/exclude `C:\MMLPortal\` (the install directory) and
>    the `MMLPortalSetup-<version>.exe` file itself, or temporarily disable real-time protection
>    for the duration of the install.
> 2. Expect a Windows SmartScreen "Windows protected your PC" prompt on first launch since the
>    `.exe` is unsigned — click **More info → Run anyway**.
> 3. If a step fails partway through, check `C:\ProgramData\MMLPortal\install.log` first — a
>    missing/quarantined file under `{app}\tools\` or `{app}\redist\` is the most likely cause.

**Build once, on a developer machine with internet** (this is never run on the target PC):

```powershell
cd C:\dev
.\installer\scripts\fetch-redist.ps1   # downloads PostgreSQL 18, IIS Rewrite/ARR, Python embeddable
.\installer\scripts\build.ps1          # npm build, assembles self-contained Python, invokes ISCC.exe
# -> installer\Output\MMLPortalSetup-<version>.exe          (Lite, + postgresql-18-windows-x64.exe beside it)
.\installer\scripts\build.ps1 -Full    # -> installer\Output\MMLPortalSetup-<version>-Full.exe (PostgreSQL embedded)
```

**Run on the target PC** (fully offline, needs admin): double-click the `.exe`. The wizard asks for
a local hostname (default `mmlportal.local`), a port (default `80`), and whether to install
PostgreSQL (auto-unchecked if `postgresql-x64-18` is already running; on the Lite build, Next is
blocked if it is checked but `postgresql-18-windows-x64.exe` is not beside the setup). It installs
PostgreSQL if requested, registers the `mml-api` NSSM service, enables the IIS roles + ARR proxy,
creates the IIS site with a host-header binding, and appends the hostname to
`C:\Windows\System32\drivers\etc\hosts`. A full pass/fail summary is written to
`C:\ProgramData\MMLPortal\install.log`.

**LAN caveat**: the installer only configures the server it runs on. Every *other* PC on the local
network that needs to browse to `http://<hostname>/` must get its own `hosts` file entry (pointing
at this server's real LAN IP, not `127.0.0.1`) or a DNS A record — that step is outside the
installer's reach.

#### Access through Radmin VPN

Radmin VPN can provide the network path when the client is not on the server's physical LAN.
Install Radmin VPN on the IIS server and each client, then join every machine to the same Radmin
network. In the examples below, replace `26.45.67.89` with the IIS server's address shown in
Radmin VPN.

On each Windows client, open
`C:\Windows\System32\drivers\etc\hosts` as Administrator and add:

```text
26.45.67.89 mmlportal.local
```

Flush the client's resolver cache and verify that the IIS server is reachable through ports 80 and 443:

```powershell
ipconfig /flushdns
Test-NetConnection 26.45.67.89 -Port 80
Test-NetConnection 26.45.67.89 -Port 443
```

The IIS HTTP and HTTPS bindings must use `mmlportal.local` as the host name and **All Unassigned**
as the IP address. Windows Firewall must permit inbound TCP 80/443 on the Radmin VPN adapter; that
adapter may use the Public firewall profile. Keep the FastAPI/NSSM service bound to
`127.0.0.1:8088`: Radmin clients connect to IIS, and IIS proxies `/api/*` to FastAPI locally.

Configure the deployed `scada-mml-backend\.env` with the browser origins rather than hard-coding
deployment hostnames in `main.py`:

```dotenv
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://mmlportal.local,https://mmlportal.local
APP_BASE_URL=https://mmlportal.local
COOKIE_SECURE=true
```

Then restart the backend service:

```powershell
Restart-Service mml-api
```

The `CORS_ORIGINS` fallback in `main.py` should remain limited to the Vite development origins;
the environment variable overrides it in production. When HTTPS is enabled, its certificate must
contain `mmlportal.local` in the Subject Alternative Name and every Radmin client must trust the
certificate's issuing CA. With `COOKIE_SECURE=true`, authenticated use should go through HTTPS.

#### Public access through a Cloudflare Tunnel

To reach the portal from the internet at `https://mmlportal.eos`, run a Cloudflare Tunnel
(`cloudflared`) on the IIS server. The tunnel only makes **outbound** connections, so no router
port-forward or public IP is needed, and Cloudflare terminates HTTPS for the browser.

```text
Browser → https://mmlportal.eos (Cloudflare) → tunnel → IIS :80 → /api, /ws → FastAPI 127.0.0.1:8088
                                                                 → /*       → dist/ (SPA)
```

Prerequisites:

- `mmlportal.eos` must belong to a DNS zone that is **active on your Cloudflare account**
  (the zone is the `.eos` domain you own; Cloudflare must be its authoritative DNS).
- The IIS site from §3.7 / §5.4 is already working locally (`http://mmlportal.local/`).

1. **Create the tunnel.** Cloudflare dashboard → Zero Trust → Networks → Tunnels →
   *Create a tunnel* → *Cloudflared*. Name it `mml-portal` and copy the token.
2. **Install `cloudflared` as a service** on the IIS server (admin prompt):

   ```powershell
   cloudflared.exe service install <TUNNEL_TOKEN>
   ```

3. **Publish the application** (tunnel → *Published application routes* / *Public Hostname*):

   | Field | Value |
   |---|---|
   | Hostname | `mmlportal.eos` |
   | Service | `http://localhost:80` |
   | Additional settings → HTTP Host Header | `mmlportal.local` |

   The dashboard creates the proxied DNS record `mmlportal.eos` → `<TUNNEL_ID>.cfargotunnel.com`
   for you. If you create it by hand, make it a **proxied CNAME** to that target.

   The IIS site uses a host-header binding for `mmlportal.local`, so IIS would answer a request for
   `mmlportal.eos` with 404. Either set the HTTP Host Header override above (no IIS change), or add
   an extra IIS binding with host name `mmlportal.eos` and drop the override.
4. **Allow the public origin in `scada-mml-backend\.env`**, then `Restart-Service mml-api`:

   ```dotenv
   CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://mmlportal.local,https://mmlportal.local,https://mmlportal.eos
   APP_BASE_URL=https://mmlportal.eos
   COOKIE_SECURE=true
   ```

   `COOKIE_SECURE=true` is correct here: the browser talks HTTPS to Cloudflare. `APP_BASE_URL` is
   used for links in password-reset emails.
5. **Protect it.** The tunnel makes the login page public. Add a Cloudflare **Access** application
   for `mmlportal.eos` (Zero Trust → Access → Applications → Self-hosted) with an allow policy for
   your team (email one-time PIN or SSO), and turn on WAF managed rules plus a rate-limit rule on
   `/api/auth/*`. Do not also forward ports 80/443 from the router to the IIS server.
6. **Verify.**

   ```powershell
   Get-Service cloudflared                      # Running
   curl.exe -I https://mmlportal.eos/           # 200 (or the Access login redirect)
   ```

   Then open `https://mmlportal.eos`, sign in, reload the page (must stay signed in), and confirm
   the Live page receives data (this exercises `/ws`).

The DNS record and the tunnel are independent: a record pointing at a stopped tunnel returns a
Cloudflare 1033/502 error, not a DNS failure. The Radmin VPN path above keeps working in parallel.

#### Public access without Cloudflare (public IP + port forward)

An alternative to the tunnel: publish IIS directly on a public IP with its own domain name and a
free Let's Encrypt certificate. Replace `portal.example.com` below with your real hostname.

> **Security:** this puts the portal login page directly on the internet with no Cloudflare
> Access/WAF in front. Complete the hardening list at the end before opening the ports.

0. **Check the connection supports it.** Compare the WAN IP on the router's status page with what
   `https://ifconfig.me` reports. If they match and are not private, you have a public IP. If the
   router shows `100.64.x.x`–`100.127.x.x`, `10.x` or `192.168.x` it is behind carrier-grade NAT
   and port forwarding cannot work — ask the ISP for a public/static IP, or use a VPN (Radmin VPN
   above) or a VPS reverse proxy instead.
1. **Fix the server's LAN address.** Add a DHCP reservation in the router for the IIS server
   (e.g. `192.168.10.10`) so the port forward cannot end up pointing at another machine.
2. **Create the domain and DNS record.** At your registrar add an A record
   `portal` → the public IP. With a dynamic IP, use a DDNS name (DuckDNS, No-IP, …) and run its
   updater as a Scheduled Task on the server, or enable DDNS in the router. Check with
   `nslookup portal.example.com`.
3. **Router port forward** to the IIS server's LAN IP:

   | External | Internal | Protocol |
   |---|---|---|
   | 80 | 80 | TCP |
   | 443 | 443 | TCP |

   Do **not** forward 8088, 5432 (PostgreSQL) or 3389 (RDP). Port 80 is required for certificate
   issuance and renewal.
4. **Windows Firewall.** Allow inbound TCP 80/443 for the adapter/profile the LAN uses (the IIS
   role normally adds these):

   ```powershell
   Get-NetFirewallRule -DisplayGroup "World Wide Web Services*" | Select DisplayName,Enabled
   ```

5. **IIS binding.** IIS Manager → site → Bindings → add `http`, port 80, host name
   `portal.example.com`. Keep the existing `mmlportal.local` bindings for LAN/Radmin users.
6. **Certificate with win-acme.** Download win-acme (`wacs.exe`), run it as administrator, choose
   **N** (create certificate, default settings) and select the binding for `portal.example.com`.
   It validates over HTTP-01 on port 80, creates the `https` binding on 443, and registers a daily
   renewal task. The challenge file is a real file under `dist`, so the SPA fallback rule in
   `web.config` already lets it through.
7. **Backend settings** in `scada-mml-backend\.env`, then `Restart-Service mml-api`:

   ```dotenv
   CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://mmlportal.local,https://mmlportal.local,https://portal.example.com
   APP_BASE_URL=https://portal.example.com
   COOKIE_SECURE=true
   ```

8. **Optional: redirect HTTP to HTTPS.** Add this rule above the proxy rules in `web.config`; it
   exempts `/.well-known/` so certificate renewals keep working:

   ```xml
   <rule name="HTTPS redirect" stopProcessing="true">
     <match url="(.*)" />
     <conditions>
       <add input="{HTTPS}" pattern="off" />
       <add input="{HTTP_HOST}" pattern="^portal\.example\.com$" />
       <add input="{REQUEST_URI}" pattern="^/\.well-known/" negate="true" />
     </conditions>
     <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
   </rule>
   ```

9. **Test from outside.** Use mobile data, not the plant Wi-Fi. Open `https://portal.example.com`,
   sign in, reload (must stay signed in) and open the Live page. Many routers cannot reach their own
   public IP from inside the LAN (no NAT loopback): LAN PCs keep using `mmlportal.local`, or get a
   hosts entry `192.168.10.10 portal.example.com`.

Hardening checklist:

- Change every seeded/mock user password and the default `postgres` password; use strong admin
  passwords.
- If clients have known public IPs, allow only those (router firewall or IIS → *IP Address and
  Domain Restrictions*).
- Enable IIS *Dynamic IP Restrictions* to throttle repeated failed requests.
- Keep Windows and IIS patched; review `C:\inetpub\logs\LogFiles` regularly.
- Expose nothing else: `mml-api` stays bound to `127.0.0.1:8088`; PostgreSQL and RDP stay off the
  internet.

Uninstalling (Control Panel → Programs, or `installer\scripts\uninstall.ps1` directly) stops and
removes the NSSM service and IIS site, but deliberately leaves PostgreSQL, `.env`, and `logs\` in
place — same data-safety stance as `scada-mml-backend\uninstall.ps1`.

---

## 6. Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| **`install.ps1` says NSSM not found** | The repo vendors `nssm.exe` next to `install.ps1` — make sure it wasn't deleted. Otherwise install NSSM and add to PATH, or drop `nssm.exe` into `scada-mml-backend\`. |
| **Service dead / login unavailable when a plant host is off** | No longer the behaviour: login uses the local app database and is unaffected. The dead plant shows as a warning banner on the pages that read it, and the other selected sources still render. See §4.1.1. |
| **Signed in, but every page is empty and a red banner says the database is unreachable** | The API is up and *its own* database (localhost) is not. `Get-Service postgresql*`; the service recovers on its own once Postgres is back, no restart needed. |
| **Live/Events/Alarms are empty but the app works fine** | No data source is selected, or the selected one has no matching tables. Check the selector in the top nav bar and `GET /api/system/db` (admin) for per-datasource health. |
| **Pages show the wrong plant's numbers after switching sources** | Reload once. If it persists it is a bug — every data query key includes the selection precisely to prevent this. |
| **`install.ps1` finishes but health check fails** | Check `scada-mml-backend\logs\stderr.log`. Usually local Postgres is not running or does not accept `postgres` / `P@ssw0rd`. |
| **NSSM "unexpected error" starting `mml-api`** | A bare `python` of `main.py` works because of the `__main__` block, but the canonical config uses `-m uvicorn main:app --host 127.0.0.1 --port 8088`. Check `logs\stderr.log` for the actual traceback. |
| **`WinError 10013` binding 8088** | Another process holds 8088, or it's in a Windows reserved range. Check with `Get-NetTCPConnection -LocalPort 8088`. The Vite dev proxy and `web.config` both hard-code 8088. |
| **`/api/*` returns `404` through IIS** | ARR proxy not enabled at the server level. See step 3.7.3 — the single toggle that fixes most prod proxy issues. |
| **`/api/*` returns `502` through IIS** | Backend isn't running or not bound to `127.0.0.1:8088`. `Get-Service mml-api`; check `logs\stderr.log`. |
| **`500.52` on every IIS request** | A rewrite rule sets a server variable (e.g. `X-Forwarded-*`) that wasn't registered in `allowedServerVariables`. Comment block at the top of `dist\web.config` shows the `appcmd` invocation. |
| **Forgot-password says "if that email is registered…" but no email arrives** | Neither `BREVO_API_KEY` nor `SMTP_HOST` is set → *log-only mode*. Grep `logs\stdout.log` for `PASSWORD RESET for`. If Brevo HTTP is configured but failing, look for `Failed to send password-reset email` in `stderr.log` (bad API key, network egress). With Brevo's SMTP path, the host's public IP must be authorized in your Brevo settings. |
| **Edits to `.env` (e.g. SMTP creds) appear ignored** | The service caches env at startup. `Restart-Service mml-api` *(admin)*. |
| **`Restart-Service` says "Cannot open mml-api service"** | The shell isn't elevated. Open PowerShell *as Administrator*. |
| **Reset link says "Invalid or expired"** | Reset tokens are **single-use** and expire after `RESET_EXPIRE_MIN` minutes. Request a fresh one. (The reset endpoints intentionally return **400**, not 401, so the public reset page shows the real message instead of being bounced to `/login` by the axios interceptor.) |
| **Login OK in dev, then "Not authenticated" after page reload in prod** | `COOKIE_SECURE=true` requires HTTPS for the refresh-cookie to be sent. Either switch the IIS binding to HTTPS or set `COOKIE_SECURE=false` (dev only). |
| **CORS error in the browser console (prod)** | Add your prod origin to `CORS_ORIGINS` in `.env` and restart. Wildcards aren't allowed because `allow_credentials=True`. |
| **`https://mmlportal.eos` returns IIS 404** | The Host header reaching IIS doesn't match any binding. In the tunnel's published application, set *HTTP Host Header* to `mmlportal.local`, or add an IIS binding for `mmlportal.eos`. See §5.4 *Public access through a Cloudflare Tunnel*. |
| **`https://mmlportal.eos` shows Cloudflare 1033 / 502** | The tunnel is down or can't reach IIS. `Get-Service cloudflared`; confirm `http://localhost:80` answers on the IIS server (`curl.exe -I -H "Host: mmlportal.local" http://localhost/`). |
| **`/accounts` page redirects to `/`** | The current user isn't `role='admin'`. Sign in as `admin`, or promote a user via `UPDATE users SET role='admin' WHERE username='you'`. |
| **New numeric column on `public.variables_tag` doesn't show up in the panel editor** | Fields are introspected once per process and cached. `Restart-Service mml-api` to re-discover. |
| **`Failed to fetch dynamically imported module …Page.jsx` in dev** | Two Vite servers are fighting over port 5173. Kill stray `node` processes (`Get-CimInstance Win32_Process -Filter "Name='node.exe'" \| Where CommandLine -like '*vite*' \| Stop-Process -Force`). |
| **Every page shows the activation screen / API returns a license error** | License state is `missing` or `blocked`. Activate from the UI (admin), or check `LICENSE_FILE_PATH` — see §4.6 for the installer-vs-default path mismatch. `GET /api/license/status` shows the state. |
| **Camera rail shows no frames / `409 Camera source is not configured`** | Choose the camera datasource in Settings (409), and set `CAMERA_IMAGE_ROOT` to the vision system's folder (empty → no frames). Only the newest `<date>` folder is read. |
| **`psql` not found** | Add `C:\Program Files\PostgreSQL\18\bin` to PATH, or call the full path. |

For architecture, code internals, the full API reference, and the dynamic `variables_tag` introspection,
see [`MML_DEVELOPMENT.md`](MML_DEVELOPMENT.md). For a click-through end-to-end visualization,
open [`workflow.html`](workflow.html).
