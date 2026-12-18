# Digital twin phases 4 and 5 — Engineering Setup, then Overview and Alerts (design, for revision)

Date: 2026-12-18. Status: **draft for your revision — nothing approved, nothing built.**
Builds on phases 1–3 (`…-3d-line-design.md`, `…-station-panel-design.md`). Sources: the six MERLIC photos in
`C:\dev\digi_twin\images` and the backend that already exists.

> **You did not define phase 5.** I assumed it is what the photos show and phases 1–4 leave out: the **Overview dashboard**
> (OK/NG donut, yield trend, totals), the **Alerts list**, the **Production Run station grid**, search, and live push (SSE).
> If you meant something else, say so and I will rewrite section B.

## What the photos show (and what already exists)

| Photo | MERLIC screen | Backend today | Missing |
|---|---|---|---|
| 3 (`…557`) | **Production Run**: four station cards — big OK·PASS / NG·REJECT verdict, serial, defect, Pass / Fail / First-pass yield / Cycle, layer picker, reset | `v_device_live`, `/devices/{code}/live`, `reset-counters`, images | the page |
| 4 (`…558`) | **Engineering Setup**: per station, "MVApp Tolerance Parameters" sliders (e.g. Min_Score_Pct 90 %), **Write Access: LOCKED**, *Apply Parameters*, *Reset Defaults*, and "Live REST interface outputs" (`Part_OK, Serial_Number, Defect_Class, Cycle_Time_Ms, Station_Image 1280×960`) | `parameter_defs/values`, `PUT …/parameters` (bumps `config_version`), `POST …/parameters/reset`, last result `outputs` | the page; "did the device take it?" status; stale-edit protection |
| 5 (`…559`) | **Alerts**: message, station, time, Warning/Critical, Active, **Inspect 3D**; red badge "40" | `twin_events`, `GET /events`, `POST /events/{id}/ack`, NG streak → critical | page, badge count, search, deep link |
| 6 (`…560`) | **Recipes, MVApp & Station Connection Settings**: station name, IP, port, connection mode, default recipe id, recipe label, *Save & Apply*, *Test & Fetch /api/v1/recipes* | `devices` PATCH (name, ip, port, enabled), `PUT /devices/{code}/recipes/{sku}` | page; *Test & Fetch* needs a decision (D2) |
| 1 (`…553`) | **Overview**: OK/NG donut, first-pass-yield trend, total inspected, rejects, avg latency, auto-tour | `/overview` (KPIs, yield trend, events) | the page; auto-tour not planned |

Almost all backend exists. Phase 4 adds a small amount; phase 5 adds search/count endpoints and the push stream.

---

# A. Phase 4 — Engineering Setup

## Intent
An admin sets what each station **inspects against** — tolerance parameters per product (SKU), the station's name, address and
recipe — and sees whether the device **took the change**. Operators and viewers can look but not change.

## Goals / non-goals / anti-goals
- Goals: per-station parameter sliders with Apply and Reset Defaults; a write lock that must be opened on purpose; a visible
  *Pending / Applied* status per station; station connection settings; defining the parameters a station has; the line's active
  SKU and each station's recipe per SKU; the live "outputs" block from the last result.
- Non-goals: the portal calling cameras (D2); a MERLIC protocol; parameter change history table (D6); Pause Line / Sync RTE buttons (D8).
- Anti-goals: a slider that looks saved but isn't; two admins silently overwriting each other; a device key shown twice;
  any non-admin write path.

## Approach (my pick, others rejected)
1. **A new page `/digital-twin/setup`, reached from tabs at the top of the twin pages (`3D line · Setup · …`) — chosen.**
   Keeps the 3D page untouched; every tab shares the same line/scene header pattern.
2. Setup inside the 3D inspector — rejected: tolerance sliders for four stations need room and a side-by-side view like the photo.
3. A modal per station — rejected: no way to compare stations.

## Design
**Page.** One card per station (like photo 4): header (code, name, address chip, recipe, *Running/Offline*, **Pending/Applied**),
left *Tolerance parameters* (label, key, unit; slider + number box bound to `min/max/step`; dirty values highlighted),
right *Live outputs* (from `/devices/{code}/live`: Part_OK, Serial_Number, Defect_Class, Cycle_Time_Ms, image size).
Buttons: **Apply parameters** (disabled until something changed), **Reset defaults** (confirm dialog). A second tab on each card
or a dialog holds *Connection* (name, IP, port, enabled, recipe id + label for the selected SKU) and *Define parameters*
(admin: add / edit / remove a parameter with key, label, unit, min, max, step, default).
A **SKU selector** at the top shows the line's active SKU (admin can switch it; confirm, because it changes every station's values).

**Write lock.** A "Write access: LOCKED / UNLOCKED" button (admin only). Locked = every control read-only. Unlocking is a click
plus confirmation; it **relocks after 5 minutes without edits** and when you leave the page. This is a safeguard against
accidents, **not security**: the server enforces admin on every write regardless (D3).

**Apply semantics.** *Apply* = one request that saves the values for the active SKU and bumps `devices.config_version`.
The portal never pushes to a device; devices pull `GET /ingest/config` and see the new version (existing behaviour).
New: the backend records **which version the device last pulled** (`devices.config_pulled_version`, `config_pulled_at`, set in
`GET /ingest/config`), so the card shows *Pending* (device has not pulled the latest) or *Applied · 12 s ago*, and *Not seen yet*.

**Stale-edit protection.** *Apply* carries the `config_version` the page loaded; if it changed meanwhile → **409** and the card
offers "Reload values" (same idea as scene revision). Values outside `min/max` are already refused server-side (422); the **`step`** check is new, so a slider is not the only guard.

**Backend changes (small).** Add the two `devices` columns (idempotent DDL); `GET /ingest/config` records them;
`PUT /devices/{code}/parameters` takes `expected_version` and checks `step` (bounds already checked); `/devices` and `/devices/{code}/live`
return `config_version`, `config_pulled_version`, `config_pulled_at`. Everything else is reused.

## Tasks (outline — the detailed test-first plan is written after you approve)
1. Backend: pulled-version tracking, `expected_version` 409, `step` validation (+ tests).
2. Frontend api + pure logic: parameter form model (dirty diff, clamp/snap to step), lock timer, Pending/Applied label (`node --test`).
3. Setup page shell: route, tab bar shared with the 3D page, line/SKU header.
4. Station card: sliders, Apply / Reset, lock, 409 handling.
5. Live outputs block and Connection form (name, IP, port, enabled, recipe).
6. Define-parameters editor; active-SKU switch.
7. Browser verification with the simulator (change a slider, see Pending, simulator pulls, see Applied), docs, memory.

---

# B. Phase 5 — Overview and Alerts (assumed scope)

## Intent
See the whole line at a glance and deal with problems: what is the yield, which station is failing, which alerts are open,
and jump from an alert to the station in 3D.

## Goals / non-goals / anti-goals
- Goals: **Overview** (OK/NG donut, first-pass-yield trend, total inspected, rejects, average cycle time); **Alerts** page with
  filters, acknowledge, and **Inspect 3D**; an alert **count badge** on the Digital Twin sidebar entry; the **Production Run**
  grid of station cards (verdict, serial, defect, counters); a **search** box (station, recipe, result id / serial); live updates by push.
- Non-goals: auto-tour; exporting reports; Thai translation (D9); retention/purge (you said never delete images — disk growth is yours to watch).
- Anti-goals: an alert that cannot be acknowledged by an operator; a count that disagrees with the list; a dashboard that freezes
  silently when the push stream drops.

## Approach
Same shell as phase 4: new tabs **Overview · Stations · Alerts** next to **3D line · Setup**. Charts use the existing ECharts
wrapper (`components/charts/EChart.jsx`), no new dependency.
- **Live updates: polling now, push (SSE) as a separable last task** (D7). Polling already works (2–5 s). SSE adds: a single
  Postgres `LISTEN digi_twin_events` thread fanning out to subscribers; the browser reads it with `fetch` + a stream reader so it can send the Bearer
  token (`EventSource` cannot); automatic fallback to polling when the stream drops. **Risk:** IIS/ARR buffers responses by default, so
  the stream must be tested through IIS before it is trusted; polling remains the safety net.

## Design
- **Overview:** `GET /overview` already returns line KPIs, device live state, hourly yield trend and recent events. Donut = pass vs fail
  counters; trend = `yield_trend` with the SLA line (default 98 %, setting on the line is out of scope — constant first);
  tiles = total, rejects, first-pass yield, average cycle ms.
- **Stations (Production Run):** four-up (or N-up) cards: image (phase 3 reader), verdict panel (OK·PASS green / NG·REJECT red with defect
  class, text not colour alone), Pass / Fail / Yield / Cycle, reset-counters (operator/admin, confirm).
- **Alerts:** table (message, station, time, severity, state **Active** = unacknowledged / **Acknowledged by …**), filters
  (open only, severity, station), paging, per-row **Acknowledge** (operator/admin) and **Inspect 3D** →
  `/digital-twin?station=ST-02` selects that camera and opens its panel. New `GET /events/count` for the badge (open, per severity);
  `GET /events` gains severity / text filters and `before_id` paging.
- **Search:** `GET /search?q=` → stations (code/name), recipes (label), results (id or serial), each with a deep link.
- **Push (last task):** `GET /events/stream` (Bearer, `text/event-stream`, heartbeat every 15 s); client hook with backoff and a visible
  "Live / Reconnecting / Polling" chip.

## Tasks (outline)
1. Backend: `events/count`, event filters + paging, `search` (+ tests).
2. Overview page: KPI tiles, donut, yield trend; pure helpers tested.
3. Alerts page: table, filters, acknowledge, badge, **Inspect 3D** deep link (`?station=` handled by the 3D page).
4. Stations grid (Production Run) with reset-counters.
5. Search box in the shared tab header.
6. (Separable) SSE hub + client hook + fallback; test through IIS before enabling by default.
7. Verification (simulator with an NG rate), docs, memory.

---

# Decisions for you — change any of these (my recommendation first)

| # | Question | Recommendation | Alternative |
|---|---|---|---|
| D1 | Is phase 5 = Overview + Alerts + Stations grid + search + push? | Yes | tell me what you meant |
| D2 | *Test & Fetch /api/v1/recipes*: should the portal call the camera's IP:port? | **No** in phase 4: devices pull config; the card shows Pending/Applied and "last seen". Safer: no server-side requests to arbitrary addresses | Later add an admin-only *Test connection* (TCP/HTTP probe, private ranges only, short timeout) — an SSRF-style risk to review |
| D3 | Write lock | Admin-only click + confirm, relocks after 5 min idle; server still enforces admin | No lock at all, or a re-type-password step |
| D4 | Apply = save + version bump, devices pull (no push to the device) | Yes (matches the existing contract) | Add a push/webhook to devices (needs a device-side listener — not available today) |
| D5 | Stale-edit protection on Apply (409 when someone else changed it) | Yes | Last write wins |
| D6 | Parameter change history (who changed what, when) | Out for now; the current row shows `updated_by/at` | Add a `parameter_history` table and a History dialog |
| D7 | Live updates | Polling first; SSE as the last, optional task | SSE in this phase |
| D8 | *Pause Line* and *Sync RTE* buttons from the photos | Dropped (no meaning without MERLIC). If you want *Pause*, it would flag the line so devices stop sending | Include *Pause Line* |
| D9 | Language | English only, like the existing twin pages | EN/TH via the app's i18n |

## Constraints (all phases)
Separate module (own settings, pool, schema `digi_twin`); Monitor, `datasources` fan-out and `SymbolBindingDialog.jsx` untouched;
no new dependency; images are never deleted; admin-only writes enforced server-side; device keys shown once and never logged.
Execution as before: test first, one commit per task, verification in the browser against scratch databases.
