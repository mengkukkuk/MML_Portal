# Digital Twin Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A workflow machine releases products onto a conveyor, each tagged with values from the table row that reported it.

**Architecture:** Settings live in `options.workflow` of the scene document. Two pure modules decide what to release (`workflow.js`) and where each released product is (`beltItems.js`). A hook polls rows with the existing `/schema/rows` read and feeds them; released products exist only while the live view is open.

**Tech Stack:** React 19, TanStack Query 5, @react-three/fiber 9, three, FastAPI, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-22-digital-twin-workflow-design.md`

Paths below are relative to `scada-frontend/src/pages/digitalTwin/` unless they start with `scada-`.

## Global Constraints

- Work in `C:\dev` on `digi_twin_v1`. The tree holds the user's uncommitted work and a staged GLB deletion: **do not commit, stage, stash or reset.** There are no commit steps.
- No server endpoint changes, no new dependencies, no writes to any plant database.
- A scene with no workflow switched on behaves exactly as before.
- Pure modules use relative imports with `.js` extensions (`node --test` cannot resolve `@/`). New test files go into the `test` script in `scada-frontend/package.json`.
- Values from the spec: poll 2000 ms; 50 rows; at most 8 distinct columns, 4 tag lines, 2 identity columns; 20 released at once or waiting; 40 riding per belt; re-baseline after 10 s without a read; STALE after 30 s by default; rules `count` (default), `row`, `trigger`.
- Tag colours: card `#E9D8A6`, ink `#17202E`, pass `#22C55E`, fail `#EF4444`, other `#6B7A99`. System fonts only.
- Do not offer Workflow for signal machines (`signalFor(obj)` truthy).

## Data shapes

```js
// machine
options.workflow = {
  enabled: true,
  productId: 'product-2', conveyorId: 'conveyor-1',
  source: { datasource_id: null, table: 'batch_log', ts_col: 'ts', filter_col: null, filter_val: null },
  rule: 'count', valueCol: 'qty', keyCols: ['batch', 'sku'],
  tags: [{ label: 'Lot', col: 'lot' }], resultCol: 'result', staleSeconds: 30,
}
// product
options.workflow = { enabled: true }
```

`patchObject` merges `options` one level deep, so always patch `options: { workflow: { ...current, ...change } }`. Never put `conveyorId` directly in a machine's `options`.

## Review Focus

1. A count arrives as text (`"12"`, how Postgres `numeric` serialises): it counts like 12. (Task 1)
2. A counter resets to 0, or a new batch row starts lower: no burst of products. (Task 1)
3. A tag value is null or very long: the card shows `–` or a cut value, never `null` or an oversize card. (Task 1)
4. Two machines feed one belt: products never release on top of each other. (Task 2)
5. The belt is missing while products ride or wait: they are dropped, nothing throws. (Task 2)

---

### Task 1: Release detection

**Files:** Create `workflow.js`, `workflow.test.js`. Modify `scada-frontend/package.json`.

**Interfaces — Produces:**

```js
export const RULES, ROW_LIMIT = 50, MAX_COLS = 8, MAX_TAGS = 4, MAX_KEY_COLS = 2,
  MAX_BURST = 20, GAP_MS = 10000, DEFAULT_STALE_S = 30
canWorkflow(obj): boolean            // product, or machine that is not a signal
isTemplate(obj): boolean             // product with workflow enabled
machineWorkflow(obj): config | null  // defaults applied: rule 'count', keyCols [], tags [], staleSeconds 30
sourceColumns(wf): string[]          // distinct: ts_col, valueCol (not for 'row'), keyCols ('count' only), tag cols, resultCol
workflowProblem(wf, scene): string   // '' when ready
detectReleases(wf, state | null, rows): { state, releases: [{ tags: [{ label, value }], result }] }
feedWorkflow(entry | null, wf, { rows, readAt, mountedAt, key }): { entry: { key, readAt, state } | null, releases }
tagText(value): string
resultStripe(value): { kind: 'pass'|'fail'|'other', text } | null
machineNote({ failed, rows, lastReleaseAt, mountedAt, now, staleSeconds }): '' | 'STALE' | 'NO DATA'
nearBeltEnd(scene, conveyorId, [x, z], len, height = 0.3): boolean  // belt length - beltOffset(...) <= len
```

`machineNote`: `NO DATA` when `failed` or `rows` is empty; `''` while `rows` is `undefined` (still loading).

`workflowProblem` returns the first of: `Choose a product.` (missing, or not a template), `Choose a conveyor.`, `Choose a table and timestamp column.`, `Choose the count column.` / `Choose the on/off column.`, `Use at most 8 different columns.`

`rows` arrive newest first, as `/schema/rows` returns them. Algorithm:

- Time key: `Date.parse(ts without its fraction) * 1000 + fraction padded to 6 digits`. Rows without a parsable timestamp are ignored.
- `state === null` is the baseline: record and release nothing.
- `state = { newest, seen: {signature: count}, counts: {identity: number}, on }`.
- `row`: signature is `JSON.stringify` of the raw `sourceColumns` values. New rows are those with time key `>= state.newest` that exceed `state.seen`'s count for their signature; release oldest first.
- `count`: identity is `JSON.stringify(keyCols values)`; with no `keyCols` look only at `rows[0]`. Take the newest row per identity. Known identity: release `floor(value - previous)` if positive, then store value. Unknown identity: release `floor(value)` only if its time key `>= state.newest`; store value. Identities not in this read keep their stored value. A non-numeric value leaves its identity unchanged.
- `trigger`: on is `true`, a non-zero number, or `'true' | 'on' | '1'` in any case. Release one on off → on, from `rows[0]`; null leaves `on` unchanged.
- Cap the releases of one call at `MAX_BURST`.
- `feedWorkflow`: ignore a read when `rows` is null, `readAt < mountedAt`, or `readAt` equals the entry's. Baseline when there is no entry, `key` differs, or `readAt - entry.readAt > GAP_MS`.

- [ ] **Step 1: Write `workflow.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { detectReleases, feedWorkflow, resultStripe, tagText, sourceColumns, machineNote, nearBeltEnd } from './workflow.js'
import { patchObject, starterScene } from './twinDoc.js'

const wf = (over = {}) => ({
  rule: 'count', valueCol: 'qty', keyCols: ['batch'], tags: [{ label: 'Lot', col: 'lot' }],
  resultCol: null, source: { table: 't', ts_col: 'ts' }, ...over,
})
const row = (sec, over = {}) => ({ ts: `2026-12-22T10:00:${String(sec).padStart(2, '0')}+07:00`, batch: 'B1', lot: 'L1', qty: 0, ...over })
const run = (cfg, ...reads) => {
  let state = null
  return reads.map((rows) => {
    const out = detectReleases(cfg, state, rows)
    state = out.state
    return out.releases.length
  })
}

test('count: baseline is silent, a rise releases that many with the row tags', () => {
  assert.deepEqual(run(wf(), [row(1, { qty: 10 })], [row(2, { qty: 13 })]), [0, 3])
  const base = detectReleases(wf(), null, [row(1, { qty: 1 })])
  assert.deepEqual(detectReleases(wf(), base.state, [row(2, { qty: 2 })]).releases[0].tags, [{ label: 'Lot', value: 'L1' }])
})
test('count: text numbers count', () => {
  assert.deepEqual(run(wf(), [row(1, { qty: '10' })], [row(2, { qty: '12' })]), [0, 2])
})
test('count: two identities alternating as newest never fake a drop', () => {
  const a = (sec, qty) => row(sec, { batch: 'A', qty })
  const b = (sec, qty) => row(sec, { batch: 'B', qty })
  assert.deepEqual(run(wf(), [a(2, 50), b(1, 10)], [b(3, 11), a(2, 50)], [a(4, 51), b(3, 11)]), [0, 1, 1])
})
test('count: a reset releases nothing; a new identity releases its count', () => {
  assert.deepEqual(run(wf(), [row(1, { qty: 40 })], [row(2, { qty: 0 })], [row(3, { qty: 2 })]), [0, 0, 2])
  assert.deepEqual(run(wf({ keyCols: [] }), [row(1, { qty: 40 })], [row(2, { batch: 'B2', qty: 1 })]), [0, 0])
  assert.deepEqual(run(wf(), [row(1, { qty: 40 })], [row(2, { batch: 'B2', qty: 3 }), row(1, { qty: 40 })]), [0, 3])
})
test('count: one read never releases more than 20', () => {
  assert.deepEqual(run(wf(), [row(1, { qty: 0 })], [row(2, { qty: 500 })]), [0, 20])
})
test('row: each unseen row releases once, identical rows count twice, late rows are skipped', () => {
  const cfg = wf({ rule: 'row' })
  assert.deepEqual(run(cfg, [row(5)], [row(6), row(6), row(5)], [row(6), row(6), row(5), row(4)]), [0, 2, 0])
})
test('row: microseconds separate rows', () => {
  const at = (f) => ({ ...row(1), ts: `2026-12-22T10:00:01.${f}+07:00` })
  assert.deepEqual(run(wf({ rule: 'row' }), [at('000001')], [at('000002'), at('000001')]), [0, 1])
})
test('trigger: only off to on releases, and null keeps the last state', () => {
  const cfg = wf({ rule: 'trigger', valueCol: 'on' })
  const on = (sec, v) => [row(sec, { on: v })]
  assert.deepEqual(run(cfg, on(1, false), on(2, true), on(3, true), on(4, null), on(5, true), on(6, 0), on(7, '1')), [0, 1, 0, 0, 0, 0, 1])
})
test('feed: ignores reads from before the view opened, re-baselines after a gap or a new key', () => {
  const read = (readAt, qty, key = 'k') => ({ rows: [row(1, { qty })], readAt, mountedAt: 1000, key })
  assert.equal(feedWorkflow(null, wf(), read(500, 1)).entry, null)
  let out = feedWorkflow(null, wf(), read(2000, 1))
  out = feedWorkflow(out.entry, wf(), read(4000, 3))
  assert.equal(out.releases.length, 2)
  assert.equal(feedWorkflow(out.entry, wf(), read(4000, 9)).releases.length, 0)
  assert.equal(feedWorkflow(out.entry, wf(), read(20000, 9)).releases.length, 0)
  assert.equal(feedWorkflow(out.entry, wf(), read(6000, 9, 'other')).releases.length, 0)
})
test('tag text and result stripe', () => {
  assert.equal(tagText(null), '–')
  assert.equal(tagText(''), '–')
  assert.equal(tagText('ABCDEFGHIJKLMNOPQRST'), 'ABCDEFGHIJKLM…')
  assert.deepEqual(resultStripe('ok'), { kind: 'pass', text: 'PASS' })
  assert.deepEqual(resultStripe(0), { kind: 'fail', text: 'FAIL' })
  assert.deepEqual(resultStripe('HOLD'), { kind: 'other', text: 'HOLD' })
  assert.equal(resultStripe(null), null)
})
test('columns are distinct', () => {
  assert.deepEqual(sourceColumns(wf({ tags: [{ label: 'B', col: 'batch' }] })), ['ts', 'qty', 'batch'])
})
test('machine note', () => {
  const base = { failed: false, rows: [row(1)], lastReleaseAt: null, mountedAt: 0, staleSeconds: 30 }
  assert.equal(machineNote({ ...base, now: 29000 }), '')
  assert.equal(machineNote({ ...base, now: 30000 }), 'STALE')
  assert.equal(machineNote({ ...base, rows: [], now: 1 }), 'NO DATA')
  assert.equal(machineNote({ ...base, failed: true, now: 1 }), 'NO DATA')
  assert.equal(machineNote({ ...base, rows: undefined, now: 90000 }), '')
})
test('warns when the machine sits at the far end of the belt', () => {
  const scene = starterScene()
  assert.equal(nearBeltEnd(scene, 'conv-1', [6, 0], 0.4), true)
  assert.equal(nearBeltEnd(patchObject(scene, 'conv-1', { rotY: 180 }), 'conv-1', [6, 0], 0.4), false)
})
```

- [ ] **Step 2:** Add `src/pages/digitalTwin/workflow.test.js` to the `test` script. Run `node --test src/pages/digitalTwin/workflow.test.js` in `scada-frontend`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `workflow.js`.
- [ ] **Step 4:** Run the same command. Expected: all pass.

### Task 2: Belt movement for released products

**Files:** Create `beltItems.js`, `beltItems.test.js`. Modify `scada-frontend/package.json`.

**Interfaces — Produces:**

```js
export const MAX_QUEUE = 20, MAX_RIDING = 40, GAP_M = 0.15, PUSH_S = 0.6
createRun(): { items: [], queue: [], nextUid: 1 }
enqueue(run, releases): number   // accepted; release = { machineId, conveyorId, entry, len, ...payload }
stepRun(run, dt, belt): boolean  // true when the set of items changed
// belt(conveyorId) -> { mps, length } | null
// item = release + { uid, s, age }
```

Mutates `run` in place (it is stepped every frame). Order per call: drop items and queued releases whose belt is missing; advance each item from its first frame (`age += dt`; `s += mps * dt` when `mps > 0`; remove when `s >= length`; the push from the machine is only drawn, so spacing is never lost to it); then, per conveyor, release the oldest queued one when the belt moves, fewer than `MAX_RIDING` ride it, and every item on it satisfies `|item.s - release.entry| >= (item.len + release.len) / 2 + GAP_M`.

- [ ] **Step 1: Write `beltItems.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRun, enqueue, stepRun } from './beltItems.js'

const rel = (over = {}) => ({ machineId: 'm1', conveyorId: 'c1', entry: 1, len: 0.4, ...over })
const moving = () => ({ mps: 1, length: 5 })

test('releases are spaced, ride, and leave at the end', () => {
  const run = createRun()
  enqueue(run, [rel(), rel()])
  assert.equal(stepRun(run, 0, moving), true)
  assert.equal(run.items.length, 1)
  stepRun(run, 0.6, moving)
  assert.equal(run.items[0].s, 1.6)
  assert.equal(run.items.length, 2)
  for (let i = 0; i < 100; i++) stepRun(run, 0.1, moving)
  assert.equal(run.items.length, 0)
})
test('two machines on one belt never overlap', () => {
  const run = createRun()
  enqueue(run, [rel(), rel({ machineId: 'm2', entry: 1.2 })])
  stepRun(run, 0, moving)
  assert.equal(run.items.length, 1)
})
test('a new product moves with the belt, so the one behind cannot run into it', () => {
  const run = createRun()
  enqueue(run, [rel({ entry: 0.4 }), rel({ machineId: 'm2', entry: 1 })])
  stepRun(run, 0, moving)
  stepRun(run, 0, moving)
  stepRun(run, 0.5, moving)
  assert.ok(Math.abs(run.items[1].s - run.items[0].s - 0.6) < 1e-9)
})
test('a stopped belt holds releases', () => {
  const run = createRun()
  enqueue(run, [rel()])
  stepRun(run, 1, () => ({ mps: 0, length: 5 }))
  assert.equal(run.items.length, 0)
  assert.equal(run.queue.length, 1)
})
test('a missing belt drops waiting and riding products', () => {
  const run = createRun()
  enqueue(run, [rel(), rel()])
  stepRun(run, 0, moving)
  stepRun(run, 0.1, () => null)
  assert.equal(run.items.length + run.queue.length, 0)
})
test('the queue takes 20', () => {
  const run = createRun()
  assert.equal(enqueue(run, Array.from({ length: 30 }, () => rel())), 20)
  assert.equal(enqueue(run, [rel()]), 0)
})
```

- [ ] **Step 2:** Add the file to the `test` script; run it. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `beltItems.js`.
- [ ] **Step 4:** Run it. Expected: all pass.

### Task 3: Scene clean-up and server validation

**Files:** Modify `twinDoc.js` (`removeObject`), `twinDoc.test.js`, `scada-mml-backend/digi_twin/layout_doc.py`, `scada-mml-backend/tests/test_digi_twin_layout_doc.py`.

**Interfaces — Consumes:** the data shapes above.

- [ ] **Step 1:** Add a `twinDoc.test.js` test `removing a product or belt clears it from machine workflows`: remove `product-1` → machine's `options.workflow.productId` is `undefined`, `conveyorId` kept; remove the conveyor → `conveyorId` is `undefined`; machine `position` unchanged.
- [ ] **Step 2:** Add pytest cases using the file's `obj`, `scene`, `bad` helpers. Valid: the machine and product shapes above; a machine with only `{"enabled": True}`. Each rejected, message naming the object and the word `workflow`: on a conveyor; on a `tower` machine with `enabled: True`; `rule: "other"`; `source` without `ts_col`; 5 tags; 3 `keyCols`; 9 distinct columns; `staleSeconds: 0`; a tag label over 24 characters.
- [ ] **Step 3:** Run both. `node --test src/pages/digitalTwin/twinDoc.test.js`; in `scada-mml-backend`, `.\venv\Scripts\python.exe -m pytest tests/test_digi_twin_layout_doc.py`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement: the clean-up in `removeObject`, and `_check_workflow(where: str, options: dict, obj_type: str)` called from `validate`. Incomplete settings are valid; only shapes and limits are checked. Columns are counted as `sourceColumns` counts them.
- [ ] **Step 5:** Run both again. Expected: all pass.

### Task 4: Inspector settings

**Files:** Create `WorkflowSettings.jsx`, `WorkflowSourceDialog.jsx`. Modify `TwinInspector.jsx` (new `scene` prop), `TwinEditor.jsx` (pass `scene`).

**Interfaces — Consumes:** Task 1 helpers; `useBindingCatalogue({ open, form })` from `../monitor/useBindingCatalogue`; `NumberField`, `TextField` from `./fields`.

**Produces:** `<WorkflowSettings obj scene onPatch />`; `<WorkflowSourceDialog open value onClose onSave />`, where `onSave` gets `{ source, rule, valueCol, keyCols, tags, resultCol }`.

- [ ] **Step 1:** `WorkflowSettings`, shown when `canWorkflow(obj)`, a section headed `Workflow` with a checkbox `Workflow`.
  - Product, when on: note `Template: machines can release it. It is hidden in the live view.`
  - Machine, when on: `Product` select (templates in the scene; with none, note `Switch Workflow on for a product first.`), `Conveyor` select, button `Choose table and columns` (`Change table and columns` once set) with one line naming the table and rule, `NumberField` `Show STALE after (seconds)` min 1, and `workflowProblem` in `styles.problem`. When `nearBeltEnd` is true, also show (without blocking) `This machine is at the end of the belt, so products leave at once. Move it toward the start, or rotate the belt 180°.`
- [ ] **Step 2:** `WorkflowSourceDialog`, same MUI dialog and field styles as `TwinBindingDialog`: Connection (first option `Follow header selection`), Table, Timestamp column (required), Filter column and value, `Release a product when` (`A count column goes up`, `A new row arrives`, `An on/off column turns on`), Count or On/off column (`value_columns`; on/off adds `bool_columns`), `Columns that identify a row` (two optional selects, count rule), Tag lines (up to 4 rows of label, max 24 characters, and column, with `Add tag line` and remove), Result column (optional). Column lists for identity, tags and result are every name in any array of `columnsQuery.data`. Changing the table clears column choices. `Save` is disabled without table and timestamp or above 8 distinct columns, with the reason shown. The row rule shows the note `For tables that only add rows: a row edited in place counts again.`
- [ ] **Step 3:** The dialog stops `keydown` propagation so the editor's Delete/arrow shortcuts do not act behind it.
- [ ] **Step 4:** `npm run build` in `scada-frontend`. Expected: succeeds.

### Task 5: Live view

**Files:** Create `useWorkflow.js`, `objects/ReleasedProducts.jsx`, `objects/TravellerTag.jsx`. Modify `objects/Product3D.jsx`, `objects/Machine3D.jsx`, `TwinScene.jsx`, `TwinViewer.jsx`, `DigitalTwinPage.jsx` (only `key={activeLayoutId}` on `TwinViewer`).

**Interfaces — Consumes:** Tasks 1 and 2; `fetchSchemaRows`, `fromPrimarySource` from `@/api/schema`; `beltFrame`, `beltOffset`, `modelRotation` from `./twinDoc`.

**Produces:** `useWorkflow({ scene, speeds, now }): { run, notes: Map<machineId, string>, version, changed() }`; `ProductBody({ obj, model, selected })` exported from `Product3D.jsx` (the existing library/symbol/box choice, moved unchanged); `<ReleasedProducts run scene speeds models selectedId onSelect onChange />`.

- [ ] **Step 1:** `useWorkflow`: one query per ready machine (`workflowProblem` is `''`), with `useQueries`: key `['twin-workflow-rows', id, source, columns, selectionKey]`, `refetchInterval: 2000`, `gcTime: 0`, `retry: false`, no placeholder data, rows from `fromPrimarySource(res.tables, res.sources)?.rows ?? null`, `limit: ROW_LIMIT`. For the note, `failed` is `isError || data === null` and `rows` is `data` (`undefined` while loading). An effect feeds each result through `feedWorkflow` (key: the JSON of source, rule, columns and `selectionKey`; `readAt`: `dataUpdatedAt`) and `enqueue`s releases with `entry = beltOffset(belt, [machine.x, machine.z], h)`, `len = template.size[0]`, plus `templateId`. State changes only when something is enqueued. `lastReleaseAt` is updated whenever `releases.length > 0`, even if the queue is full, so a busy machine never reads `STALE`.
- [ ] **Step 2:** `ReleasedProducts`: one `useFrame` calling `stepRun(run, Math.min(dt, 0.1), belt)`; call `onChange` when it returns true. Each item's position is `beltFrame(belt, h).origin + dir * s`; while `age < PUSH_S` it is drawn part-way there, a lerp by `age / PUSH_S` from the machine's X/Z at that height (no push under `prefers-reduced-motion`). Nest rotations as `Product3D` does: outer group `modelRotation(belt)`, inner group `modelRotation(template)`. Select id is `run:<uid>`. The 3 newest items on each belt get the full tag, older ones the stub.
- [ ] **Step 3:** `TravellerTag`: a screen-size canvas sprite like `Tag`, anchored at its bottom (`center={[0.5, 0]}`): manila card with cut top corners and a punched hole, labels in `system-ui`, values in `ui-monospace, Consolas, monospace` through `tagText`, result stripe from `resultStripe`, a string down to the product. `compact` draws the first tag line only. No tags and no result: render nothing. Dispose the texture as `Tag` does.
- [ ] **Step 4:** `TwinScene` takes an optional `workflow` prop. With it (live view): leave out templates, render `ReleasedProducts`, pass `note` to `Machine3D`. Without it (editor): templates show a `Tag` reading `TEMPLATE`. `Machine3D` passes `detail={note}`, `warn={note === 'NO DATA'}` to its `Tag`.
- [ ] **Step 5:** `TwinViewer` calls `useWorkflow`, and on selecting a `run:` id keeps a snapshot of that item, so its panel (title: template name; every tag line in full, and the result) stays after the product leaves the belt.
- [ ] **Step 6:** `npm test` and `npm run build`. Expected: both succeed.

### Task 6: Check it in the browser

- [ ] **Step 1:** Start the dev server with `preview_start`. If the page needs a sign-in the session does not have, ask the user.
- [ ] **Step 2:** Open another route (such as `/monitor`) first, because the layout read is cached for good. There, patch `XMLHttpRequest` so that the layout read returns a fake scene (belt, template product, configured machine), `/schema/rows` returns rows you control, and **every non-GET `/digital-twin/` request is answered by the patch and never forwarded**, so the real scene cannot be overwritten. Then go to the Digital Twin through the sidebar. A full reload removes the patch.
- [ ] **Step 3:** Check, with screenshots: nothing releases on open; raising the count releases that many, spaced, with tags; a stopped belt holds them; `STALE` and `NO DATA` show; clicking a product shows its values; the white background keeps the tag readable; the editor shows `TEMPLATE` and the inspector and dialog work; with the sample layout (machine past the belt end) the warning shows; no console errors.
- [ ] **Step 4:** Report what was checked against fakes and what was not checked against a real table, and that the new server checks apply only after the API service is restarted (do not restart it).
