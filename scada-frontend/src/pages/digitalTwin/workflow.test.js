import test from 'node:test'
import assert from 'node:assert/strict'
import {
  baselineKey, canWorkflow, detectReleases, feedWorkflow, isTemplate, launchItems, machineNote, machineWorkflow,
  nearBeltEnd, resultStripe, sourceColumns, tagLines, tagText, workflowProblem,
} from './workflow.js'
import { newObject, patchObject, starterScene } from './twinDoc.js'
import { modelLibrary } from './modelLibrary.js'
import { productModels } from './productTypes.js'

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
  assert.equal(tagText(true), 'Yes')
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
test('who can have workflow, and what is still missing', () => {
  const machine = { id: 'm', type: 'machine', options: { workflow: { enabled: true } } }
  const tower = { id: 't', type: 'machine', options: { variant: 'tower', workflow: { enabled: true } } }
  const product = { id: 'p', type: 'product', options: { workflow: { enabled: true } } }
  assert.equal(canWorkflow(machine), true)
  assert.equal(canWorkflow(tower), false)
  assert.equal(canWorkflow(product), true)
  assert.equal(machineWorkflow(tower), null)
  assert.equal(isTemplate(product), true)
  const cfg = machineWorkflow(machine)
  assert.equal(cfg.rule, 'count')
  assert.equal(cfg.staleSeconds, 30)
  const scene = { objects: [machine, product, { id: 'c', type: 'conveyor', options: {} }] }
  const source = { table: 't', ts_col: 'ts' }
  assert.equal(workflowProblem(cfg, scene), 'Choose a product.')
  assert.equal(workflowProblem({ ...cfg, productId: 'p' }, scene), 'Choose a conveyor.')
  const placed = { ...cfg, productId: 'p', conveyorId: 'c' }
  assert.equal(workflowProblem(placed, scene), 'Choose a table and timestamp column.')
  assert.equal(workflowProblem({ ...placed, source }, scene), 'Choose the count column.')
  assert.equal(workflowProblem({ ...placed, source, rule: 'trigger' }, scene), 'Choose the on/off column.')
  assert.equal(workflowProblem({ ...placed, source, rule: 'row' }, scene), '')
  const wide = { ...placed, source, valueCol: 'q', keyCols: ['a', 'b'], resultCol: 'r', tags: ['c', 'd', 'e', 'f'].map((col) => ({ label: col, col })) }
  assert.equal(workflowProblem(wide, scene), 'Use at most 8 different columns.')
})
test('feed: a different connection answering starts again, and says so', () => {
  const read = (readAt, qty, sourceId) => ({ rows: [row(1, { qty })], readAt, mountedAt: 1000, key: 'k', sourceId })
  let out = feedWorkflow(null, wf(), read(2000, 5, 1))
  assert.equal(out.switched, false)
  out = feedWorkflow(out.entry, wf(), read(4000, 700, 2))
  assert.equal(out.releases.length, 0)
  assert.equal(out.switched, true)
  out = feedWorkflow(out.entry, wf(), read(6000, 702, 2))
  assert.equal(out.releases.length, 2)
  assert.equal(out.switched, false)
})
test('count: with more rows than one read holds, a returning row releases one, not its whole count', () => {
  const others = Array.from({ length: 50 }, (_, i) => row(1, { batch: `X${i}`, qty: 5 }))
  const old = (sec, qty) => row(sec, { batch: 'OLD', qty })
  assert.deepEqual(run(wf(), others, [old(2, 901), ...others.slice(1)], [old(3, 903), ...others.slice(1)]), [0, 1, 2])
  assert.deepEqual(run(wf(), others, [row(2, { batch: 'NEW', qty: 0 }), ...others.slice(1)]), [0, 0])
})
test('count: each product carries its own number, oldest first', () => {
  const cfg = wf({ tags: [{ label: 'Lot', col: 'lot' }, { label: 'Count', col: 'qty' }], resultCol: 'qty' })
  const next = (from, to) => detectReleases(cfg, detectReleases(cfg, null, [row(1, { qty: from })]).state, [row(2, { qty: to })]).releases
  const out = next('20', '30')
  assert.deepEqual(out.map((r) => r.tags[1].value), [21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.deepEqual(out.map((r) => r.result), [21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(out[0].tags[0].value, 'L1')
  // a count used as the result is a number, never pass or fail
  assert.equal(out[0].numberedResult, true)
  assert.deepEqual(resultStripe(1, true), { kind: 'other', text: '1' })
  // more than one read may release: the numbers end at the current count
  const capped = next(0, 50)
  assert.deepEqual([capped.length, capped[0].result, capped.at(-1).result], [20, 31, 50])
})
test('a small tag keeps the number', () => {
  const [release] = detectReleases(
    wf({ tags: [{ label: 'Lot', col: 'lot' }, { label: 'Count', col: 'qty' }] }),
    detectReleases(wf(), null, [row(1, { qty: 1 })]).state, [row(2, { qty: 2 })],
  ).releases
  assert.deepEqual(tagLines(release.tags, false, false).map((t) => t.label), ['Lot', 'Count'])
  assert.deepEqual(tagLines(release.tags, true, false).map((t) => t.label), ['Count'])
  assert.deepEqual(tagLines([{ label: 'Lot', value: 'L1' }], true, false).map((t) => t.label), ['Lot'])
  // the number is only in the result stripe: leave the stripe room to show it
  assert.deepEqual(tagLines([{ label: 'Lot', value: 'L1' }], true, true), [])
})

// More than one product type from one machine: the Machine card counts, another read names what runs.
const COUNTER = { datasource_id: 1, table: 'staging_counter', ts_col: 'ts', filter_col: 'merge_filter', filter_val: 'line1-Fill-1' }
const PRODUCTS = { ...COUNTER, table: 'staging_trigger', filter_val: 'YHE line1-Fill-1' }
const card = (over = {}) => ({
  enabled: true, source: PRODUCTS, cols: { product: 'sku_name', batch: 'bath_id' },
  counter: { source: COUNTER, col: 'count01' },
  history: { source: COUNTER, cols: { batch: 'bath_id', counter: 'count01' } }, ...over,
})
const saved = (over = {}) => ({ enabled: true, multi: true, conveyorId: 'conv-1', typeSource: PRODUCTS, typeCol: 'sku_name', ...over })
const filler = (workflow = saved(), machineCard = card()) => ({
  type: 'machine', options: { workflow, ...(machineCard && { machineCard }) },
})
// What the table dialog saved for one product; several products must ignore it.
const OWN = {
  source: { table: 'camera_count_speed', ts_col: 'ts' }, rule: 'row', valueCol: 'count_total', keyCols: ['code'],
  tags: [{ label: 'Lot', col: 'lot' }], resultCol: 'ok',
}
const counted = (sec, count01, bath_id = 1) => ({ ts: row(sec).ts, count01, bath_id })
/** Each poll is [count rows, running name]; returns the names that came out of each. */
const feed = (cfg, polls) => {
  let entry = null
  return polls.map(([rows, name], i) => {
    const out = feedWorkflow(entry, cfg, { rows, name, readAt: 1000 + i, mountedAt: 0, key: 'k' })
    entry = out.entry
    return out.releases.map((r) => r.productType)
  })
}
const models = productModels(modelLibrary({ categories: [] }).categories)
const belted = { objects: [{ id: 'conv-1', type: 'conveyor', options: {} }] }

test('types: the Machine card counts, whatever the workflow table was set to', () => {
  const cfg = machineWorkflow(filler(saved(OWN)))
  assert.deepEqual(
    [cfg.source, cfg.rule, cfg.valueCol, cfg.keyCols, cfg.tags, cfg.resultCol],
    [COUNTER, 'count', 'count01', ['bath_id'], [], undefined],
  )
  assert.deepEqual(sourceColumns(cfg), ['ts', 'count01', 'bath_id'])
  // one product again: its own table is still there
  assert.equal(machineWorkflow(filler(saved({ ...OWN, multi: false }))).source.table, 'camera_count_speed')
})
test('types: without a counter on the card, say so', () => {
  for (const none of [null, card({ enabled: false }), card({ counter: undefined, cols: { product: 'sku_name' } })]) {
    const cfg = machineWorkflow(filler(saved({ source: COUNTER, valueCol: 'count01' }), none))
    assert.equal(workflowProblem(cfg, belted), 'Set up the counter on the Machine card.')
  }
  const cfg = machineWorkflow(filler())
  assert.equal(workflowProblem(cfg, belted), '')
  assert.equal(workflowProblem({ ...cfg, typeCol: undefined }, belted), 'Choose the product name column.')
  assert.equal(workflowProblem({ ...cfg, typeSource: undefined }, belted), 'Choose the product name column.')
})
test('types: a rise releases the product running now; a new name alone releases nothing', () => {
  assert.deepEqual(feed(machineWorkflow(filler()), [
    [[counted(1, 10)], 'Cola'],
    [[counted(2, 12)], 'Cola'],
    [[counted(2, 12)], 'Zero'],
    [[counted(3, 13)], 'Zero'],
    [[counted(4, 14)], ''],
  ]), [[], ['Cola', 'Cola'], [], ['Zero'], ['']])
})
test('types: a new batch counts from zero, and a late update to an old batch is not a jump', () => {
  assert.deepEqual(feed(machineWorkflow(filler()), [
    [[counted(2, 500, 2), counted(1, 9000, 1)], 'Cola'],
    [[counted(3, 2, 3), counted(2, 500, 2), counted(1, 9000, 1)], 'Cola'],
    [[counted(4, 9001, 1), counted(3, 2, 3), counted(2, 500, 2)], 'Cola'],
  ]), [[], ['Cola', 'Cola'], ['Cola']])
})
test('types: with the mode off, releases are shaped as before', () => {
  const first = feedWorkflow(null, wf(), { rows: [row(1, { qty: 1 })], name: 'A', readAt: 1, mountedAt: 0, key: 'k' })
  const { releases } = feedWorkflow(first.entry, wf(), { rows: [row(2, { qty: 2 })], name: 'B', readAt: 2, mountedAt: 0, key: 'k' })
  assert.deepEqual(releases, [{ tags: [{ label: 'Lot', value: 'L1' }], result: null }])
})

const line = () => {
  const belt = starterScene().objects.find((o) => o.id === 'conv-1')
  const machine = { id: 'm', type: 'machine', position: [belt.position[0] - 1, 0.5, belt.position[2]], options: {} }
  const product = newObject('carton', [0, 0], { objects: [] })
  return { scene: { objects: [belt, machine, product] }, machine, product }
}
const typed = (over = {}) => wf({ multi: true, keyCols: [], tags: [], conveyorId: 'conv-1', ...over })
const made = (productType) => ({ tags: [], result: null, ...(productType !== undefined && { productType }) })

test('release: with the mode off, the chosen template comes out', () => {
  const { scene, machine, product } = line()
  const cfg = wf({ conveyorId: 'conv-1', productId: product.id, tags: [] })
  const [item] = launchItems({ scene, machine, wf: cfg, models, releases: [made()] })
  assert.equal(item.template, product)
  assert.deepEqual([item.len, item.machineId, item.conveyorId, 'mapped' in item], [0.6, 'm', 'conv-1', false])
})
test('release: each type brings its own model and spacing', () => {
  const { scene, machine } = line()
  const cfg = typed({ types: [{ value: 'S', model: 'cig-stick' }, { value: 'C', model: 'cig-carton' }] })
  const items = launchItems({ scene, machine, wf: cfg, models, releases: [made('S'), made('C'), made('?')] })
  assert.deepEqual(items.map((i) => [i.template.options.variant, i.len, i.mapped]),
    [['cig-stick', 0.3, true], ['cig-carton', 1, true], [undefined, 0.4, false]])
})
test('release: a splitter still takes typed products in turn', () => {
  const { scene, machine } = line()
  const splitter = { ...newObject('splitter', [0, 0], { objects: [] }), id: 'conv-1' }
  const swapped = { objects: scene.objects.map((o) => (o.id === 'conv-1' ? splitter : o)) }
  const cfg = typed({ types: [{ value: 'S', model: 'cig-stick' }] })
  const [a, b] = launchItems({ scene: swapped, machine, wf: cfg, models, releases: [made('S'), made('?')], turns: new Map() })
  assert.notEqual(a.route, b.route)
})
test('baseline: the mapping and the product table restart nothing; the counter and the mode do', () => {
  const key = (...of) => baselineKey(machineWorkflow(filler(...of)), 's')
  const remapped = saved({
    types: [{ value: 'A', model: 'can', color: '#ff0000' }], otherModel: 'can',
    typeCol: 'other', typeSource: { ...PRODUCTS, table: 'u' },
  })
  assert.equal(key(), key(remapped))
  assert.notEqual(key(), key(saved(), card({ counter: { source: COUNTER, col: 'count02' } })))
  assert.notEqual(key(), key(saved({ ...OWN, multi: false })))
})
