# Camera Parameter Binding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bind a scene camera to columns of one row of a plant table, show them on its panel, and let an admin edit them.

**Architecture:** The binding is `options.cameraParams` on the camera object in the scene document. A new server module reads and writes the one row the binding's rule matches, reusing `plant_write`'s guards. One React panel component serves Live Stations and the 3D view.

**Tech Stack:** FastAPI + psycopg 3, React 19 + MUI 7 + TanStack Query, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-25-camera-parameter-binding-design.md`

## Global Constraints

- Table, row rule and columns come from the stored scene, never from a read or write request.
- A write updates exactly one row or nothing; never automatically retried (`_noRetry`).
- Read only: primary-key and unique columns, row-rule columns, any type outside int/float/text/boolean, every column of a table without a primary key.
- Draft baseline is frozen at first edit (row identity: key, unique columns, `sku`) and at first edit of each column (old value).
- Portal tokens for styling; English + Thai strings (`src/i18n/messages.js`).
- Keep the uncommitted `"name": "mml-portal"` line in `package.json`. No commits unless the user asks.

## Review Focus

- Product changes between typing and Apply: nothing written, draft kept (Task 2 and Task 3 tests).
- A bound column is renamed or dropped: panel still loads, that row says missing (Task 2).
- NULL, `id = 0` and float values round-trip without a false conflict (Task 2).
- Rule matches zero rows or several: read answers, write refuses (Task 2).
- Saving the binding must not alter any other object of the scene (Task 3).

---

### Task 1: Scene document accepts and checks `cameraParams`

**Files:** Modify `scada-mml-backend/digi_twin/layout_doc.py`; test `tests/test_digi_twin_layout_doc.py`.

**Produces:** stored shape `{datasource_id:int>0, table:str, rows:[{column:str, value:str}] (1..4), columns:[str] (1..100, unique)}`; names 1..63 chars, value 1..200.

- [ ] Tests: `test_camera_params_accepted_on_a_camera`; parametrised `test_bad_camera_params_refused` (on a machine; missing table; `datasource_id` 0 and `True`; no rows; 5 rows; empty columns; duplicate column; non-text value).
- [ ] Run: `venv/Scripts/python.exe -m pytest tests/test_digi_twin_layout_doc.py -q` → new tests FAIL.
- [ ] Implement `_check_camera_params(where: str, options: dict, obj_type: str) -> None`, call it from `validate`. Run → PASS.

### Task 2: Probe, read and write the matched row

**Files:** Create `digi_twin/camera_params.py`, `tests/test_digi_twin_camera_params.py`. Modify `digi_twin/models.py`, `routers/read.py`, `routers/admin.py`, `sch_digi_twin.sql` (table `camera_param_writes`), `tests/conftest_digi_twin.py` (truncate it).

**Produces:**

```python
stored_config(conn, layout_id: int, object_id: str) -> dict            # NotFound if no camera or no binding
probe(datasource_id: int, table: str, rules: list[dict]) -> dict        # every column
read(config: dict) -> dict                                              # bound columns only
write(config: dict, row_key: dict, changes: list[dict]) -> dict         # {"old": {...}, "new": {...}}
log_write(conn, *, layout_id, object_id, user, config, row_key, old, new, ok, message) -> None
```

`probe`/`read` return `{table, matched, row_key: {col: value}|None, sku, columns: [{name, data_type, kind, nullable, max_length, value, locked, missing}]}`.
`kind` is `int|float|text|bool|other`; `locked` is `None|'key'|'rule'|'type'|'no-key'`.

Routes under `/api/digital-twin`:
`POST /camera-params/probe` (admin) body `{datasource_id, table, rows}`;
`GET /layouts/{layout_id}/objects/{object_id}/params` (any signed-in user);
`PUT` on the same path (admin) body `{row_key, changes: [{column, old, new}]}` → `{written: true, old, new}`.

Errors: `Conflict` (409) when the rule matches ≠ 1 row, the row key differs, or an old value differs. `Invalid` (422) for unbound, missing, locked or ill-typed columns. `WriteFailed` (502) for database errors.

- [ ] Tests (scratch database as the plant, same `plant_conn` patch as `test_digi_twin_plant_write.py`, table with `id` PK and `UNIQUE (sku, location)`, row `id = 0`):
  - read returns only bound columns plus `row_key == {"id": 0}` and `sku`
  - `id`, `sku`, `location` locked `'key'`; `status_code` `'rule'`; a json column `'type'`; table without PK all `'no-key'`
  - a bound column that does not exist is `missing: True`, the others still read
  - zero and two matching rows: read gives `matched` 0 / 2, `row_key None`; write raises `Conflict`
  - write changes exactly that row; int, float, text, boolean, NULL; values echoed from a read are accepted as `old`
  - changeover (the matching row is now another `id`) → `Conflict`, both rows unchanged
  - stale `old` → `Conflict`, nothing changed; locked / unbound / too long / "abc" for int / out of smallint range → `Invalid`, nothing changed
  - two changes, second invalid → neither applied
- [ ] Run → FAIL. Implement. Run → PASS.
- [ ] API tests: operator may GET, gets 403 on PUT and probe; PUT logs one `camera_param_writes` row for success and one for a refusal. Run → PASS, then the whole twin suite.

### Task 3: Frontend pure logic

**Files:** Create `src/pages/digitalTwin/cameraParams.js` + `.test.js`; modify `package.json` (test list).

**Produces:**

```js
defaultRules(columnNames, lineName)      // [{column:'location',value:lineName},{column:'status_code',value:'on process'}] or one empty rule
pickerProblem({datasourceId, table, rows, columns, matched})   // message or null; matched > 1 blocks, 0 does not
configPayload(form)                      // the stored shape
withCameraParams(doc, objectId, config)  // new doc; other objects identical (===)
displayText(value)                       // null -> ''
inputProblem(column, text)               // message or null
emptyDraft()                             // {rowKey: null, values: {}}
editDraft(draft, data, name, text)       // freezes rowKey and old; typing the old value back removes the entry
draftState(draft, data)                  // 'clean'|'dirty'|'product-changed'|'value-changed'
writePayload(draft, data)                // {row_key: draft.rowKey, changes:[{column, old, new}]}; '' -> null when nullable
```

- [ ] Tests: each line above; the changeover case (poll returns another `row_key` → `'product-changed'`, payload still carries the frozen key); `withCameraParams` leaves other objects `===`.
- [ ] `npm test` → FAIL, implement, → PASS.

### Task 4: Config & setup picker

**Files:** Modify `src/api/digitalTwin.js` (`probeCameraParams`, `fetchCameraParams`, `writeCameraParams`), `ConfigSetupPage.jsx`, `src/i18n/messages.js`. Create `CameraParamsSection.jsx`, `CameraParamsDialog.jsx`, `CameraParams.module.css`.

- [ ] Section names the scene, lists its camera objects with their binding, or "No cameras in scene X" with a link to the 3D line.
- [ ] Dialog: source → table → row rule → searchable checkbox list (name, type, current value, lock reason).
- [ ] "Save and view panel": fetch the layout fresh, `withCameraParams`, `saveTwinLayout` with that revision, `setQueryData(['twin-layout', id], row)`, navigate to `twinPath('stations', ...)`. 409 → message, no overwrite.
- [ ] Hide "This line has no cameras yet." when the scene has cameras.
- [ ] `npm run build` passes.

### Task 5: Camera panel

**Files:** Create `CameraParamsPanel.jsx`. Modify `StationCard.jsx`, `LiveStationsPage.jsx`, `StationSetup.jsx`, `StationPanel.jsx`, `TwinViewer.jsx`, `DigitalTwinPage.jsx`.

**Produces:** `<CameraParamsPanel layoutId={number} obj={sceneCamera} canEdit={bool} />`.

- [ ] Poll 5 s; `useWriteLock`; typed inputs; confirm dialog (column, old, new); product-changed and value-changed block Apply and offer Reload.
- [ ] `StationSetup` branches to it before its `!code` / pending / error returns; `layoutId` is passed down.
- [ ] `npm test` and `npm run build` pass.

### Task 6: Verify on the real data

- [ ] Run a second API on port 8099 and a second Vite on 5199 (`VITE_API_TARGET`), leaving the user's 8088/5173 alone.
- [ ] Walk the six steps on "Camera setup"; change one tolerance value, confirm in the database, restore it; stop both servers.
