# Digital Twin Phases 4–5 Implementation Plan (Engineering Setup tab, Live Stations, Alerts mock, Config & setup)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Engineering Setup tab beside the live inspection in the camera panel (phase 4), then three sub-pages — Live Stations, Alerts (mock), Config & setup with a guarded write to a selected data source table (phase 5).

**Architecture:** Backend stays inside the `digi_twin` package (own pool, schema `digi_twin`); the only new reach outside it is `plant_write.py`, which borrows the existing per-datasource pools to run one guarded single-row `UPDATE`. Frontend adds pure, `node --test`-tested modules next to React components in `pages/digitalTwin/`; sub-pages are sibling routes of `/digital-twin` that carry the open scene as `?layout=<id>`.

**Tech Stack:** FastAPI + psycopg 3 (`psycopg.sql` identifiers), pytest against a scratch PostgreSQL; React 19, MUI 7, CSS Modules, TanStack Query v5, react-router-dom v7, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-18-digital-twin-setup-and-alerts-design.md` (approved; decisions A–G all "recommended").

## Global Constraints

- Worktree `C:\dev\.claude\worktrees\digital-twin-backend-db-e3ede3`, branch `claude/digital-twin-backend-db-e3ede3`. **Never touch `C:\dev`, never force-switch branches, never merge/push without asking.**
- Backend commands run from `scada-mml-backend` as `PYTHONPATH=. C:/dev/scada-mml-backend/venv/Scripts/python.exe -m pytest …` (the worktree has no venv). Full-suite runs need a throwaway `ENCRYPTION_KEY` (Fernet key generated on the fly).
- Frontend: `npm test` runs only files listed in the `package.json` `test` script — add every new `*.test.js` there. `npm run build` must pass before the last task.
- Many frontend files are CRLF: edit them with a small Python script that reads with `newline=''`, replaces `\r\n`, and writes back with the original ending. New files are LF.
- A PreToolUse hook rejects a Bash call that has `git commit` together with `-n`-style flags (`sed -n`, `grep -n`): run `git commit` in its own call. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Do not modify `SymbolBindingDialog.jsx`, Monitor behaviour, `camera_files.py`, `mimic_layouts`, or the `datasources` fan-out. Do not spawn sub-agents unless the user asks. Images are never deleted, moved or rewritten.
- Do not create two modules whose names differ only by case (Windows resolved `./StationPanel` to `stationPanel.js` once).
- Device keys and secrets are never committed, echoed or logged. English-only UI text.
- **The only new write into a plant database** is `plant_write.execute`: a single-row `UPDATE`, admin-only, server-side validated against the real schema, rolled back unless exactly one row matched, logged. Never INSERT/DELETE/DDL; never `datasource_id` `None`/`0` (the app database); never a table in `db.tables.SENSITIVE_TABLES`.
- Validation lesson from phase 3: **do not over-restrict names** that the real database lists (a folder "ST-01 (copy)" was once refused). Table/column names are accepted if and only if they exist in the live schema listing; the request model only rejects empty, >63 chars and NUL.
- Existing behaviour kept: `apply_values` still bumps `config_version`; `expected_version` is optional (omitted = no check) so existing callers and tests keep working.

## Review Focus

1. A key that matches **0 or 2+ rows** changes nothing and says "key matched N rows" (Task 8, 9).
2. Table/column names containing quotes, `;`, `schema.table` form, or a sensitive table (`users`, …) are refused; the datasource id `None`/`0` and a data source that is really the portal's own database are refused, otherwise the app's own tables become writable (Task 8, 9).
3. The twin save succeeded but the plant write failed (permission denied, source down): the save stays, the response says so, nothing is reported as written (Task 9, 11).
4. Float steps: 0.15 on a 0.05 grid, 2.5 on 0.5, must be accepted; 0.17 refused (Task 1, 2).
5. Two admins: a stale `expected_version` returns 409 and the UI keeps the typed values while offering "Reload values"; the 5-minute lock expiring mid-edit disables Apply but never loses typed values (Task 2, 3).
6. Empty cases: a camera with no linked device, no parameter definitions, no image folder, or an offline device renders a clear message, never a stale verdict as live (Task 3, 5).
7. A deleted data source shows "source missing" in the mapping, not a crash (Task 9, 11).

---

## Phase 4 — Engineering Setup beside the live inspection

### Task 1: Backend — pulled-version tracking, `expected_version`, step check

**Files:**
- Modify: `scada-mml-backend/sch_digi_twin.sql` (two columns, view), `digi_twin/skus.py`, `digi_twin/models.py`, `digi_twin/routers/ingest.py`, `digi_twin/routers/admin.py`
- Test: `scada-mml-backend/tests/test_digi_twin_setup.py` (new; uses `clean_db`, `make_device` from `conftest_digi_twin`)

**Interfaces:**
- Produces: DDL `ALTER TABLE devices ADD COLUMN IF NOT EXISTS config_pulled_version integer, ADD COLUMN IF NOT EXISTS config_pulled_at timestamptz;` and `v_device_live` also selecting `d.config_pulled_version, d.config_pulled_at` (so `/devices`, `/overview`, `/devices/{code}/live` carry them).
- Produces: `skus.record_pull(conn, device_id: int, version: int) -> None`; `skus.apply_values(conn, device_id, sku_code, values, user, expected_version: int | None = None) -> int`; `skus.reset_values(conn, device_id, sku_code, expected_version: int | None = None) -> int`; `ParamValuesIn.expected_version: int | None = Field(None, ge=1)`; `reset_parameters(code, sku, expected_version: int | None = None, …)`.
- Errors: stale version → `Conflict` (409); off-step value → `Invalid` (422).

- [ ] **Step 1: Write failing tests** in `test_digi_twin_setup.py`: `test_get_config_records_pulled_version` (call `ingest.get_config` for a device after `apply_values` → `v_device_live` row has `config_pulled_version == config_version` and `config_pulled_at` not null); `test_pulled_is_behind_after_apply` (apply again → pulled < config_version); `test_apply_with_stale_expected_version_is_conflict_and_stores_nothing`; `test_apply_with_current_expected_version_bumps_once`; `test_apply_without_expected_version_still_works`; `test_reset_with_stale_expected_version_is_conflict`; parametrised `test_step_grid` — (min 0, step 0.05): 0.15 ok, 0.30 ok, 0.17 → `Invalid`; (min 1, step 0.5): 2.5 ok, 2.4 → `Invalid`; (step None): any value ok; `test_step_error_names_key_and_step`.
- [ ] **Step 2: Run** `pytest tests/test_digi_twin_setup.py -q` — Expected: FAIL (missing attributes / no exception).
- [ ] **Step 3: Implement** DDL + view; `record_pull`; in `apply_values`/`reset_values` first `SELECT config_version FROM devices WHERE id=%s FOR UPDATE` and raise `Conflict(f"Parameters changed since you loaded them (now version {n})")` when `expected_version` is given and differs; step check `_on_step(value, base=min_value or 0.0, step)` using `abs(round((v-base)/step) - (v-base)/step) <= 1e-6` (never exact float equality); `get_config` calls `skus.record_pull(conn, device["id"], cfg["config_version"])`; route functions pass `body.expected_version`.
- [ ] **Step 4: Run** `pytest tests/test_digi_twin_setup.py tests/test_digi_twin_db.py tests/test_digi_twin_api.py -q` — Expected: all pass (existing tests unchanged).
- [ ] **Step 5: Commit** `feat(digi-twin): track pulled config version, stale-edit 409 and step check`.

### Task 2: Frontend — API client and pure setup logic

**Files:**
- Modify: `scada-frontend/src/api/digitalTwin.js` (append), `scada-frontend/package.json` (test script)
- Create: `scada-frontend/src/pages/digitalTwin/setupForm.js`, `setupForm.test.js`

**Interfaces (all pure, relative imports only):**
- `initialValues(params: Param[]) -> Record<string, number>` (`Param` = `{key,label,unit,min_value,max_value,step_value,default_value,value,overridden}` as `GET /devices/{code}/parameters` returns).
- `snap(value: number, def: Param) -> number` — clamp to `[min,max]`, snap to the step grid from `min ?? 0`, rounded to the step's decimals (0.15 stays 0.15, not 0.15000000000000002).
- `changedValues(params, edited) -> Record<string, number>` — only keys whose value differs from `param.value`.
- `LOCK_MS = 300000`; `lockExpired(unlockedAt: number|null, lastEditAt: number|null, now: number) -> boolean` — true when never unlocked or `now - max(unlockedAt,lastEditAt) >= LOCK_MS`.
- `pullStatus(device: {config_version, config_pulled_version, config_pulled_at}, now: number) -> {state: 'unseen'|'pending'|'applied', text: string}` — `unseen` when `config_pulled_version == null` ("Not seen yet"), `pending` when pulled < current ("Pending — device has not pulled version N"), else `applied` ("Applied · 12 s ago").
- API: `fetchParameters(code, sku?) -> {device, sku, config_version, parameters}`, `applyParameters(code, {sku, values, expectedVersion}) -> {config_version}`, `resetParameters(code, {sku, expectedVersion}) -> {config_version}`.

- [ ] **Step 1: Write failing tests** in `setupForm.test.js` (`node:test`): snap clamps below/above, snaps 91.4→91 (step 1), 0.17→0.15 (step 0.05), keeps 0.15 exact; `changedValues` empty when unchanged, only the edited key otherwise; `lockExpired` false at 4:59, true at 5:00, true when `unlockedAt` null, resets on `lastEditAt`; `pullStatus` for the three states incl. singular/plural seconds and "Not seen yet".
- [ ] **Step 2: Run** `node --test --test-isolation=none src/pages/digitalTwin/setupForm.test.js` — Expected: FAIL (module missing). Add the file to the `package.json` test script.
- [ ] **Step 3: Implement** `setupForm.js` and the three API wrappers (`apiClient.put(…/parameters, {sku, values, expected_version})`, `apiClient.post(…/parameters/reset, null, {params:{sku, expected_version}})`).
- [ ] **Step 4: Run** the test file, then `npm test` — Expected: all pass.
- [ ] **Step 5: Commit** `feat(digi-twin): setup form logic and parameter API client`.

### Task 3: Station panel tabs + `StationSetup`

**Files:**
- Create: `pages/digitalTwin/StationSetup.jsx`, `StationSetup.module.css`, `useWriteLock.js`
- Modify: `StationPanel.jsx` (tab row; wider panel on the setup tab), `StationPanel.module.css`, `TwinViewer.jsx` (nothing if props suffice)

**Interfaces:**
- Consumes: `fetchParameters/applyParameters/resetParameters`, `setupForm.js`, `apiErrorMessage` from `@/api/client`, `live.now`, the `device` row (`config_version`, `config_pulled_*`, `last_ok`, `last_serial_number`, `last_defect_class`, `last_cycle_time_ms`, `last_measured_at`, `online`).
- Produces: `<StationSetup obj={…} device={…} canEdit={bool} />`; `useWriteLock({canEdit}) -> {locked, unlock(), touch(), lock()}` (re-evaluates `lockExpired` every 1 s while unlocked; unlocking is only possible when `canEdit`).

- [ ] **Step 1: Implement `useWriteLock`** (no test file: its logic is `lockExpired`, already tested) and `StationSetup`: `useQuery(['twin-params', code, sku?])` (poll 5 s so Pending→Applied updates); local `edited` state seeded from `initialValues`, **reseeded only when the server version changes and nothing is dirty** (so polling never overwrites typing); each parameter row: label, key, unit, range slider + number box (`snap` on blur/change), "was N" when dirty; **Apply parameters** (disabled unless `changedValues` non-empty, unlocked, `canEdit`) → `applyParameters` with `expectedVersion = data.config_version`; **Reset defaults** → `window.confirm`-style MUI dialog, then `resetParameters`; 409 → inline alert "Someone else changed these values." + **Reload values** (refetch, keep typed values until clicked); status chip from `pullStatus`; **Live outputs** block (Part_OK from `last_ok` → true/false, Serial_Number, Defect_Class or "None", Cycle_Time_Ms, measured time); recipe line (`GET /devices/{code}/recipes` for the active SKU). Empty states: no `obj.device_code` → "This camera is not linked to a device"; no parameters → "No parameters defined — add them in Config & setup". Non-admin: all inputs read-only, no lock button, text "Read only".
- [ ] **Step 2: Wire the tabs** in `StationPanel`: header keeps code/name/chip; below it a two-button tablist `Live inspection | Engineering setup` (`role="tablist"`, arrow-key and click switching); Live tab = today's content unchanged; Setup tab renders `StationSetup`; panel width 320px → 380px on the Setup tab; Escape behaviour unchanged (zoom first, then panel).
- [ ] **Step 3: Verify in the browser** (scratch DBs, backend :8099, vite :5174, simulator, as in phase 3): move a slider, Apply → chip "Pending", simulator pulls → "Applied"; stale edit (change value via `curl` PUT, then Apply in UI) → 409 alert and typed value kept; lock expires (temporarily set `LOCK_MS` through a test hook is not allowed — instead wait by faking `Date.now` in the page via `javascript_tool`); non-admin sees read-only. Screenshot the setup tab. Run `npm test` and `npm run build`.
- [ ] **Step 4: Commit** `feat(digi-twin): engineering setup tab beside the live inspection`.

---

## Phase 5 — three sub-pages

### Task 4: Shell — toolbar buttons, routes, scene carried in the URL

**Files:**
- Create: `pages/digitalTwin/twinLinks.js`, `twinLinks.test.js`, `TwinSubShell.jsx`, `useTwinSelection.js`
- Modify: `router/routes.jsx`, `DigitalTwinPage.jsx`, `DigitalTwin.module.css`, `package.json`

**Interfaces:**
- `twinPath(sub: 'line'|'stations'|'alerts'|'setup', layoutId: number|null) -> string` → `/digital-twin`, `/digital-twin/stations`, … each with `?layout=<id>` when `layoutId` is a positive integer.
- `parseLayoutParam(search: string) -> number|null` (positive integer only; `abc`, `0`, `-3`, `1.5`, `''` → null).
- `useTwinSelection({layoutParam}) -> {line, layouts, layoutId, isPending, isError, error}` (queries `['twin-lines']`, `['twin-layouts', line.code]`; `layoutId` = param if it is one of the layouts, else the first).
- `<TwinSubShell title active layoutId>{children}</TwinSubShell>`: header with **← 3D line** (`Link` to `twinPath('line', layoutId)`), the title, and the three section buttons with the active one marked `aria-current="page"`.

- [ ] **Step 1: Write failing tests** for `twinPath` (all four subs, with and without layout, `NaN`/`0`/negative ignored) and `parseLayoutParam`. **Run** — Expected FAIL; add to the test script.
- [ ] **Step 2: Implement** `twinLinks.js`, `useTwinSelection.js`, `TwinSubShell`; routes `digital-twin/stations|alerts|setup` (each `page(Component, canvas)`, `handle: { title }`) — placeholder components until Tasks 5–7 (a heading only).
- [ ] **Step 3: `DigitalTwinPage`**: initial `layoutId` from `useSearchParams` (`parseLayoutParam`); on scene change `setSearchParams({layout: id}, {replace: true})`; toolbar gets three buttons **Live Stations · Alerts · Config & setup** (`Link`s with `twinPath(…, activeLayoutId)`), hidden while `editing`. The unsaved-changes blocker keeps comparing pathnames only.
- [ ] **Step 4: Run** `npm test`, `npm run build`; browser: buttons visible, each opens its page with `?layout=` kept, back button returns to the same scene, deep-link `?layout=<id>` opens that scene.
- [ ] **Step 5: Commit** `feat(digi-twin): sub-page shell, routes and toolbar buttons`.

### Task 5: Live Stations page

**Files:**
- Create: `pages/digitalTwin/stationBoard.js`, `stationBoard.test.js`, `stationFormat.js`, `LiveStationsPage.jsx`, `StationCard.jsx`, `StationBoard.module.css`
- Modify: `StationPanel.jsx` (import `count/percent/ms` from `stationFormat.js`), `package.json`

**Interfaces:**
- `stationFormat.js`: `count(v)`, `percent(v)`, `ms(v)` (moved verbatim from `StationPanel.jsx`).
- `boardCards(scene, byCode: Map) -> Card[]` where `Card = {id, label, code|null, folder|null, device|null, state: 'live'|'offline'|'unlinked'}`; only `type === 'camera'` objects, sorted by label (natural order: ST-2 before ST-10); `state` = `unlinked` when no `device_code` or device missing, `offline` when `device.online` is false, else `live`.
- `verdictFor(card, figures) -> {kind: 'pass'|'fail'|'none', defect: string|null, serial: string|null}` — `none` for non-live cards (an offline card never shows a verdict as live); defect/serial from `device.last_defect_class` / `last_serial_number`.
- `<StationCard card live canEdit />` reusing `useStationImage`, `stationFigures`, `StationHistory`, `useBlobUrl`.

- Backend needs no change here: `/overview` and `/devices` rows already carry `last_serial_number`, `last_defect_class`, `ip_address`, `port` (checked in `v_device_live`).

- [ ] **Step 1: Write failing tests** for `boardCards` (filters non-cameras, natural sort, the three states) and `verdictFor` (offline ⇒ none even when `last_ok` true; fail carries defect and serial; pass has serial, no defect).
- [ ] **Step 2: Run** — Expected FAIL; add to the test script.
- [ ] **Step 3: Implement** modules, `LiveStationsPage` (uses `useTwinSelection`, the scene via `useTwinDocument({layoutId})` read-only, `fetchTwinOverview` polled 5 s, `useTwinLive`): grid like photo 3 — header (code, name, address chip from `device.ip_address:port`), image, large **OK · PASS / NG · REJECT** verdict block (text + colour, never colour alone), serial and defect, Pass/Fail/Yield/Cycle tiles, state line (recipe label, "last seen x s ago"), *Earlier images*, enlarge; offline card dimmed with "Offline since <time>"; empty scene → "No cameras in this scene"; 2×2 grid ≥ 1100 px, one column below.
- [ ] **Step 4: Browser verify** with the simulator (2×2 board, an NG card, offline card after stopping the simulator, narrow viewport). Run `npm test` + `npm run build`.
- [ ] **Step 5: Commit** `feat(digi-twin): Live Stations page`.

### Task 6: Alerts page (mock)

**Files:**
- Create: `pages/digitalTwin/alertsFixture.js`, `alertsModel.js`, `alertsModel.test.js`, `AlertsMockPage.jsx`, `AlertsMock.module.css`
- Modify: `package.json`

**Interfaces:**
- `alertsFixture.js` default-exports ≥ 12 sample rows `{id, title, detail, station, stationName, at (ISO), level: 'warning'|'critical', status: 'active'|'acknowledged'}`.
- `alertRows(fixture, now) -> Row[]` sorted newest first with `levelLabel` ("Warning"/"Critical"), `statusLabel`, `timeLabel`; `inspectTarget(row, layoutId) -> string` = `twinPath('line', layoutId) + station query` → `/digital-twin?layout=<id>&station=<code>` (the 3D page ignores `station` for now).

- [ ] **Step 1: Write failing tests**: newest-first order, labels, unknown level falls back to "Warning", `inspectTarget` encodes the station code and keeps the layout.
- [ ] **Step 2: Run** — FAIL; add to test script. **Step 3: Implement.** Page content: a visible banner **"Preview — sample data. Live alarms are on the Alarms page."** with a link to `/alarms`; a table (message + detail, station, time, severity chip, status, **Inspect 3D** link) laid out as photo 5. **No API calls, no store writes.** Add a test (`alertsMock source has no api import`) that reads the two source files and asserts they do not import from `@/api`.
- [ ] **Step 4: Run** `npm test`, `npm run build`; browser check. **Step 5: Commit** `feat(digi-twin): Alerts page mock for future implementation`.

### Task 7: Backend — setup target storage

**Files:**
- Modify: `sch_digi_twin.sql`, `digi_twin/models.py`, `digi_twin/errors.py`, `digi_twin/__init__.py`
- Create: `digi_twin/setup_targets.py`
- Test: `tests/test_digi_twin_setup.py` (extend)

**Interfaces:**
- DDL: `setup_targets(device_id integer PRIMARY KEY REFERENCES devices ON DELETE CASCADE, datasource_id integer NOT NULL CHECK (datasource_id >= 1), table_name text NOT NULL, key_col text NOT NULL, key_val text NOT NULL, param_columns jsonb NOT NULL DEFAULT '{}', sku_col text, recipe_id_col text, recipe_label_col text, updated_by text, updated_at timestamptz DEFAULT now())`; `setup_writes(id bigserial PK, device_id integer REFERENCES devices ON DELETE CASCADE, ts timestamptz DEFAULT now(), username text, datasource_id integer, table_name text, key_col text, key_val text, sku text, old_values jsonb, new_values jsonb, ok boolean NOT NULL, message text)` + index `(device_id, ts DESC)`; both added to conftest `_DATA_TABLES` truncate list.
- `errors.WriteFailed(Exception)` → HTTP 502 handler in `__init__.py`.
- `models.SetupTargetIn`: `datasource_id: int = Field(ge=1)`, `table_name`, `key_col`, `key_val: str`, `param_columns: dict[Code, str]`, `sku_col|recipe_id_col|recipe_label_col: str | None`; a shared `_name` validator accepting any 1–63 char string without NUL/control chars (no alphabet rule); `key_val` 1–200 chars.
- `setup_targets.get_target(conn, device_id) -> dict | None`, `put_target(conn, device_id, spec: dict, user: str) -> dict`, `delete_target(conn, device_id) -> None`, `log_write(conn, device_id, *, user, target: dict, sku, old, new, ok, message) -> None`, `list_writes(conn, device_id, limit=10) -> list[dict]`.

- [ ] **Step 1: Write failing tests**: model accepts "Station Setup" / Thai names, rejects empty, 64 chars, NUL, `datasource_id` 0; `put_target` then `get_target` round-trips; second `put` replaces (one row per device); `delete_target` idempotent; `log_write` rows come back newest first and capped by `limit`; deleting the device cascades both tables.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `tests/test_digi_twin_setup.py` — pass. **Step 5: Commit** `feat(digi-twin): setup target and write-log storage`.

### Task 8: Backend — the guarded plant write (`plant_write.py`)

**Files:**
- Create: `scada-mml-backend/digi_twin/plant_write.py`
- Test: `tests/test_digi_twin_plant_write.py` (new; `conftest_digi_twin` gains `plant_table` helper — see step 1)

**Interfaces:**
- `plant_conn(datasource_id: int)` — `@contextmanager` yielding `(conn, schema)`; production implementation delegates to `db.tables._table_source_conn(datasource_id)`; tests monkeypatch it. Raises `Invalid("Data source id is required")` for `None`/`0`/negative **before** touching any pool, and `Invalid("This data source is the portal's own database")` when the saved source's host/port/database equal the app database (`config.APP_DB_*`) — the sensitive-table list only names some app tables, so the app database as a whole is off limits (`_is_app_database(ds: dict) -> bool`, host compared case-insensitively with `localhost`/`127.0.0.1`/`::1` treated as equal).
- `list_tables(datasource_id) -> list[str]` — base tables of the source's schema minus `db.tables.SENSITIVE_TABLES`.
- `list_columns(datasource_id, table) -> list[{"name", "data_type", "numeric": bool}]` — `Invalid("Unknown table")` if not listed.
- `WritePlan` dataclass: `table, key_col, key_val, assignments: list[tuple[str, Any]], warnings: list[str]`.
- `make_plan(conn, schema, target: dict, *, values: dict[str, float], sku: str|None, recipe: dict|None) -> WritePlan` — validates against `information_schema.columns` of that schema: table exists and is not sensitive; key and every mapped column exist; no mapped column equals the key; no column mapped twice; parameter columns are numeric types; `sku_col`/`recipe_label_col` text-like; `recipe_id_col` numeric or text; a mapped parameter missing from `values` is skipped with a warning; zero assignments → `Invalid("Nothing to write")`; a non-integer value for an integer column → warning.
- `preview(target, *, values, sku, recipe) -> {"table","key_col","key_val","matched": int, "changes": [{"column","old","new"}], "warnings": [...]}` — read-only (`SELECT … WHERE key`), never writes.
- `execute(target, *, values, sku, recipe) -> {"old": {...}, "new": {...}}` — one transaction: `SET LOCAL lock_timeout = '3s'`, `SELECT cols FROM t WHERE key = %s FOR UPDATE`; if rows ≠ 1 → rollback, `Invalid(f"Key matched {n} rows; expected exactly 1")`; then `UPDATE t SET c1=%s,… WHERE key = %s`; `rowcount != 1` → rollback + same error; commit. All identifiers via `psycopg.sql.Identifier(schema, table)` / `Identifier(col)`; all values bound. `psycopg.errors.InsufficientPrivilege` and other `psycopg.Error` → rollback, `WriteFailed(<first line of the database message>)`.

- [ ] **Step 1: Write failing tests** against the scratch database acting as the plant: helper `plant_table(conn, name="recipe_cfg", cols=…, rows=…)` creates a table in `public`; fixture monkeypatches `plant_write.plant_conn` to yield a separate connection to the scratch DB and schema `public`. Tests: `test_execute_updates_exactly_the_mapped_row` (other rows untouched; old/new returned); `test_key_matching_zero_rows_changes_nothing`; `test_key_matching_two_rows_changes_nothing_and_says_so` (non-unique key; both rows unchanged); `test_integer_key_column_accepts_text_key_value`; `test_injection_table_name_is_refused` (`recipe_cfg"; DROP TABLE recipe_cfg;--` → `Invalid`, table still exists); `test_schema_qualified_table_is_refused` (`public.recipe_cfg`, `other.users` → `Invalid`); `test_sensitive_table_refused` (create a table named like a `SENSITIVE_TABLES` member, e.g. `users`); `test_unknown_column_refused`; `test_mapping_the_key_column_is_refused`; `test_text_column_for_a_parameter_refused`; `test_datasource_none_zero_negative_refused_before_any_connection` (monkeypatch `plant_conn` to fail the test if reached); `test_app_database_datasource_refused` (a datasource row whose host/port/dbname equal `config.APP_DB_*` → `Invalid`, also with host spelled `127.0.0.1` or `LOCALHOST`); `test_preview_never_writes` (counts via a second connection); `test_missing_parameter_value_is_skipped_with_warning`; `test_nothing_to_write_refused`; `test_read_only_role_gets_writefailed_and_nothing_changed` (create a `LOGIN` role with SELECT only using the admin connection, connect as it in the fake `plant_conn`; skip if the role cannot be created; drop the role afterwards); `test_unusual_but_real_names_work` (table "Recipe Cfg (copy)", column "ค่า score").
- [ ] **Step 2: Run** `pytest tests/test_digi_twin_plant_write.py -q` — Expected FAIL (module missing).
- [ ] **Step 3: Implement** `plant_write.py` as specified. **Step 4: Run** — Expected all pass (or the role test skipped, stated in the ledger). **Step 5: Commit** `feat(digi-twin): guarded single-row write to a data source table`.

### Task 9: Backend — setup-target routes

**Files:**
- Modify: `digi_twin/routers/admin.py`, `digi_twin/models.py` (`WriteRequest`)
- Test: `tests/test_digi_twin_setup.py` (extend)

**Interfaces (all `Depends(require_admin)`, router already licence-gated):**
- `GET /datasources/{ds_id}/tables` → `{"tables": [...]}`; `GET /datasources/{ds_id}/tables/{table}/columns` → `{"columns": [...]}` (via `plant_write`; `Invalid`→422, unreachable source → 502 with the first line of the error).
- `GET /devices/{code}/setup-target` → `{"target": dict|None, "writes": [...last 10], "source_missing": bool}` (`source_missing` true when `db.get_datasource(id)` is None).
- `PUT /devices/{code}/setup-target` (`SetupTargetIn`) → stored target; `DELETE` → 204.
- `POST /devices/{code}/setup-target/preview` body `{sku: Code}` and `POST …/write` body `{sku: Code}` — **values, recipe and target are read from `digi_twin` on the server; nothing the client sends reaches the plant** except the SKU code. `write` logs one `setup_writes` row for success **and** for failure, then returns `{"written": true, "old", "new"}`; failure maps `Invalid`→422 and `WriteFailed`→502 with the log row still written (`ok=false`, message).

- [ ] **Step 1: Write failing tests** (route functions called directly, `plant_write.plant_conn` faked as in Task 8): `test_write_uses_stored_values_not_request_values` (stored 91 vs any client value — model has no value field, assert `WriteRequest.model_fields == {'sku'}`); `test_write_logs_success_with_old_and_new`; `test_write_logs_failure_and_twin_values_stay` (read-only role → 502, `setup_writes.ok == false`, `parameter_values` unchanged); `test_target_for_deleted_datasource_reports_source_missing` (monkeypatch `db.get_datasource` → None); `test_routes_require_admin` (same dependency-inspection approach as the existing admin-gating test in `test_digi_twin_api.py`, covering all six new routes); `test_get_target_without_target_is_null`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** the three twin backend test files plus the full backend suite (with a throwaway `ENCRYPTION_KEY`) — Expected all pass. **Step 5: Commit** `feat(digi-twin): setup-target routes with preview and logged write`.

### Task 10: Config & setup page — SKUs, camera connection, recipes, parameter definitions

**Files:**
- Create: `pages/digitalTwin/setupModel.js`, `setupModel.test.js`, `ConfigSetupPage.jsx`, `SkuBar.jsx`, `CameraConfigCard.jsx`, `ParamDefsEditor.jsx`, `ConfigSetup.module.css`
- Modify: `api/digitalTwin.js`, `router/routes.jsx` (replace the placeholder), `package.json`

**Interfaces:**
- Pure: `validateDef(row) -> string|null` (key matches `^[A-Za-z0-9_.-]{1,64}$` — same `Code` rule as `models.Code`; label required; `min ≤ default ≤ max`; `step > 0`; numbers finite), `validateDefs(rows) -> {errors: Record<index,string>}` incl. duplicate keys; `validateConnection({name, ip_address, port}) -> string|null` (IPv4/hostname per backend `_host` rule: letters/digits/`.-` only, port 1–65535 or empty); `defsPayload(rows) -> ParamDefIn[]` (numbers, nulls for empty min/max/step).
- API wrappers (append to `digitalTwin.js`): `fetchSkus`, `createSku({code,name,description})`, `patchSku(code, changes)`, `deleteSku(code)`, `setActiveSku(line, sku|null)`, `fetchRecipes(code)`, `setRecipe(code, sku, {recipe_id, recipe_label})`, `updateDevice(code, changes)`, `putParamDefs(code, defs)`, `fetchDevices(line)`.

- [ ] **Step 1: Write failing tests** for the validators (each rule, duplicate keys, empty min/max allowed, `min>max` message names the row's key). **Run** FAIL; add to the test script.
- [ ] **Step 2: Implement** `setupModel.js` + API wrappers. **Step 3: Implement the page** (uses `useTwinSelection`, devices of the line from `fetchDevices`): **SkuBar** (select SKU, New SKU / Edit / Delete with confirm, "Set as active SKU" with confirm "changes every camera"); one **card per `vision_station` device** (not just those in the scene): name, IP, port, enabled → **Save connection**; recipe id + label for the selected SKU → **Save recipe**; **parameter definitions** table (`ParamDefsEditor`: add/remove/edit rows, inline errors from `validateDefs`) → **Save definitions**; **values for this SKU** with the same slider rows as `StationSetup` (extract the row component from Task 3 into `ParameterRow.jsx` if it is not already shared) → **Save values** (sends `expectedVersion`, 409 handled as in Task 3). Non-admin: everything read-only with "Only an administrator can change this." Each Save reports success/failure in a snackbar and invalidates the affected queries.
- [ ] **Step 4: Browser verify** (admin and operator): create a SKU, switch active SKU, edit definitions (bad row shows its error, nothing sent), save values, device pulls (simulator) and the card shows Applied. `npm test`, `npm run build`.
- [ ] **Step 5: Commit** `feat(digi-twin): Config & setup page (SKUs, connection, recipes, parameters)`.

### Task 11: Config & setup — data-source mapping, preview, Save & write

**Files:**
- Create: `pages/digitalTwin/targetForm.js`, `targetForm.test.js`, `SetupTargetDialog.jsx`, `WritePreviewDialog.jsx`
- Modify: `api/digitalTwin.js`, `CameraConfigCard.jsx`, `package.json`

**Interfaces:**
- API: `fetchPlantTables(dsId)`, `fetchPlantColumns(dsId, table)`, `fetchSetupTarget(code)`, `saveSetupTarget(code, target)`, `deleteSetupTarget(code)`, `previewSetupWrite(code, sku)`, `runSetupWrite(code, sku)`; datasources from the existing `fetchDatasources()` in `api/datasources.js`.
- Pure: `emptyTarget()`, `validateTarget(target, columns) -> {errors}` (source, table, key column and a non-empty key value required; at least one mapped column; no column used twice; key column not mapped; every chosen column exists in `columns`), `targetPayload(form) -> SetupTargetIn`, `previewLines(preview) -> string[]` ("recipe_cfg · where id = 7 · min_score: 90 → 92").

- [ ] **Step 1: Write failing tests** for `validateTarget` (each rule), `targetPayload` (empty optionals become null; param map only for filled rows), `previewLines` (changes, warnings, `matched != 1` yields a blocking first line "Key matched 0 rows — nothing will be written").
- [ ] **Step 2: Run** FAIL; add to the test script. **Step 3: Implement** modules and UI: card section **"Write to data source"** — status line (not set / `source missing` / target summary + last write time and result); **Set up…** opens `SetupTargetDialog` (data source select → table select → key column select + key value → for each parameter a column select, plus optional SKU, recipe id, recipe label columns; columns listed with type, numeric ones first for parameters); **Preview** (calls `previewSetupWrite`, shows `WritePreviewDialog`); **Save & write to data source** = (1) save values as in Task 10, (2) open the preview, (3) only after the user confirms there, `runSetupWrite`. Failure after a successful save shows "Saved here, not written to <source>: <reason>" with **Retry**; `matched != 1` disables the confirm button. Never write automatically after Apply.
- [ ] **Step 4: Browser verify** against a scratch plant database registered as a data source (a `recipe_cfg` table with an `id` key): write succeeds and the row changes; wrong key → blocked; a SELECT-only role → "Saved here, not written" with the database's message; deleting the data source → "source missing". `npm test`, `npm run build`.
- [ ] **Step 5: Commit** `feat(digi-twin): data-source mapping, preview and guarded write in Config & setup`.

### Task 12: Docs, memory and whole-branch verification

**Files:**
- Modify: `docs/CLAUDE.md` (digital-twin section + frontend layout line), `docs/MML_DEVELOPMENT.md` (§7.19a: setup tab, three pages, new routes, the plant-write rules), `C:\Users\milln\.claude\projects\C--dev\memory\digital-twin-module.md`

- [ ] **Step 1:** Update docs (new routes, tables `setup_targets`/`setup_writes`, `config_pulled_*`, the guarded write and its limits, `?layout=` convention). Repair, don't split, existing sentences.
- [ ] **Step 2:** Run the full backend suite (throwaway `ENCRYPTION_KEY`), `npm test`, `npm run build` — Expected: all green; state the counts.
- [ ] **Step 3:** Final browser pass across all four surfaces with admin and operator; stop only the processes you started (by command line), drop scratch databases, remove scratch files.
- [ ] **Step 4: Commit** `docs(digi-twin): phases 4 and 5`. Then final whole-branch review per the executing-plans skill.
