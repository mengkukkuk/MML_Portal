# Digital Twin Machine Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** A live card for machines in the digital twin: name, photo, product details, batch history.

**Architecture:** `options.machineCard` on a machine holds an image folder, one table source and a
column per field. The card reads that table through the existing `/schema/rows` (newest 50) and the
image through the existing image-folder routes. No new endpoint.

**Tech Stack:** React 19, TanStack Query, CSS Modules, FastAPI validation, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-24-digital-twin-machine-card-design.md`

## Global Constraints

- Reads only. Machines without the card keep `ObjectPanel`. Signals and displays get no card.
- New UI strings go through `t()` with a Thai entry in `src/i18n/messages.js`.
- No commits unless the owner asks.

## Review Focus

- Counter is `0`: shows `0`, not a dash (Task 2).
- Same batch ID in several rows: history shows it once, newest (Task 2).
- Configured column is empty or NULL in the row: a dash, never `null` or `undefined` (Task 2).
- Filter value typed for a station with no rows yet: "No rows yet", not an error (Task 4, browser).
- Saved scene with half-finished card settings: still saves (Task 1).

---

### Task 1: Scene validation

**Files:** Modify `scada-mml-backend/digi_twin/layout_doc.py`; test `scada-mml-backend/tests/test_digi_twin_layout_doc.py`.

**Produces:** `options.machineCard = {enabled: bool, imageFolder?: str, source?: {datasource_id?: int, table, ts_col, filter_col?, filter_val?}, cols?: {product?, size?, container?, batch?, counter?}}`

- [ ] Failing tests: a full and a half-finished card pass; rejected: on a non-machine, on a signal
  variant while enabled, `enabled` not bool, `imageFolder` with a slash, source without `ts_col`,
  unknown `cols` key, blank column name.
- [ ] `_check_machine_card(where, options, obj_type)`, called from `validate`.
- [ ] `venv\Scripts\python.exe -m pytest tests/test_digi_twin_layout_doc.py` passes.

### Task 2: Card logic

**Files:** Create `src/pages/digitalTwin/machineCard.js`, `machineCard.test.js`; modify `package.json` test list.

**Produces:**
- `CARD_FIELDS: [key, label, candidates[]][]` for `product`, `size`, `container`, `batch`, `counter`
- `canMachineCard(obj): boolean` · `machineCard(obj): config | null`
- `cardColumns(cfg): string[]` · `cardProblem(cfg): string`
- `guessColumns(names: string[]): {[key]: column}`
- `cardValue(row, column): string | null` · `latestRow(rows, cfg): row | null`
- `batchHistory(rows, cfg): {key, batch, product, counter, at}[]` (newest first)

- [ ] Failing tests for each, including the Review Focus cases.
- [ ] Implement; `node --test --test-isolation=none src/pages/digitalTwin/machineCard.test.js` passes.

### Task 3: Inspector settings

**Files:** Create `MachineCardSettings.jsx`, `MachineCardDialog.jsx`; modify `TwinInspector.jsx`, `i18n/messages.js`.

**Consumes:** Task 2. `useBindingCatalogue({open, form})` as in `WorkflowSourceDialog.jsx`.

**Produces:** `<MachineCardSettings obj imageFolders imageFoldersStatus onPatch />`

- [ ] Switch, image folder select, "Choose table and columns" dialog with columns prefilled by
  `guessColumns`. Filter value is a select of the table's values, or typed when there are none.

### Task 4: The card

**Files:** Create `MachinePanel.jsx`, `MachinePanel.module.css`, `useMachineRows.js`; modify `TwinViewer.jsx`, `i18n/messages.js`.

**Produces:** `useMachineRows(cfg) -> {rows, state: 'unset'|'loading'|'error'|'ready'}`; `<MachinePanel obj onClose />`

- [ ] Owner's layout; Escape closes; history view replaces the body.
- [ ] `TwinViewer`: card when `machineCard(selected)` is not null, else `ObjectPanel`.
- [ ] `npm test`, `npm run test:i18n`, `npm run build`, `npm run lint` show no new failures.

### Task 5: Mock data and browser check

- [ ] Check columns, defaults and triggers on both staging tables, then insert mock rows for stations
  `Pack`, `Fill`, `Counter` into `public.staging_trigger` and `public.staging_counter`.
- [ ] Sample photos, clearly marked as samples, in the image root.
- [ ] Turn the card on for the three Meter Station machines through the inspector, on a second
  backend (port 8089) so the running service is left alone.
- [ ] Check live values, a row update appearing, history, empty state, console errors, narrow width.
