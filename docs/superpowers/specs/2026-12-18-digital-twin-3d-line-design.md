# Digital Twin — Phase 2: the 3D live production line (design)

Date: 2026-12-18 · Status: **awaiting approval** · Builds on phase 1 (`digi_twin` schema, `/api/digital-twin/*`, commit `2a02055`).

## Intent
Operators and engineers see the production line as a live 3D scene, and admins build and wire it
themselves: drag conveyors, machines, cameras and products into place, then connect each one to data.
The scene must feel alive and honest — a conveyor and the products riding it move at the speed the plant
is reporting, and stop when the data says stop or the data is missing.

## Requirements (from the user)
1. Every symbol — **conveyor, machine, camera, product** — can be dragged and dropped, and has data configuration.
2. A conveyor's speed, and the speed of each moving product, follow a value read from `device_readings` **when the
   user ticks "use speed from a data column"**; otherwise a fixed speed.
3. Data bindings use the **existing saved connections** (`src/api/datasources.js`) and the existing schema API
   (`/api/schema`: connection → table → column → filter), not a new mechanism.
4. Editing and symbol configuration use **the same editor as the Monitor page** (`pages/monitor/view/MimicEditor.jsx`):
   palette · canvas · inspector · command bar, with undo/redo, save and conflict handling.

## Goals / non-goals / anti-goals
- Goals: 3D viewer + editor at `/digital-twin`; scene saved in `digi_twin.twin_layouts`; live motion from bound data;
  Monitor keeps working exactly as today.
- Non-goals (later phases): the live inspection panel (phase 3, a click-through hook is left), Engineering Setup (phase 4),
  SSE push, imported GLB/CAD models, physics, multi-user cursors.
- Anti-goals: a second, divergent editor UX; invented motion (a belt that "runs" while its data is missing);
  any change to Monitor behaviour or to the `mimic_layouts` data.

## Approach (chosen by the user): shared editor shell + a 3D canvas
`MimicEditor` is already a shell (palette rail · canvas · inspector rail · command bar) around a 2D canvas. Extract that
shell into `EditorShell` with pluggable slots; `MimicEditor` becomes a thin wrapper that passes its 2D palette/canvas/
inspector/command bar, so Monitor renders identically. The twin passes a three.js canvas and its own palette/inspector.
Rejected: editing in a 2D plan view with a read-only 3D viewer (can't drag in 3D; layouts would live in Monitor's table).

## Design

### Scene document (`twin_layouts.doc`, version 1)
```
{ version: 1, units: "m", grid: 0.5,
  objects: [{ id, type: "conveyor"|"machine"|"camera"|"product",
              label, position:[x,y,z], rotY:deg, size:[l,h,w], color?,
              device_code?,                  // link to a digi_twin device (status, last result)
              options: { ... per type, below } }] }
```
Y is up; objects sit on the floor plane (y fixed per type); 1 unit = 1 m. Dragging moves x/z on the floor, snapped to `grid`.

| type | options |
|------|---------|
| conveyor | `speed: SpeedSpec`, `runBinding?: Binding` (optional run/stop flag) |
| machine | `device_code`, `statusBinding?: Binding` (colours the beacon), `showValue?: {binding, unit, decimals}` |
| camera | `device_code` (vision station) — beacon shows last OK/NG; click opens the inspection panel (phase 3) |
| product | `conveyorId?` (attached belt), `speed: SpeedSpec` where mode may be `inherit` |

`SpeedSpec = { mode: "fixed"|"binding"|"inherit", value: number (m/s), binding?: Binding, expr?: string, min?: 0, max?: number }`.
`mode: "binding"` is the ticked "use speed from a data column"; `inherit` is only valid for products.
`Binding` is **exactly the Monitor binding shape**: `{datasource_id, table, value_col, filter_col, filter_val, ts_col}`.

### Motion rules (pure functions, unit-tested)
- Effective speed = `clamp(expr(value), 0, max)` for a bound spec; `value` for fixed; the parent conveyor's effective speed for `inherit`.
- A bound spec whose reading is missing, null, or older than 3× the poll interval is **stopped and flagged** (amber "no data"),
  never silently falling back to the fixed value.
- A product dropped within a conveyor's footprint **attaches** (snaps to its centre line, stores `conveyorId`), travels along the belt's
  length at the effective speed and wraps from the end to the start. An unattached product is static.
- A conveyor with a `runBinding` that reads 0 is stopped regardless of speed.

### Reading `device_readings` through the existing binding model
`device_readings` is a long table (`tag`, `value_num`) keyed by device, but bindings filter on **one** column.
- **Backend (small):** add `device_readings.reading_key` = `<device code>.<tag>` (e.g. `CV-01.speed`), filled at ingest, with an
  index `(reading_key, ts DESC)`; `ADD COLUMN IF NOT EXISTS` keeps the DDL idempotent.
- **Result:** a speed binding is `table=device_readings, value_col=value_num, filter_col=reading_key, filter_val=CV-01.speed, ts_col=ts`
  on a saved connection whose schema is `digi_twin` (an admin adds it once in Settings → Data sources; the editor offers it in the
  same Connection picker Monitor uses).
- The binding dialog's device picker lists the distinct `reading_key` values (`/api/schema/values`).

### Editor
- **EditorShell** (extracted from `MimicEditor`): slots `palette`, `toolbar`, `canvas`, `commandBar`, `inspector`, `head`; keeps the
  rails, open/close toggles, saving overlay and fullscreen stage. Monitor tests + a browser check prove no change.
- **TwinScene** (`@react-three/fiber` + `three`, new dependencies): floor grid, orbit/pan/zoom camera, objects from a symbol registry,
  pointer drag raycast to the floor (orbit paused while dragging), grid snap, selection outline, drop from the palette onto the floor,
  Delete/arrow/rotate shortcuts, undo/redo through the existing `useMimicEditorSession`, save with `revision` (409 → the existing
  conflict dialog pattern).
- **TwinInspector:** name, position/rotation/size, colour, device link, and per-type data configuration. Speed section = radio
  *Fixed / From data column / Same as conveyor* with the tick behaviour above.
- **TwinBindingDialog:** new, small dialog on the shared `useBindingCatalogue` / `useBindingPreview` hooks and `fetchDatasources`
  (connection → table → column → filter → optional expression, with a live preview). The 839-line `SymbolBindingDialog` is tied to 2D symbol
  renderers and is **not** modified.
- **Viewer:** same scene, orbit camera, click an object for its live readings; Edit button for admins (same role rule as Monitor).
- **Live data:** one `useTwinReadings` hook batches every binding through the existing `fetchSchemaLatest` batcher and a poll
  interval (default 2 s), plus `/api/digital-twin/overview` for device status. Applies `applyExpr` from `utils/mathExpr.js`.
- Route `/digital-twin` and a sidebar entry; first open by an admin with no layout creates "Main" from a starter scene
  (the simulator's seed layout).

### Backend changes (small)
1. `reading_key` column + index + ingest fill (`results.insert_readings`) + test.
2. `layout_doc.validate(doc)`: shape/size checks on `PUT/POST layouts` (known types, unique ids, finite numbers, ≤ 500 objects,
   speed spec sanity) → 422 with the offending object; test.
3. Simulator: write a `speed` reading for CV-01 (already) and a per-conveyor reading so several belts can differ.

## Calls I made (flag any you disagree with)
three + @react-three/fiber + drei; `reading_key` column; new `TwinBindingDialog` instead of changing `SymbolBindingDialog`;
bound-but-missing speed stops the belt; products attach to belts; admin-only editing; route `/digital-twin`; metres and m/s.

## Left to the builder
Exact 3D model proportions and colours (match the reference photos' look: blue frames, green/red beacons); the starter scene's coordinates;
poll interval control; keyboard shortcut map (reuse Monitor's).

## Verification
- `node --test` for the pure modules (`twinDoc` ops, snap/attach geometry, speed resolution, `reading_key` helpers) added to `npm test`.
- Backend pytest for `reading_key` and the layout validator; full suite stays green.
- `vite build` passes; Monitor `/monitor` edit mode still renders and edits (browser check before/after the shell extraction).
- Browser end-to-end on the dev servers against a scratch `digi_twin` database: drag-drop each symbol type, set a bound speed, run the
  simulator, watch the belt and product speed change with the reading, stop the data and see "no data", save, reload, 409 on a stale save.
  (This registers one temporary connection in the dev app DB and removes it afterwards.)
