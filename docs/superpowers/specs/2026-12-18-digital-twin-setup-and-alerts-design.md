# Digital twin phases 4 and 5 — Engineering Setup, then Live Stations / Alerts / Config & Setup (revision 2, for approval)

Date: 2026-12-18. Status: **revised from your instructions — nothing approved, nothing built.**
Builds on phases 1–3 (`…-3d-line-design.md`, `…-station-panel-design.md`). Sources: the MERLIC photos in
`C:\dev\digi_twin\images`, your screenshot of the twin toolbar with three buttons, and the backend that exists.

## What changed since revision 1
- Phase 4 comes **first** and sits **beside the live inspection**, not on a separate page.
- Phase 5 is **three sub-pages** opened from three buttons on the twin toolbar: **Live Stations**, **Alerts**, **Config & setup**.
- **Alerts is a mock** for now (real alerts stay on the existing `/alarms` page).
- **Config & setup writes** camera parameters and SKU recipes **into a table of a selected data source**.
- Dropped from revision 1: Overview dashboard, global search, SSE push, parameter history, Pause Line / Sync RTE, auto-tour.

---

# Phase 4 — Engineering Setup beside the live inspection

## Intent
When you click a camera you already get the live inspection (image, verdict, counts). Engineering Setup is the **second tab of
that same panel**: *Live inspection | Engineering setup*. An admin sets what this camera inspects against (tolerance
parameters per SKU) and sees whether the device took the change. Operators and viewers see the values read-only.

## Goals / non-goals / anti-goals
- Goals: sliders + number boxes per parameter for the line's active SKU; **Apply parameters** and **Reset defaults**; a
  **Write access: LOCKED/UNLOCKED** switch; a **Pending / Applied · 12 s ago / Not seen yet** status; the **live outputs** block
  (Part_OK, Serial_Number, Defect_Class, Cycle_Time_Ms, image size) from the last result; the camera's recipe for the SKU.
- Non-goals: the portal calling cameras; defining new parameters (done in phase 5 Config & setup); change history.
- Anti-goals: a slider that looks saved but isn't; two admins silently overwriting each other; any non-admin write.

## Approach
1. **Tab inside the station panel — chosen.** It is literally "beside the live inspection": one click on a camera, two tabs,
   same header (code, name, online chip). Reuses the panel shell and live hooks from phase 3.
2. A separate page per camera — rejected: duplicates the Config & setup page (phase 5) and loses the 3D context.

## Design
- **Setup tab** (`StationSetup.jsx`): left *Tolerance parameters* (label, key, unit; slider + number box from `min/max/step`;
  changed values highlighted, "was 90"); right *Live outputs*. Buttons **Apply parameters** (disabled until something changed)
  and **Reset defaults** (confirm). A camera with no parameter definitions shows "No parameters defined — add them in Config & setup".
- **Write lock:** admin-only button; unlocking asks for a click-confirm, re-locks after 5 minutes without edits or on leaving.
  It guards against accidents; **the server enforces admin on every write regardless.**
- **Apply:** one request saves the values for the active SKU and bumps `config_version` (existing behaviour); devices pull it.
  New backend: `devices.config_pulled_version` / `config_pulled_at`, set when the device calls `GET /ingest/config`, so the UI can
  say *Pending* (device has not pulled the latest) or *Applied*.
- **Stale edits:** `PUT …/parameters` takes `expected_version`; a mismatch returns **409** and the tab offers "Reload values".
  Server also checks the `step` (min/max are already checked).
- **Backend changes (small):** two device columns (idempotent DDL), `/ingest/config` records them, `expected_version`, step
  check, and `/devices*` returns `config_version` + pulled fields. Everything else reused.

## Tasks (detailed test-first plan written after you approve)
1. Backend: pulled-version tracking, `expected_version` 409, step validation (+ tests).
2. Frontend api + pure logic (`setupForm.js`: dirty diff, clamp/snap, lock timer, Pending/Applied label) with `node --test`.
3. Station panel gets tabs; `StationSetup` with sliders, Apply / Reset, lock, 409 handling.
4. Live outputs block + recipe line; read-only view for non-admins.
5. Browser verification with the simulator (change slider → Pending → simulator pulls → Applied), docs, memory.

---

# Phase 5 — three sub-pages

## Shell and navigation
Three buttons added to the twin toolbar, next to the scene picker (as in your screenshot): **Live Stations · Alerts · Config & setup**.
Each opens a sub-page under `/digital-twin/…` with the same header and a **← 3D line** button back to the scene.

| Button | Route | Page |
|---|---|---|
| Live Stations | `/digital-twin/stations` | live camera panels only, full detail |
| Alerts | `/digital-twin/alerts` | **mock**, shaped like photo 5 |
| Config & setup | `/digital-twin/setup` | all cameras' parameters + SKU recipes, written to a data-source table |

Same shell as phases 2–3 (React Router nested routes, MUI + CSS Modules); no new dependency.

## 5a. Live Stations
**Intent:** a wall-board of every camera: nothing but the live inspection, larger and with more detail than the 3D popup.
- One card per **camera object of the selected scene** (so scene and board always agree), laid out as photo 3: station code + name +
  address chip, the **newest image** (phase 3 reader), big **OK·PASS / NG·REJECT** verdict with defect class and serial,
  **Pass / Fail / First-pass yield / Cycle** tiles, state line (recipe, last seen, "x s ago"), **Earlier images**
  (phase 3 history) and enlarge.
- Reuses `useStationImage`, `stationFigures`, `StationHistory`; adds `serial`/`defect_class` from the latest result.
- 1–4 cameras: 2×2 grid; more: scrolls. Offline camera: card dimmed with "Offline since …", never a stale verdict as if live.
- Read-only for everyone; reset-counters is not included (not requested).

## 5b. Alerts (mock — future implementation)
- Static, clearly **labelled "Preview — sample data"**, laid out as photo 5: message + detail, station, time, severity chip
  (Warning/Critical), device status, **Inspect 3D** button.
- Sample rows come from a local fixture file (`alertsFixture.js`, like `apFixtures.js`); **no API calls, no data written, no
  badge counts.** *Inspect 3D* navigates to `/digital-twin?station=<code>`, which the 3D page does **not** act on yet.
- A link "Open live alarms" goes to the existing `/alarms` page. The row/column model is written so the real
  `GET /events` (already exists) can replace the fixture later.

## 5c. Config & setup
**Intent:** one admin page to define **how each camera inspects** (parameters and SKU recipes) and to push those values
**into a table of a selected data source**, so the plant's own system sees them.

### Content (admin edits, others read-only)
- **SKU bar:** choose / create / edit SKUs; set the line's active SKU (confirm — it changes every camera).
- **Per camera card** (like photo 6 + 4): name, IP, port, enabled; recipe id + label for the selected SKU;
  **parameter definitions** (key, label, unit, min, max, step, default) and the **values for this SKU**.
- **Save** = stored in `digi_twin` (devices pull as today). **Save & write to data source** additionally mirrors to the plant table.

### Write to a selected data source (the part that needs your review)
- **Target mapping** per camera, set once by an admin: **data source** (from the existing `datasources` list) → **table** (from
  the schema browser the app already has) → **key column + key value** (identifies the one row for this camera) → **column for
  each parameter, plus optional columns for SKU code and recipe id/label**.
- **Write = `UPDATE <table> SET <mapped columns> WHERE <key col> = <key value>` — nothing else.** Safeguards:
  - admin only, server-side; licence-gated like other data routes;
  - table and column names are **checked against the datasource's real schema** (`information_schema`) and quoted as
    identifiers; values are bound parameters and must be numbers for parameters; no free-text SQL anywhere;
  - the statement must change **exactly one row**, otherwise it is rolled back and the page says "key matched N rows";
  - a **Preview** shows the exact table, key and values before writing, and a confirm dialog repeats them;
  - **never INSERT, DELETE or DDL**; never fans out to more than the one chosen source; the datasource account must itself
    be allowed to UPDATE that table (a refusal is shown as the database's own message);
  - each write is logged in a new `digi_twin.setup_writes` table (who, when, camera, source, table, key, old → new values, result).
- Stored in a new `digi_twin.setup_targets` table (`device_id`, `datasource_id`, `table_name`, `key_col`, `key_val`,
  `columns jsonb`). Datasource ids live in the app database, so no foreign key; a deleted source shows as "source missing".
- If the plant write fails after the `digi_twin` save succeeded, the save **stays** and the page shows "Saved here, not written to
  <source>: <reason> — Retry". The two stores are not transactional with each other; the log records the true state.

## Tasks (outline)
1. Shell: toolbar buttons, nested routes, back button, shared header.
2. Live Stations page (+ serial/defect in the latest-result payload if missing).
3. Alerts mock page + fixture + labelling.
4. Backend: `setup_targets`, `setup_writes`, mapping validation (against real schema), guarded single-row UPDATE, preview endpoint (+ tests, including injection, wrong table/column, 0 and 2 matched rows, read-only account).
5. Config & setup page: SKU bar, camera cards, parameter definitions editor.
6. Mapping dialog, Preview, Save & write, error/Retry states.
7. Browser verification against a scratch plant database (write succeeds, wrong key refused, read-only account refused), docs, memory.

---

# Decisions for you — change any (my recommendation first)

| # | Question | Recommendation | Alternative |
|---|---|---|---|
| A | "Engineering setup beside live inspection" = second tab in the camera panel? | Yes | a side-by-side layout in the same panel, or a separate page |
| B | Phase 4 vs Config & setup overlap: phase 4 edits **values for the active SKU on one camera**; Config & setup edits **definitions, SKUs, recipes, connection and the data-source mirror** for all cameras | Keep the split | Phase 4 tab also mirrors to the data source |
| C | Data-source write: **UPDATE of one mapped row only**, preview + confirm, logged, rolled back unless exactly 1 row | Yes | allow INSERT-if-missing (upsert) — needs a unique key and a stronger review |
| D | Write only when the admin presses **Save & write**, never automatically on every Apply | Yes | auto-mirror on every Apply |
| E | Alerts mock: sample fixture, no API | Yes | read the real `/events` (read-only) behind the same layout |
| F | Live Stations shows the cameras of the **selected scene** | Yes | all cameras of the line |
| G | English only, like the other twin pages | Yes | EN/TH |

## Constraints (all phases)
Separate module (own settings, pool, schema `digi_twin`); Monitor, `datasources` fan-out and `SymbolBindingDialog.jsx` untouched;
no new dependency; images are never deleted; admin-only writes enforced server-side; device keys shown once and never logged;
the data-source write path is the **only** new write into a plant database and is limited as described above.
Execution as before: test first, one commit per task, verification in the browser against scratch databases.
