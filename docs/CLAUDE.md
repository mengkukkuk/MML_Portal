# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MMLPortal** — a SCADA monitoring system. Monorepo with two independent applications:
- `scada-mml-backend/` — FastAPI (Python 3.14) REST API
- `scada-frontend/` — React 19 + Vite SPA (converted from Vue on the `react_cvt` branch)

A handful of helper utilities sit alongside them:
- `scada-mml-backend/simulate_data.py` — writes fake `public.sensor_readings`
  rows every 5s so the Live/Trends pages have data without a real PLC.
- `scada-mml-backend/simulate_events.py` — writes synthetic machine state transitions
  (RUN/STOP/IDLE/PLANNED_DOWN) into `public.event_logs` and alarms for report testing.
- `scada-mml-backend/install.ps1` / `uninstall.ps1` (with matching `.bat` shims)
  — one-shot interactive installers that build the venv, patch `.env`,
  optionally seed the DB, and register the `mml-api` NSSM service.

## Commands

### Backend
```bash
cd scada-mml-backend

# Setup (first time)
py -3.14 -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements-dev.txt   # adds pytest on top of requirements.txt
.\venv\Scripts\python.exe seed_users.py   # migrate users table + seed mock users

# Dev server (0.0.0.0:8088)
.\venv\Scripts\python.exe main.py

# Tests
.\venv\Scripts\python.exe -m pytest tests/
# Single test
.\venv\Scripts\python.exe -m pytest tests/test_report_engine.py::test_name

# Optional — populate live demo data for /live and /trends.
# These write *plant* tables, which no longer live in the app DB, so a target is
# required: a saved datasource (by id or name) or a raw DSN.
.\venv\Scripts\python.exe simulate_data.py --datasource 1           # forever, 5s tick
.\venv\Scripts\python.exe simulate_data.py --datasource 1 --seed    # seed 2h history first
.\venv\Scripts\python.exe simulate_data.py --dsn "host=… dbname=… user=… password=…"
```

### Frontend
```bash
cd scada-frontend

npm install
npm run dev      # http://localhost:5173, proxies /api → 127.0.0.1:8088
npm run build    # outputs to dist/
npm run preview  # preview production build locally
```

### Windows service (production)
```powershell
# Interactive installer (self-elevates). Creates venv, patches .env,
# seeds DB, registers NSSM service, runs /health smoke test.
cd C:\dev\scada-mml-backend
.\install.ps1                # bind 127.0.0.1:8088 (behind IIS)
.\install.ps1 -BindHost 0.0.0.0   # standalone direct access
.\uninstall.ps1              # stop + remove service
```

## Architecture

### App/config database vs plant data
The single most important split in this codebase.

- The **app/config database is hardcoded** to `localhost:5432` / `postgres` / `postgres`
  (`config.APP_DB_*`), with the password defaulting to `P@ssw0rd` but overridable via
  `APP_DB_PASSWORD` in `.env` (same `_resolve_secret`/`dpapi:` treatment as `JWT_SECRET` —
  the offline installer mints and DPAPI-encrypts a real per-install value on a fresh bundled
  PostgreSQL install, and preserves an existing value across upgrades/reinstalls).
  `APP_DB_NAME`/`APP_DB_SCHEMA` are also settable in `.env` (defaulting to `postgres`/`public`)
  for sites where a DBA already provisioned a database; `DB_HOST`/`DB_USER` remain fixed and
  setting them does nothing. It holds users, selections, dashboards, panels, mimic
  layouts/assets/symbols, report templates/settings, and the `datasources` table itself.
  Login, layout and settings therefore work even when every plant is unreachable.
- **All plant data** — `sensor_readings`, `variables_tag`, `event_logs`, `alarm_logs` — is
  read from the rows of `datasources` the current user has selected in the header
  (`user_datasource_selection`, resolved from the JWT by `auth.resolve_active_datasources`).
  No explicit selection falls back to the lowest-id datasource, flagged `implicit: true`.
- **The header selection overrides everything.** A panel's or symbol's stored
  `datasource_id` is not consulted for reads.
- **Monitor cameras are a separate configured-source read.** The app DB stores only the
  singleton `camera_link_settings` datasource choice. Camera identity and defect batches are
  read from that datasource's `cameras` / `camera_defect` tables by stable camera code; they
  do not follow the header selection and never fall back to local camera tables.
- `datasources.password` is encrypted at rest (`security.encrypt_secret`/`decrypt_secret`,
  Fernet), **fail-closed**: a non-empty password cannot be saved without a valid key (`ENCRYPTION_KEY`, or `ENCRYPTION_KEY_FILE` — authoritative when set; the installer keeps it in ProgramData). A `fernet$`-prefixed value is ciphertext, anything
  else is legacy plaintext and is read back unchanged, so turning the key on later never
  breaks an existing connection. `db.encrypt_legacy_datasource_passwords()` sweeps old
  plaintext rows into the new format once per boot.
- Reads **fan out** across the selection via `db.fan_out` / `db.fan_out_rows` (threaded,
  bounded pool). Every response is `{"<rows>": [...], "sources": [...]}` and every row is
  stamped `datasource_id` / `datasource_name` — a plant that failed must be distinguishable
  from a plant with nothing to report.
- Ids are **per-database serials and collide across plants**. Machine identity is
  `(datasource_id, location, tag_name)`; React keys need the source in them.
- Live fans out one series per source; Events/Alarms merge; Monitor mimic symbols use the
  **first** selected source only. Writes (e.g. alarm acknowledge) never fan out.

### Auth Token Strategy
- **Access token**: short-lived JWT (default 30 min), kept in module memory (`src/api/client.js`) only — never persisted to localStorage
- **Refresh token**: long-lived JWT (default 7 days), set as HttpOnly cookie at path `/api/auth`
- **Reset token**: single-use JWT (30 min) for password reset flow
- Axios interceptor in `scada-frontend/src/api/client.js` handles token refresh transparently
- `main.py`'s `_check_secure_config` startup handler refuses to boot if `JWT_SECRET` is left at
  its insecure default or the `.env.example` placeholder — the one startup handler allowed to
  abort the lifespan, since every other one (DB down, license missing) degrades instead.

### Backend Layout
| File | Role |
|------|------|
| `main.py` | FastAPI app factory, CORS middleware, 20 router mounts (auth, access, users, readings, tags, schema, panels, kpi, dashboards, datasources, mimic, events, alarms, alerts, reports, cameras, cameras/archive, analysis, system, license), `init_*` table-creation calls on startup |
| `auth.py` | 8 auth endpoints (login, register, me, refresh, logout, change-password, forgot-password, reset-password) |
| `users.py` | Admin CRUD at `/api/users` |
| `readings.py` | `/api/readings/*` — devices, metrics, latest reading, sliding-window series (reads `public.sensor_readings`) |
| `tags.py` | `/api/tags/*` — distinct tag names, dynamic numeric fields, latest row from `public.variables_tag` |
| `panels.py` | `/api/panels/*` — CRUD for the admin-managed Live dashboard (`dashboard_panels` table); admin token gates writes |
| `schema.py` | `/api/schema/*` — table/column introspection for generic data source bindings in Live panels, plus `/rows` (newest N rows projected onto chosen columns, backing the Monitor `table` symbol), `/series` (epoch-aligned min/max bucketing for the Trend) and `POST /latest/batch` (many bindings' latest value in one request — see `latestBatcher.js`) |
| `dashboards.py` | `/api/dashboards/*` — multi-board grouping for Live panels (admin token gates writes) |
| `datasources.py` | `/api/datasources/*` — plant connection CRUD (admin gates writes; test endpoint probes real connections) **and** `/selection` GET/PUT/DELETE, the per-user header choice (any role, max 8) |
| `sources.py` | `SourceReport` — the per-source `ok`/`error` block every fanned-out response carries, plus a tz-safe sort key for merging plants |
| `mimic.py` | `/api/mimic/*` — layout CRUD for `/monitor` drawings, asset uploads, symbol/wire binding validation (admin token gates writes) |
| `cameras.py` | `/api/cameras/*` — required camera-source selection (`link-source`), camera-code binding options, remote defect summaries, and read-only folder-backed NG/OK frames with `/thumb` previews |
| `camera_files.py` | Only module that touches the inspection-image folder (`CAMERA_IMAGE_ROOT/<code>/NG|OK/<date>/…`); live rail reads the newest date folder only, the archive section lists every existing date folder; callers address frames by id, never by filename; traversal-hardened and DB/HTTP-free |
| `camera_archive.py` | `/api/cameras/archive/*` — previous days' images (Monitor → `/monitor/previous-images`): camera folders, existing dates, per-day summary, paged frame list, `/thumb` and `/image` by id, and `POST /thumbs` (≤24 ids per call, base64 JPEG) for bulk previews. Independent of the camera-source setting |
| `camera_thumbs.py` | Bounded LRU cache of small JPEG previews (Pillow) for the camera film strip; never raises into a request — falls back to the original bytes |
| `licensing.py` | Offline Ed25519-signed license (`LICENSE_FILE_PATH`, default `C:\TBCLC\tbclicense.lic`): states `missing`/`valid`/`grace`/`blocked`; `GET /api/license/status` (public), `POST /api/license/activate` (admin); `require_valid_license` gates every data router and `require_entitlement("reports")` gates reports. `verify_license.py` is the installer's CLI check |
| `system.py` | `/api/system/db` — admin-only app-DB + per-datasource health, credential-encryption status |
| `production_log.py` | Pure hourly aggregation of cumulative PLC production counters (counter resets handled) |
| `vision_report_engine.py` | Pure camera-QC report math (defect pareto/matrix/period buckets) — the vision counterpart of `report_engine.py` |
| `events.py` | `/api/events/*` — read-only event-log endpoints backing the Events page |
| `alarms.py` | `/api/alarms/*` — read-only alarm-log endpoints with Acknowledge action for the Alarms page, plus `GET /status` for the sidebar alarm badge |
| `alarm_status.py` | Background worker behind the sidebar "!" badge: every 5 s sums `variables_tag.alarm_no` once per source and caches it, so `GET /api/alarms/status` costs the plant one query per tick however many browsers are open |
| `analysis.py` / `tobacco_client.py` | `/api/analysis/*` — the Analysis page: `/overview` reads tobacco_ext from the fixed `ANALYSIS_DATASOURCE_ID`; questions are stored in `analysis_question`, forwarded to the tobacco-ext-sync service (`TOBACCO_SYNC_URL`/`TOKEN`, never sent to the browser) and long-polled via `GET /questions/{uuid}` (≤ 8 s per poll, ≤ 3 pending per user) |
| `reports.py` | `/api/reports/*` — OEE/MES reporting: template CRUD (admin token gates template writes), report runs, CSV/Excel export |
| `kpi.py` / `kpi_engine.py` / `kpi_cache.py` / `kpi_options.py` | `/api/kpi/summary` (+ admin `/preview`) for the Live **management blocks**. `kpi_engine.py` is the pure loss accounting (minute states → stop spans → losses, waterfall balances by construction); `kpi_cache.py` keeps minute buckets incrementally; `kpi_options.py` validates `options.kpi`. Cost (฿) is stripped unless the role is in `auth.COST_ROLES` |
| `alert_messages.py` / `alert_events.py` | `/api/alerts/*` — the one global alert source (`/source`), response roles (`/roles`, who acts on an alert: location rules or a role column on the alert row) and `/messages` for the report trend's flags (never errors for "nothing to show"). `alert_events.py` groups repeated messages into events for the Response board |
| `name_families.py` | Machine families detected from a wide table's column names (same rule as the frontend `groupByFamily`) |
| `report_engine.py` | Pure state-interval arithmetic — turns `public.event_logs` transitions into machine runtime/downtime/OEE metrics |
| `security.py` | Password hashing via stdlib `hashlib.scrypt`, JWT sign/verify, and `encrypt_secret`/`decrypt_secret` (Fernet) for `datasources.password` at rest |
| `db/` | Psycopg 3 access layer, a package split by domain (`pool`, `fanout`, `users`, `tags`, `tables`, `series`, `datasources`, `mimic`, `cameras`, `reports`, …) — all SQL lives here. `import db` and `db.<name>` still work: `db/__init__.py` re-exports every name and writes attribute assignments through to the owning module. Inside the package, cross-module calls are module-qualified (`_pool.get_connection()`), never `from .pool import …`. `get_connection()` is **always the localhost app DB**; plant SQL goes through the per-datasource pools and `fan_out`/`fan_out_rows`. Also dynamic `variables_tag` column discovery and table init helpers |
| `mailer.py` | Password-reset delivery: **Brevo HTTP API** (preferred) → SMTP fallback → log-only dev mode |
| `config.py` | All env vars with fallback defaults, plus the hardcoded `APP_DB_*` constants |
| `migrate_config_to_local.py` | One-shot: copy config tables from an old remote DB to localhost. Dry-run by default, `--apply` to write |
| `plant_cli.py` | Shared `--datasource` / `--dsn` target resolution for the CLI helpers below (they write plant tables, so localhost would be wrong) |
| `simulate_data.py` | Standalone CLI that writes synthetic time-series into a plant's `sensor_readings` |
| `simulate_events.py` | Standalone CLI that writes machine state transitions and alarms into a plant's `event_logs`/`alarm_logs` for report demos |
| `access.py` / `access_monitor.py` / `access_log.py` / `access_names.py` | Network access monitor (admin-only; the "Access" view of the Accounts page, `/accounts?view=access`): polls inbound TCP on this host (IIS 443/80, RDP 3389) inside the API process, turns it into sessions with a per-port grace, appends one line per ended session to `logs\conn_monitor\YYYY-MM-DD\conn_monitor.log`, and serves active/history via `/api/access/*`. Configured by `NETACCESS_*` in `.env` (not `ACCESS_*`, which is the JWT lifetime) |
| `sch_vision_data.sql` | Reference DDL for a **camera datasource's** schema: `cameras` (`defect_labels text[]`), `camera_defect` (`defect_array integer[]`), the `camera_defect_logs` historian and its batch-rollover trigger, plus a `v_camera_defect_live` view. Run by an operator against the vision database, never by the app. Its `vision_data2` schema name is only an example — the app reads whatever `datasources.db_schema` says |
| `digi_twin/` + `sch_digi_twin.sql` | **Digital twin module**, self-contained: own config (`settings.py`, `DIGI_TWIN_DB_*`), own pool (`pool.py`) onto the `digi_twin` schema of `mmldata` (not the app DB, not `datasources`), data layer (`devices`, `skus`, `results`, `events`, `layouts`, `overview`, `setup_targets` — each function takes the caller's connection; `plant_write.py` is the one guarded write into a saved data source), request models, three routers under `/api/digital-twin` (`ingest` device-key auth, `read` JWT, `admin` admin-only) and `simulate_device.py` (stand-in devices). `main.py` only calls `digi_twin.register(app)`, `digi_twin.init()` and `digi_twin.shutdown()`. `sch_digi_twin.sql` is idempotent and applied at boot; an operator may also run it with psql |

Password hash format: `scrypt$<salt_hex>$<digest_hex>` (no third-party wheel needed for Python 3.14).

### Frontend Layout
- `src/pages/` — root pages: `DevicesPage`, `AlarmsPage`, `EventPage`, `LoginPage`,
  `ResetPasswordPage`, `SettingsPage`, `AccountsPage` (admin-only; Users / Access toggle, views in `pages/accounts/`), `ActivateLicensePage` (rendered by `App.jsx` instead of the shell while the license is `missing`/`blocked`), `AnalysisPage` (`/analysis`, sections in `pages/analysis/`), `NotFoundPage`; plus subdirs:
  - `pages/ap/` — **`APPage`** (`/ap`, A&P analysis/prediction prototype; data is fixtures in `apFixtures.js`, not the API)
  - `pages/live/` — **`LivePage`** (admin-managed live grid), `DashboardSwitcher`, `BoardPager` (multi-page boards, `boardPages.js`), `PanelEditorDialog`, `ParamFields`, `panelPayload.js`, plus the management-block editor: `BlockPalette`, `KpiInspector`, `BlockColumns`, `kpiColumns.js`, `kpiPayload.js`
  - `pages/monitor/` — **`MonitorPage`** (interactive SCADA mimic), `MimicCanvas`, `MimicSwitcher`, `DetailRail`, `NodeInspector`, `EdgeInspector`, `SymbolPalette`, `SymbolBindingDialog`, `CustomSymbolDialog`, `CameraRail`/`CameraLightbox` (NG/OK film strip, zoom/pan/pinch), `KpiStrip`/`KpiBindingDialog`, `ProductionLogDrawer`, `defaultLayout.js`, `layoutDoc.js`; the page is split into `view/` (`MimicViewer`, `MimicEditor`, `OverviewPanel`, `AttentionStrip`, …) and `hooks/` (`useMimicDocument`, `useLayoutEdits`, `useEditLifecycle`, …), with pure helpers (`layoutOps.js`, `editorSession.js`, `monitorStatus.js`, …) unit-tested; `previous/` holds `PreviousImagesPage` (`/monitor/previous-images`, camera folders grouped by location tag, `archiveModel.js`, `useArchiveThumbs.js`)
  - `pages/digitalTwin/` — **`DigitalTwinPage`** (`/digital-twin`: live 3D line, admin "Edit scene" via `TwinEditor`), `TwinScene`, `objects/` (Conveyor3D, Machine3D, Camera3D, Product3D), `StationPanel`/`StationHistory`, `useTwinDocument`/`useTwinReadings`/`useTwinLive`, pure `twinDoc.js`/`speed.js`/`motion.js`/`status.js`/`bindingForm.js`; phases 4–5 add `StationSetup` (the panel's second tab), `LiveStationsPage`, `AlertsMockPage`, `ConfigSetupPage` with `TwinSubShell`/`useTwinSelection`, and pure `setupForm.js`/`setupModel.js`/`targetForm.js`/`stationBoard.js`/`alertsModel.js`/`twinLinks.js`
  - `pages/reports/` — **`ReportPage`** (viewer), `ReportBuilderPage` (admin-only template editor); the signal trend lives in `components/report/` (`TrendRail`, `TrendToolbar`, `useTrendViewport`)
  - All guarded by `RequireAuth` element wrapper in `src/router/routes.jsx` (react-router-dom v7 `createBrowserRouter`)
- `src/stores/` — Zustand stores: `auth`, `connection`, `license`, `settings` (per-browser prefs, e.g. default poll interval), `datasourceSelection` (mirror of the server-owned header selection; its `selectionKey` goes into query keys so a plant switch reseeds series)
- `src/api/` — thin Axios wrappers per domain (`auth`, `users`, `devices`, `alarms`, `readings`, `tags`,
  `panels`, `dashboards`, `datasources`, `schema`, `events`, `mimic`, `mimicAssets`, `reports`, `cameras`, `cameraArchive`, `analysis`, `license`, `health`, `access`, `kpi`, `alerts`; `latestBatcher.js` coalesces per-binding latest reads within a 10 ms window into one `POST /schema/latest/batch`)
- `src/components/` — shared UI: `AppSidebar` (the old `AppHeader` is folded into it, with `SidebarAccount` / `SidebarHeading`),
  `ConnectionAlarm`, `DbStatusBanner`, `LicenseStatusBanner`, plus subdirs:
  - `components/live/` — **`LivePanel`** (Grafana-style single-tile renderer), **`KpiPanel`** + `blocks/` (management blocks: LossMeter, AndonBoard, LossWaterfall, KpiStrip, PlanPace, HourlyRate, SensorStrip, ResponseBoard, KpiTrend, DefectPareto), `KpiExplain`, `MoveToPage`, `usePanelPolling.js`, `usePanelSeries.js`, `useKpiSummary.js`, `seriesModel.js`, `options/*.js` (one ECharts option builder per viz type)
  - `components/charts/` — `EChart.jsx` (echarts wrapper)
  - `components/mimic/` — symbol rendering: `symbols/` with per-device-type React components (Ats.jsx, Crah.jsx, Generator.jsx, Ups.jsx, Pdu.jsx, Rack.jsx, IpCamera.jsx, Lighting.jsx, ColdAisle.jsx, PcBased.jsx, CustomSymbol.jsx); plus `dynamics.js`, `wireTypes.jsx`, helpers (`deriveTag.js`, `useAssetUrl.js`, `useMimicPlant.js`, `useMockPlant.js`, `usePlantData.js`, `useValueTransition.js`, `tagStatus.js`, `mockPlant.js`), `InstrumentBubble.jsx`
  - `components/report/` — `ReportFilterBar.jsx`, `reportFormat.js`, `reportRange.js`, plus `blocks/` with KpiStrip, SummaryTable, AlarmSummary, DowntimePareto, StateTimeline, RawLogTable, ReportBlock, and the trend modules (`trendWindow`, `trendZoom`, `trendDetail`, `trendRefresh`, `trendParams`, `readingGroups`)
- `src/utils/` — `mathExpr.js` (safe per-panel value-transform evaluator, no `eval`/`Function`),
  `seriesPalette.js` (deterministic per-series colour assignment), `reportExport.js` (CSV/Excel export), `numberFormat.js` (en-US digit grouping, pinned so plant-PC locale can't change separators); `src/i18n/` provides EN/TH UI strings (`useTranslation`, see `src/i18n/README.md`)

### Live dashboard
`/live` is admin-curated: panels are persisted in Postgres (`dashboard_panels` table)
and each tile self-polls at one of the whitelisted intervals (5s, 30s, 1m, 10m,
30m, 1h). Each panel binds to one of:
- `source='device'` — legacy `device_id` + `metric` from `public.sensor_readings`.
- `source='tag'` — `tag_name` from `public.variables_tag`, with the chosen
  numeric column as the metric. Tag fields are discovered dynamically from
  `information_schema` on first request and cached for the process lifetime,
  so new numeric columns appear after a service restart with no schema PR.
  Multi-tag panels (`panel.options.tags`) overlay several tags as separate
  coloured series in one tile.

A dashboard can have several **pages** (`dashboards.page_count`, `PATCH /api/dashboards/{id}/pages`, max 12); each
panel's page is `options.page` (0-based) and the header's `BoardPager` steps through them, optionally auto-sliding.

- `source='kpi'` — a **management block** (`lossmeter` / `andon` / `waterfall` / `kpistrip` /
  `pace` / `hourly` / `sensors` / `response` / `kpitrend` / `pareto`; `scope: "line"` treats the
  camera families as stations on one line): reads
  machine families detected from a wide table's column names (`name_families.py`, same
  rule as the frontend `groupByFamily`), settings in `options.kpi` (`kpi_options.py`).
  Figures come whole from `GET /api/kpi/summary?panel_id=` (`kpi.py` → `kpi_engine.py`,
  minute buckets from `db/kpi.py`, cached incrementally in `kpi_cache.py`); ฿ figures are
  stripped server-side unless the role is `admin` or `manager`. Polls ≥ 30 s. Added from the
  Edit Layout palette (`BlockPalette`), configured in `KpiInspector`. Design and rules:
  `docs/management-blocks-plan.md`; demo data: `simulate_kpi_showcase.py`.

Panels also take `options.titleSize` / `options.textSize` (`S`/`M`/`L`/`XL` → 0.85/1/1.25/1.5×, applied by `scaleFonts` over the finished ECharts option and via CSS), and gauge panels can bind warn/critical **setpoint columns** (panel-wide or per series) that are read live from the same table/filter row and fall back to the typed numbers (`gaugeLimitColsFor`, `fetchGaugeLimits`).

Per-panel `options.transform` accepts a tiny expression (`a`, `+ - * / ^`,
`abs/sqrt/pow/min/max/floor/ceil/round`) so a raw count can be displayed as
e.g. `a/10`.

### Monitor / mimic page
`/monitor` is the interactive SCADA mimic diagram: `MimicCanvas.jsx` renders draggable/resizable
symbols and wires bound to live tags. The full layout (`mimic_layouts` table) persists server-side
via `mimic.py` endpoints, fetched at page load. Each symbol node binds to a tag via `NodeInspector.jsx`
and `SymbolBindingDialog.jsx` (resolved to column paths by `deriveTag.js`). Edges (wires) connect
nodes and are inspected/bound via `EdgeInspector.jsx` — wire styling is defined
in `wireTypes.jsx`. Custom symbols can be uploaded as SVG/PNG via `CustomSymbolDialog.jsx` —
assets are stored server-side and retrieved via `mimicAssets.js` API and `useAssetUrl.js` hook.

### Digital twin (`/api/digital-twin`)
A separate module (backend package `digi_twin/`) for the MERLIC-style 3D line + live inspection + engineering setup.
**Devices POST, the portal GETs**: cameras / sensors / gateways send results to `ingest` with a per-device
key (`X-Device-Key`, only its sha256 is stored, shown once when the device is created or its key rotated);
the backend writes the `digi_twin` schema (`sch_digi_twin.sql`) and every page only reads through `/api/digital-twin/*`.
There is no MERLIC software on site, so `python -m digi_twin.simulate_device seed|run` stands in for the devices.
- **Separate from everything else**: its own settings (`DIGI_TWIN_DB_HOST/PORT/NAME/USER/PASSWORD`, default DB `mmldata`,
  schema fixed `digi_twin`), its own pool, no `datasources`/fan-out, no header selection. Image frames are files under
  `DIGI_TWIN_IMAGE_ROOT/<device code>/<yyyymmdd>/`, addressed by result id and layer, never by filename.
- **Ingest** (not licence-gated, so recording survives a licence problem): `POST /ingest/inspection` (idempotent on
  `(device, seq)`: 201 new, 200 retry; optional base64 frames), `PUT /ingest/inspection/{seq}/image` (raw JPEG/PNG/BMP body),
  `POST /ingest/readings` (typed sensor values), `GET /ingest/config` (SKU, recipe, parameters + `config_version`; also the heartbeat).
- **One transaction per result**: row + frames + `device_state` upsert (counters, latest result) + an NG alert. The alert is
  `warning`, or `critical` once `DIGI_TWIN_CRITICAL_NG_STREAK` (3) NG in a row. A device is *online* if seen within
  `DIGI_TWIN_ONLINE_WINDOW_S` (30 s).
- **Engineering Setup**: parameter definitions per device, values per SKU; "Apply" (`PUT /devices/{code}/parameters`),
  "Reset Defaults" and a line's active-SKU switch all bump `devices.config_version`, which is how devices learn to re-pull;
  a device's `GET /ingest/config` records the version it pulled (Pending → Applied), and Apply may carry `expected_version`
  (409 when someone else applied first). The UI is the station panel's *Engineering setup* tab and `/digital-twin/setup`.
- **3D layouts** (`twin_layouts.doc` jsonb) save with optimistic concurrency: `PUT /layouts/{id}` must carry the loaded
  `revision`, else 409.
- **3D line** (`/digital-twin`, `src/pages/digitalTwin/`, three.js via `@react-three/fiber`): the scene document is validated on
  write (`layout_doc.py`) and drawn by `TwinScene`. A belt's and a product's speed follows a data column when the admin ticks
  "From a data column" (a `device_readings` row selected by `reading_key = '<device>.<tag>'`, or any bound table); a missing or
  stale reading is shown as *no data*, never as the fixed speed. Pure logic (`twinDoc.js`, `speed.js`, `motion.js`, `status.js`,
  `bindingForm.js`) is unit-tested with `node --test`. Editing reuses the Monitor's `EditorShell`, `MimicCommandBar`,
  `useMimicEditorSession` and binding catalogue hooks; `SymbolBindingDialog` and Monitor behaviour are untouched.
- **Camera station panel** (click a camera; `StationPanel.jsx`, `StationHistory.jsx`): the newest picture comes from the camera's
  image folder under `DIGI_TWIN_IMAGE_ROOT` (`options.imageFolder`, read only by `digi_twin/live_images.py` — never writes or deletes,
  so image history is kept); Pass/Fail/Cycle come from bound columns (`passBinding`/`failBinding`/`cycleBinding`) or the linked
  device. Routes `/api/digital-twin/image-folders/*`; the folder list is admin-only.
- **Sub-pages** (`/digital-twin/stations|alerts|setup`; scene in `?layout=&line=`): Live Stations (a card per camera), Alerts
  (**a mock** with sample rows, no API — live alarms stay on `/alarms`), Config & setup (SKUs, connection, recipes, definitions,
  values). Config & setup can mirror a camera's values into **one row of one table of a saved data source**: that write is `plant_write.py` — admin-only, one guarded `UPDATE` after a confirmed preview, never the portal's own database
  or a `SENSITIVE_TABLES` table, rolled back unless exactly one row matches, every attempt logged in `setup_writes`.
- **3D models** (`model_library.py`, `models.json` in the served `digital-twin/` folder): an uploaded GLB is shrunk in the admin's
  browser (`glbShrink.js` in a worker, meshoptimizer). `file` is what scenes load, `original` the kept upload while a light version
  is in use (`PUT`/`DELETE /models/{id}/light`, `GET /models` lists sizes). Shrinking must never rename or reorder parts — animations
  find them by name and position. Files under `uploads/` are cached for a year, so a changed file always gets a new name.
- **Camera parameters** (`camera_params.py`, the second writer to plant data): a camera object can carry
  `options.cameraParams` (data source, table, row rule, columns), chosen on Config & setup and shown/edited on its panel.
  Reads and writes take the target from the stored scene; a write is admin-only, refused if the row's identity (key,
  unique columns, `sku`) or an old value moved, and logged in `camera_param_writes`.
- **Degrades alone**: schema init at boot never aborts startup; every twin route answers 503 until the schema exists and
  retries it (at most every 10 s), while the rest of the portal is unaffected. Inserts also `pg_notify('digi_twin_events')`
  for the real-time (SSE) stream, which is not wired yet.
- Tests: `tests/test_digi_twin_db.py` / `test_digi_twin_api.py` / `test_digi_twin_setup.py` / `test_digi_twin_plant_write.py` create a throwaway database (skipped when no PostgreSQL
  is reachable with the configured credentials).

### Reports
The reporting feature generates OEE and production dashboards from machine state transitions
in `public.event_logs` and alarm records. The backend (`reports.py` + `report_engine.py`) converts
discrete state-change events into time-interval durations (RUN/STOP/IDLE/PLANNED_DOWN) and computes
KPIs (overall equipment effectiveness, downtime, runtime). The frontend splits report access into
two flows: `ReportPage.jsx` (any authenticated user) views pre-built reports; `ReportBuilderPage.jsx`
(admin-only) edits report templates. Both pull data via a single `/api/reports/run` endpoint that
ensures all blocks (KPI strip, Gantt, Pareto, summary table) see the same state intervals.
Reports render via modular blocks in `components/report/blocks/` (KpiStrip, SummaryTable, AlarmSummary,
DowntimePareto, StateTimeline, RawLogTable) and export via CSV or Excel (`reportExport.js`).

### Request Flow (Production)
```
Browser → IIS → /api/* → ARR reverse proxy → FastAPI :8088
               → /*    → dist/ (SPA, falls back to index.html)
```
IIS rewrite rules are in `scada-frontend/public/web.config` (copied to `dist/` on build).

### Required Environment Variables (`scada-mml-backend/.env`)
```
JWT_SECRET=         # required — generate: python -c "import secrets; print(secrets.token_hex(32))"
```
The service refuses to start if `JWT_SECRET` is missing/empty or left at a known-insecure
placeholder (`dev-insecure-change-me`, or the `.env.example` value) — see `config.jwt_secret_is_insecure`
and `main._check_secure_config`.

There is deliberately **no** `DB_HOST` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` — the app
database is hardcoded (see above) and plant credentials live in the `datasources` table.
`DB_CONNECT_TIMEOUT` is the only DB knob left; it bounds each fan-out leg.

`ENCRYPTION_KEY` / `ENCRYPTION_KEY_FILE` encrypts saved plant-datasource passwords at rest — generate with
`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`.
Without a usable key, saving a datasource password is refused (fail-closed) and `GET /api/system/db` reports
`credential_security.state` = `unconfigured`; a key encrypts new/changed passwords immediately and sweeps
existing plaintext rows on the next boot. Ciphertext that can no longer be decrypted (lost/rotated key) is
reported as `recovery_required`.
See `.env.example` for all options. For password-reset email delivery, set
**`BREVO_API_KEY`** (preferred — Brevo HTTP API needs no IP allow-list) or fall
back to `SMTP_HOST=…`. Leave both empty in dev to log reset links to the
service log instead.

## Key Docs
- `docs/MML_DEVELOPMENT.md` — full architecture reference, every API endpoint, schemas, local dev walkthrough
- `docs/README.md` — production deployment on Windows (NSSM + IIS + PostgreSQL 18) and the one-shot installer
- `docs/workflow.html` — interactive end-to-end system workflow (open in a browser)
- `docs/python-backend-flow.html` — animated per-step backend request flow
- `verify_prod.ps1` — smoke-test script for production health checks
