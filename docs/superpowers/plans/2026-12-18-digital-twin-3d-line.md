# Digital Twin Phase 2 — 3D Live Production Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/digital-twin` page that shows the production line as a live 3D scene and lets admins drag, drop and wire conveyors, machines, cameras and products, with belt and product speed driven by `device_readings`.

**Architecture:** The Monitor editor's workspace (rails + canvas + command bar) is extracted into a reusable `EditorShell`; `MimicEditor` becomes a thin user of it, and the twin supplies a three.js canvas, its own palette/inspector and a small binding dialog built on the existing `useBindingCatalogue`. Scenes are saved in `digi_twin.twin_layouts` (phase 1, revision-checked). Live values come through the existing `/api/schema` binding path; a new `device_readings.reading_key` column makes the long-format table bindable with the one-column filter the binding model has.

**Tech Stack:** FastAPI + psycopg 3 + pytest (backend); React 19, MUI 7, CSS Modules, TanStack Query, `three` + `@react-three/fiber` + `@react-three/drei` (new), `node --test` for pure modules.

**Spec:** `docs/superpowers/specs/2026-12-18-digital-twin-3d-line-design.md`

## Global Constraints

- Branch `claude/digital-twin-backend-db-e3ede3` (same commit as `digi_twin_v1`); do **not** touch `C:\dev` or force-switch branches. Commit per task; no merging/pushing without asking the user.
- Monitor behaviour and the `mimic_layouts` data must not change; `SymbolBindingDialog.jsx` is **not modified**.
- Scene doc: `{version: 1, units: "m", grid: 0.5, objects: [...]}`; types exactly `conveyor|machine|camera|product`; Y up, 1 unit = 1 m, speeds in m/s; ≤ 500 objects; unique ids.
- Binding shape is exactly Monitor's: `{datasource_id, table, value_col, filter_col, filter_val, ts_col}`.
- A bound speed with a missing/null/non-finite reading, or one older than 3× the poll interval, is **stopped and flagged "no data"** — never the fixed value.
- Editing is admin-only (`useAuthStore(s => s.user?.role) === 'admin'`, as `MonitorPage.jsx:57`); viewing needs login and the module's licence (existing route behaviour).
- Pure modules import with **relative paths** (node `--test` cannot resolve `@/`) and are added to the `test` script in `scada-frontend/package.json`.
- Backend tests run with the throwaway-DB fixtures in `tests/conftest_digi_twin.py`; without a `.env` key, 11 `test_datasource_conn` tests error — that is environmental, ignore.

## Review Focus

- Bound speed reading is `null`, `NaN`, negative or absurdly large, or the `expr` throws → belt stops/flags or clamps to `[0, max]`; never NaN into the scene (Task 4).
- A conveyor deleted while products ride it → products detach (`conveyorId` cleared) and stop, no dangling reference (Task 3).
- A phase-1 scene (`oven`/`vision_station`, `position/rotation/scale` arrays) opens without crashing and is normalized (Task 3).
- Stale save (409) keeps the admin's unsaved draft and offers reload, never silently overwrites (Task 5/8).
- Duplicate ids, unknown type, non-finite numbers or > 500 objects are refused with 422 naming the object (Task 2); dragging with orbit controls active must not also orbit the camera (Task 8, browser check).

## File Structure

Backend (`scada-mml-backend/`):
- Modify `sch_digi_twin.sql` (reading_key column + index + backfill), `digi_twin/results.py` (`insert_readings`), `digi_twin/simulate_device.py` (readings per conveyor, new starter scene), `digi_twin/routers/admin.py` (validate before save)
- Create `digi_twin/layout_doc.py` (pure scene validator)
- Tests: extend `tests/test_digi_twin_db.py`; create `tests/test_digi_twin_layout_doc.py`

Frontend (`scada-frontend/src/`):
- `pages/monitor/view/EditorShell.jsx` (new, extracted), `view/MimicEditor.jsx` (uses it), `MimicCommandBar.jsx` (Import/Export optional)
- `pages/digitalTwin/`: `twinDoc.js`, `speed.js`, `motion.js` (+ `*.test.js`); `useTwinDocument.js`, `useTwinReadings.js`; `DigitalTwinPage.jsx`, `TwinViewer.jsx`, `TwinEditor.jsx`, `TwinScene.jsx`, `objects/{Conveyor3D,Machine3D,Camera3D,Product3D}.jsx`, `TwinPalette.jsx`, `TwinInspector.jsx`, `SpeedSection.jsx`, `TwinBindingDialog.jsx`, `DigitalTwin.module.css`
- `api/digitalTwin.js`; `router/routes.jsx` (+ route), `components/AppSidebar/AppSidebar.jsx` (+ nav item); `package.json` (deps + test list)

---

### Task 1: `reading_key` on `device_readings`

**Files:** Modify `scada-mml-backend/sch_digi_twin.sql`, `digi_twin/results.py:155-169`, `digi_twin/simulate_device.py` (readings at ~line 160); Test `tests/test_digi_twin_db.py`

**Interfaces:**
- Produces: column `device_readings.reading_key text` = `"<device.code>.<tag>"`, set on every insert; index `idx_device_readings_key_ts (reading_key, ts DESC)`. `insert_readings(conn, device_id, rows)` keeps its signature. The simulator sends a `speed` reading for **every** conveyor-type device (tag `speed`, key `CV-01.speed`, `CV-02.speed`…).

- [ ] **Step 1: Write failing tests** in `test_digi_twin_db.py`: `test_insert_readings_sets_reading_key` (device `ST-01`, tag `speed` → `reading_key == "ST-01.speed"`); `test_reading_key_backfilled_for_existing_rows` (insert a row with `reading_key` NULL via raw SQL, re-run `ddl` apply → key filled); `test_reading_key_index_exists` (query `pg_indexes` for `idx_device_readings_key_ts`).
- [ ] **Step 2:** Run `venv\Scripts\python.exe -m pytest tests/test_digi_twin_db.py -k reading_key -v` — expect FAIL (no column).
- [ ] **Step 3:** In `sch_digi_twin.sql` add `ALTER TABLE device_readings ADD COLUMN IF NOT EXISTS reading_key text;`, the index (`CREATE INDEX IF NOT EXISTS`), and a bounded backfill `UPDATE device_readings r SET reading_key = d.code || '.' || r.tag FROM devices d WHERE d.id = r.device_id AND r.reading_key IS NULL;` placed after the column. In `insert_readings` fill the key in SQL with `(SELECT code FROM devices WHERE id = %s) || '.' || %s` so the signature is unchanged. Update `simulate_device.py` to post `speed` for each conveyor device.
- [ ] **Step 4:** Run the full twin suite `pytest tests/test_digi_twin_db.py tests/test_digi_twin_api.py -q` — expect all pass (71 + new).
- [ ] **Step 5:** Commit `feat(digi-twin): reading_key on device_readings for single-column bindings`.

### Task 2: Scene validator and starter scene

**Files:** Create `digi_twin/layout_doc.py`, `tests/test_digi_twin_layout_doc.py`; Modify `digi_twin/routers/admin.py:124-138`, `digi_twin/simulate_device.py:49-62`

**Interfaces:**
- Produces: `layout_doc.validate(doc: dict) -> None`, raises `errors.Invalid` (maps to 422) with a message naming the object id/index. Rules: `version == 1`; `objects` list ≤ 500; each object has unique string `id`, `type ∈ {conveyor, machine, camera, product}`, `position` = 3 finite numbers, `rotY` finite, `size` = 3 finite numbers > 0; `options.speed` (if present) has `mode ∈ {fixed, binding, inherit}`, finite `value ≥ 0`, `inherit` only on products, `binding` mode requires a binding with non-empty `table` and `value_col`; `options.speed.expr`, if present, ≤ 200 chars.
- Consumes: `LayoutCreate/LayoutSave` bodies (`doc: dict`).

- [ ] **Step 1: Write failing tests** (`test_digi_twin_layout_doc.py`, no DB): valid minimal scene passes; each rule above gets one test asserting `Invalid` and that the message contains the offending id (`"conv-1"`); `test_501_objects_rejected`; `test_duplicate_ids_rejected`; `test_inherit_on_conveyor_rejected`; `test_nan_position_rejected` (use `float("nan")` and `1e999`).
- [ ] **Step 2:** Run `pytest tests/test_digi_twin_layout_doc.py -q` — FAIL (module missing).
- [ ] **Step 3:** Implement `validate` as plain checks (no pydantic). Call it in `create_layout` and `save_layout` before the data layer. Replace `_layout_doc()` in the simulator with a v1 scene: conveyors `CV-01`/`CV-02` (`speed.mode="binding"`, binding `table=device_readings, value_col=value_num, filter_col=reading_key, filter_val="CV-01.speed", ts_col=ts`), 4 `camera` objects for `ST-01..04`, one `machine` (oven), 3 attached `product`s (`speed.mode="inherit"`, `conveyorId="conv-1"`).
- [ ] **Step 4:** Add an API-level test in `test_digi_twin_api.py`: saving an invalid doc through `save_layout` → 422; stale revision still 409. Run both twin suites — pass.
- [ ] **Step 5:** Commit `feat(digi-twin): validate 3D scene documents on save`.

### Task 3: Frontend deps and the scene model (`twinDoc.js`)

**Files:** Modify `scada-frontend/package.json`; Create `pages/digitalTwin/twinDoc.js`, `twinDoc.test.js`

**Interfaces — Produces:**
```
SCENE_VERSION=1; GRID=0.5; MAX_OBJECTS=500; TYPES=['conveyor','machine','camera','product']
emptyScene(): Scene
normalizeScene(doc): Scene                 // never throws; maps phase-1 docs
newObject(type, [x,z], scene): TwinObject  // unique id, default size/options per type
snapPoint([x,z], grid=GRID): [x,z]
addObject(scene,obj) / patchObject(scene,id,patch) / moveObject(scene,id,[x,z],grid) /
removeObject(scene,id) / rotateObject(scene,id,deg=90): Scene   // immutable
beltFrame(conveyor): {origin:[x,z], dir:[dx,dz], length}        // from position, rotY, size[0]
attachTarget(scene, product): string|null      // conveyor id whose footprint contains product
```
TwinObject: `{id,type,label,position:[x,y,z],rotY,size:[l,h,w],color?,device_code?,options}`. Product offset along its belt is **runtime** state (not stored); `moveObject` on a product re-runs `attachTarget` and sets/clears `options.conveyorId`.

- [ ] **Step 1:** Run `npm install three @react-three/fiber @react-three/drei` in `scada-frontend` (React 19 needs fiber ≥ 9); confirm `npm run build` still passes before any code uses them.
- [ ] **Step 2: Write failing tests** (`node --test`): `snapPoint([0.26,0.74])` → `[0.5,0.5]`; `newObject` ids unique across 600 calls; `normalizeScene({version:1,objects:[{type:'oven',position:[4,0,0],rotation:[0,90,0],scale:[1,1,1],...}]})` → one `machine` with `rotY 90`; `normalizeScene(null)` and `normalizeScene({})` → empty scene; `removeObject` of a conveyor clears `conveyorId` on its products; `moveObject` of a product onto a conveyor sets `conveyorId`, off it clears; `attachTarget` respects `rotY` (rotated belt footprint).
- [ ] **Step 3:** Run `node --test --test-isolation=none src/pages/digitalTwin/twinDoc.test.js` — FAIL.
- [ ] **Step 4:** Implement the module; default sizes: conveyor `[6,0.4,1]`, machine `[1.6,1.6,1.6]`, camera `[0.5,1.4,0.5]`, product `[0.4,0.3,0.3]`; products sit at `y = belt top + h/2` when attached. Add the test file to the `test` script.
- [ ] **Step 5:** Run `npm test` — all green. Commit `feat(digi-twin): 3D scene model with drag/attach operations`.

### Task 4: Speed resolution and belt motion (`speed.js`, `motion.js`)

**Files:** Create `pages/digitalTwin/speed.js`, `motion.js`, `speed.test.js`, `motion.test.js`

**Interfaces — Produces:**
```
bindingKey(b): string                       // stable key from [datasource_id,table,value_col,filter_col,filter_val]
collectBindings(scene): Binding[]           // unique, speed + runBinding + statusBinding + showValue
resolveSpeed(obj, scene, readings, now, staleMs): {mps:number, state:'fixed'|'live'|'nodata'|'stopped'}
advance(s, mps, dt, length): number         // metres along belt, wraps at length
```
`readings` is `Map<bindingKey, {value:number|null, ts:number|null}>` (ts in ms). Rules from the spec: fixed → `value`; binding → `clamp(applyExpr(value), 0, max ?? 10)`; stale/missing/NaN/expr error → `{0,'nodata'}`; `runBinding` reading 0 → `{0,'stopped'}`; `inherit` → parent conveyor's result, or `{0,'stopped'}` if unattached. Expression via `compileExpr`/`applyExpr` from `../../utils/mathExpr.js` (relative import; read its exports first).

- [ ] **Step 1: Write failing tests:** fixed speed passes through; bound live value `2.5` → `{2.5,'live'}`; `expr:"a/10"` on `25` → `2.5`; value `null` / `NaN` / ts older than `staleMs` → `nodata` and `mps 0` (not the fixed `value`); negative → 0; `1e9` → clamped to `max`; bad expr (`"a +"`) → `nodata`; run flag `0` → `stopped`; product `inherit` follows belt incl. belt `nodata`; `advance(9.9, 1, 0.2, 10)` → `0.1` (wrap); `advance(s, 0, dt, L) === s`; negative `dt` is treated as 0.
- [ ] **Step 2:** Run both test files — FAIL. **Step 3:** Implement. **Step 4:** Add both to the `test` script; `npm test` green.
- [ ] **Step 5:** Commit `feat(digi-twin): speed resolution with explicit no-data state`.

### Task 5: API wrappers, document hook, readings hook

**Files:** Create `api/digitalTwin.js`, `pages/digitalTwin/useTwinDocument.js`, `useTwinReadings.js`

**Interfaces — Produces:**
```
api/digitalTwin.js: fetchTwinLines(), fetchTwinLayouts(line), fetchTwinLayout(id),
  createTwinLayout(line,{name,doc}), saveTwinLayout(id,{revision,doc,name}), fetchTwinOverview()
useTwinDocument({layoutId, notify, onConflict}) -> {scene, revision, loading, error, editing:session API (preview/commit/beginGesture/endGesture/abortGesture/undo/redo/cancel), dirty, saving, save(), reload()}
useTwinReadings({scene, intervalMs=2000, enabled}) -> {readings: Map<bindingKey,{value,ts}>, error}
```
`useTwinDocument` wraps `useMimicEditorSession` (`pages/monitor/useMimicEditorSession.js`), loads via `fetchTwinLayout` → `normalizeScene`, saves with the loaded `revision`; HTTP 409 calls `onConflict` and **leaves the draft untouched**. `useTwinReadings` fetches each unique binding (from `collectBindings`) with `fetchSchemaLatest` (the batcher coalesces them), `Promise.allSettled`, one failing binding yields `{value:null}` for that key only.

- [ ] **Step 1:** Write the wrappers (axios `apiClient`, base `/digital-twin/...`). **Step 2:** Implement both hooks per the contracts above.
- [ ] **Step 3:** Verify with `npm run build` (no unresolved imports). **Step 4:** Commit `feat(digi-twin): twin API client and document/readings hooks`.

### Task 6: Extract `EditorShell` from `MimicEditor` (Monitor must not change)

**Files:** Create `pages/monitor/view/EditorShell.jsx`; Modify `view/MimicEditor.jsx`, `MimicCommandBar.jsx`

**Interfaces — Produces:** `<EditorShell stageRef saving chrome palette head toolbar canvas commandBar inspector paletteLabel inspectorLabel />` renders exactly today's wrapper: `editorWorkspace` div (with the saving class, `aria-busy`, `inert`, `ref=stageRef`), the palette `aside` with its toggle (`chrome.paletteOpen/togglePalette`), `main.editorCenter` containing `head`, `toolbar`, `div.editorCanvas > canvas`, `commandBar`, and the inspector `aside` with toggle. `MimicCommandBar` renders Import/Export only when `onImport`/`onExport` are given.

- [ ] **Step 1 (baseline):** Start the dev servers, open `/monitor` in Edit mode, and save the workspace DOM: `document.querySelector('[class*=editorWorkspace]').outerHTML` to a file in the scratchpad.
- [ ] **Step 2:** Move the wrapper markup into `EditorShell`; `MimicEditor` passes its palette/toolbar/canvas/command bar/inspector as props. No CSS changes.
- [ ] **Step 3:** Make the same capture; it must be **identical** (diff the two files). Also `npm run build` and `npm test` pass.
- [ ] **Step 4:** Commit `refactor(monitor): extract EditorShell from MimicEditor`.

### Task 7: 3D viewer, route and navigation

**Files:** Create `pages/digitalTwin/{DigitalTwinPage,TwinViewer,TwinScene}.jsx`, `objects/{Conveyor3D,Machine3D,Camera3D,Product3D}.jsx`, `DigitalTwin.module.css`; Modify `router/routes.jsx` (lazy `digital-twin` route, `canvas` fallback like Monitor), `components/AppSidebar/AppSidebar.jsx` (`{ path: '/digital-twin', title: 'Digital Twin', Icon: ViewInArOutlined }`)

**Interfaces — Produces:** `<TwinScene scene readings now selectedId onSelect editable onMove(id,[x,z]) onGestureStart/End/Cancel pointToFloorRef />`; each `*3D` component takes `{obj, speedState, selected, onPointerDown}`. Page: line + layout switcher (first line/first layout; admin with none → "Create main layout" from the starter scene), orbit camera (drei `OrbitControls`), floor grid, per-object label, beacons coloured from `statusBinding`/device state (`fetchTwinOverview`, 5 s), "no data" amber badge on any belt/product whose `speedState.state === 'nodata'`; clicking an object (viewing mode) opens a small panel with its device's live state and its resolved speed (phase 3 will hang the inspection panel off the camera objects). Belt chevrons and product offset advance in `useFrame` with `advance()`.

- [ ] **Step 1:** Build the viewer with the starter scene from Task 2 (create it via the simulator `seed` against a scratch DB). **Step 2:** Run backend + frontend dev servers (`preview_start`), start the simulator `run`, and confirm in the browser: scene renders, belt speed changes when the `CV-01.speed` reading changes, and stopping the simulator turns the belt amber "no data" within ~3 polls.
- [ ] **Step 3:** `npm run build` passes; commit `feat(digi-twin): live 3D viewer page`.

### Task 8: Editor — drag/drop, inspector, binding dialog, save

**Files:** Create `pages/digitalTwin/{TwinEditor,TwinPalette,TwinInspector,SpeedSection,TwinBindingDialog}.jsx`; Modify `TwinScene.jsx` (drag + floor picking), `DigitalTwinPage.jsx` (Edit button for admins)

**Interfaces — Consumes:** `EditorShell` (Task 6), `MimicCommandBar` (Undo/Redo/Rotate/Delete/Reset/Cancel/Save; no Import/Export), `useTwinDocument`, `twinDoc` ops, `useBindingCatalogue({open, form})` + `useBindingPreview`, `fetchDatasources`.
**Produces:** `TwinBindingDialog({open, binding, title, onClose, onSave(binding)})` — connection → table → value column → filter column/value (device picker lists `reading_key` values) → optional timestamp column → live preview; saves the Monitor binding shape.

- [ ] **Step 1:** Palette tiles (Conveyor, Machine, Camera, Product) that **drag onto the floor** (HTML5 drag → `pointToFloorRef.current(clientX, clientY)` → `addObject`) and also click-to-add at the view centre. **Step 2:** Pointer-drag a selected object on the floor plane: `beginGesture` on down, `moveObject` through `preview` on move (grid-snapped), `endGesture` on up; disable `OrbitControls` while dragging; Escape aborts.
- [ ] **Step 3:** Inspector: label, position/rotation/size/colour, `device_code` picker (from `fetchTwinOverview().devices`), per-type options; `SpeedSection` = radio *Fixed / From data column / Same as conveyor* (last only for products) + value, max, expression, and "Connect data column" opening `TwinBindingDialog`. A `runBinding`/`statusBinding` connect button for conveyors/machines.
- [ ] **Step 4:** Save through `useTwinDocument.save()`; on 409 show the existing-style conflict dialog (reload vs keep editing); Cancel with unsaved changes asks first (reuse the Monitor wording/pattern). Keyboard: Delete, `R` rotate, arrow nudge (reuse `nudge` snap).
- [ ] **Step 5 (browser, against the scratch DB):** add one of each symbol by drag; bind a conveyor's speed to `device_readings / value_num / reading_key=CV-01.speed`; save, reload (positions persist); open a second tab, save there first, then save here → conflict dialog and draft kept; orbit camera does not move while dragging. If `/schema/columns` does not offer `reading_key` as a filter column or `/schema/tables` does not list `device_readings` for a `digi_twin`-schema connection, fix that in this task (backend `schema.py` introspection) and note it.
- [ ] **Step 6:** `npm run build`, `npm test`; commit `feat(digi-twin): 3D scene editor on the shared editor shell`.

### Task 9: Docs, memory and full verification

**Files:** Modify `docs/CLAUDE.md` (Digital twin section + frontend layout line), `docs/MML_DEVELOPMENT.md` (§7.19a: scene doc, `reading_key`, the `digi_twin`-schema datasource how-to); update `C:\Users\milln\.claude\projects\C--dev\memory\digital-twin-module.md` (phase 2 status)

- [ ] **Step 1:** Run the full backend suite (`pytest tests/ -q` with a throwaway `ENCRYPTION_KEY`) and `npm test` + `npm run build`: all pass.
- [ ] **Step 2:** Remove the temporary datasource and scratch DBs created for browser checks; stop only processes started in this session, by PID.
- [ ] **Step 3:** Update docs and memory; commit `docs(digi-twin): phase 2 3D line`.
- [ ] **Step 4:** Ask the user before fast-forwarding `digi_twin_v1` (checked out in `C:\dev` with unrelated uncommitted files) onto this branch.
