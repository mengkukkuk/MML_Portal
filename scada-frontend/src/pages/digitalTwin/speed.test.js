import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingKey, collectBindings, resolveSpeed } from './speed.js'

const B = (filter_val, extra = {}) => ({
  datasource_id: null, table: 'device_readings', value_col: 'value_num',
  filter_col: 'reading_key', filter_val, ts_col: 'ts', ...extra,
})
const NOW = 1_000_000
const STALE = 6000
const reading = (b, value, ts = NOW - 500) => [bindingKey(b), { value, ts }]

const belt = (speed, extra = {}) => ({ id: 'conv-1', type: 'conveyor', options: { speed, ...extra } })
const sceneOf = (...objects) => ({ objects })
const run = (obj, scene, entries = []) => resolveSpeed(obj, scene, new Map(entries), NOW, STALE)

test('a fixed speed passes through', () => {
  const o = belt({ mode: 'fixed', value: 0.8 })
  assert.deepEqual(run(o, sceneOf(o)), { mps: 0.8, state: 'fixed' })
})

test('a bound speed follows a fresh reading', () => {
  const b = B('CV-01.speed')
  const o = belt({ mode: 'binding', value: 0.5, binding: b })
  assert.deepEqual(run(o, sceneOf(o), [reading(b, 2.5)]), { mps: 2.5, state: 'live' })
})

test('the expression scales the reading', () => {
  const b = B('CV-01.speed')
  const o = belt({ mode: 'binding', value: 0, binding: b, expr: 'a/10' })
  assert.equal(run(o, sceneOf(o), [reading(b, 25)]).mps, 2.5)
})

test('a missing, null, NaN or untimestamped reading is no-data, never the fixed value', () => {
  const b = B('CV-01.speed')
  const o = belt({ mode: 'binding', value: 0.9, binding: b })
  const nodata = { mps: 0, state: 'nodata' }
  assert.deepEqual(run(o, sceneOf(o), []), nodata)
  assert.deepEqual(run(o, sceneOf(o), [reading(b, null)]), nodata)
  assert.deepEqual(run(o, sceneOf(o), [reading(b, Number.NaN)]), nodata)
  assert.deepEqual(run(o, sceneOf(o), [reading(b, 2, null)]), nodata)
})

test('bound speeds use the latest row regardless of age unless the timeout is enabled', () => {
  const b = B('conveyor', { filter_col: 'tag' })
  const speed = { mode: 'binding', binding: b, max: 20 }
  const old = [reading(b, 20, NOW - 168000)]
  for (const spec of [speed, { ...speed, useLatest: true }]) {
    const o = belt(spec)
    const product = { type: 'product', options: { conveyorId: o.id, speed: { mode: 'inherit' } } }
    const scene = sceneOf(o, product)
    assert.deepEqual(run(o, scene, old), { mps: 20, state: 'retained' })
    assert.deepEqual(run(product, scene, old), run(o, scene, old))
    assert.equal(run(o, scene, [reading(b, 0)]).mps, 0)
  }
  const timed = belt({ ...speed, useLatest: false })
  assert.deepEqual(run(timed, sceneOf(timed), old), { mps: 0, state: 'nodata' })
  assert.equal(run(timed, sceneOf(timed), [reading(b, 20)]).mps, 20)
})

test('a reading exactly at the stale limit is still live', () => {
  const b = B('CV-01.speed')
  const o = belt({ mode: 'binding', value: 0, binding: b })
  assert.equal(run(o, sceneOf(o), [reading(b, 2, NOW - STALE)]).state, 'live')
})

test('negative readings stop the belt and absurd ones clamp to max', () => {
  const b = B('CV-01.speed')
  const o = belt({ mode: 'binding', value: 0, binding: b, max: 3 })
  assert.equal(run(o, sceneOf(o), [reading(b, -4)]).mps, 0)
  assert.equal(run(o, sceneOf(o), [reading(b, 1e9)]).mps, 3)
  const uncapped = belt({ mode: 'binding', value: 0, binding: b })
  assert.equal(run(uncapped, sceneOf(uncapped), [reading(b, 1e9)]).mps, 10)
})

test('an expression that does not compile or does not give a number is no-data', () => {
  const b = B('CV-01.speed')
  const bad = belt({ mode: 'binding', value: 0, binding: b, expr: 'a +' })
  assert.equal(run(bad, sceneOf(bad), [reading(b, 2)]).state, 'nodata')
  const nan = belt({ mode: 'binding', value: 0, binding: b, expr: 'sqrt(a)' })
  assert.equal(run(nan, sceneOf(nan), [reading(b, -4)]).state, 'nodata')
})

test('a run flag reading 0 stops the belt whatever its speed says', () => {
  const sp = B('CV-01.speed')
  const rf = B('CV-01.run')
  const o = belt({ mode: 'binding', value: 0, binding: sp }, { runBinding: rf })
  assert.deepEqual(run(o, sceneOf(o), [reading(sp, 2), reading(rf, 0)]), { mps: 0, state: 'stopped' })
  assert.equal(run(o, sceneOf(o), [reading(sp, 2), reading(rf, 1)]).state, 'live')
  assert.equal(run(o, sceneOf(o), [reading(sp, 2)]).state, 'live') // flag not reporting: speed decides
})

test('a product follows its belt, including the belt having no data', () => {
  const b = B('CV-01.speed')
  const conv = belt({ mode: 'binding', value: 0, binding: b })
  const p = { id: 'p-1', type: 'product', options: { conveyorId: 'conv-1', speed: { mode: 'inherit', value: 0 } } }
  const scene = sceneOf(conv, p)
  assert.deepEqual(run(p, scene, [reading(b, 1.5)]), { mps: 1.5, state: 'live' })
  assert.deepEqual(run(p, scene, []), { mps: 0, state: 'nodata' })
})

test('an unattached or orphaned inheriting product is stopped', () => {
  const free = { id: 'p-1', type: 'product', options: { speed: { mode: 'inherit', value: 0 } } }
  assert.deepEqual(run(free, sceneOf(free)), { mps: 0, state: 'stopped' })
  const orphan = { ...free, options: { conveyorId: 'gone', speed: { mode: 'inherit', value: 0 } } }
  assert.deepEqual(run(orphan, sceneOf(orphan)), { mps: 0, state: 'stopped' })
})

test('a product may have its own bound speed', () => {
  const b = B('P.speed')
  const p = { id: 'p-1', type: 'product', options: { speed: { mode: 'binding', value: 0, binding: b } } }
  assert.equal(run(p, sceneOf(p), [reading(b, 0.7)]).mps, 0.7)
})

test('bindingKey ignores presentation and tells connections and filters apart', () => {
  assert.equal(bindingKey(B('a')), bindingKey({ ...B('a'), label: 'x' }))
  assert.notEqual(bindingKey(B('a')), bindingKey(B('b')))
  assert.notEqual(bindingKey(B('a')), bindingKey(B('a', { datasource_id: 2 })))
  assert.equal(bindingKey(B(7)), bindingKey(B('7')))
})

test('collectBindings gathers every binding once', () => {
  const sp = B('CV-01.speed')
  const rf = B('CV-01.run')
  const st = B('OV-01.state')
  const scene = sceneOf(
    belt({ mode: 'binding', value: 0, binding: sp }, { runBinding: rf }),
    { id: 'conv-2', type: 'conveyor', options: { speed: { mode: 'binding', value: 0, binding: { ...sp } } } },
    { id: 'm', type: 'machine', options: { statusBinding: st, showValue: { binding: sp } } },
    { id: 'c', type: 'camera', options: {} },
    belt({ mode: 'fixed', value: 1, binding: B('ignored') }),
  )
  const keys = collectBindings(scene).map(bindingKey).sort()
  assert.deepEqual(keys, [sp, rf, st].map(bindingKey).sort())
})

test('collectBindings includes a camera\'s pass, fail and cycle columns', () => {
  const [p, f, c] = [B('c.pass'), B('c.fail'), B('c.cycle')]
  const scene = sceneOf({ id: 'c', type: 'camera', options: { passBinding: p, failBinding: f, cycleBinding: c } })
  assert.deepEqual(collectBindings(scene).map(bindingKey).sort(), [p, f, c].map(bindingKey).sort())
})

const piece = (id, x, speed, variant, links) => ({
  id, type: 'conveyor', position: [x, 0.2, 0], size: [2, 0.4, 1], rotX: 0, rotY: 0, rotZ: 0,
  options: { speed, ...(variant && { variant }), ...(links && { links }) },
})
const to = (id) => ({ out: { id, port: 'in' } })

test('a joined run moves at its first belt\'s speed and stops with its run flag', () => {
  const flag = B('CV-01.run')
  const a = piece('a', 0, { mode: 'fixed', value: 0.8 }, null, to('b'))
  const b = piece('b', 2, { mode: 'fixed', value: 3 })
  assert.deepEqual(run(b, sceneOf(a, b)), { mps: 0.8, state: 'fixed' })
  const stopped = { ...a, options: { ...a.options, runBinding: flag } }
  assert.equal(run(b, sceneOf(stopped, b), [reading(flag, 0)]).state, 'stopped')
})

test('a junction keeps its own speed and the belts after it follow that', () => {
  const a = piece('a', -2, { mode: 'fixed', value: 1 }, null, { out: { id: 'j', port: 'west' } })
  const j = piece('j', 0, { mode: 'fixed', value: 2 }, 'cross', { east: { id: 'b', port: 'in' } })
  const b = piece('b', 2, { mode: 'fixed', value: 3 })
  const scene = sceneOf(a, j, b)
  assert.equal(run(j, scene).mps, 2)
  assert.equal(run(b, scene).mps, 2)
})

test('a product on a follower belt moves at the run speed', () => {
  const a = piece('a', 0, { mode: 'fixed', value: 0.8 }, null, to('b'))
  const b = piece('b', 2, { mode: 'fixed', value: 3 })
  const product = { id: 'p', type: 'product', options: { conveyorId: 'b', speed: { mode: 'inherit', value: 0 } } }
  assert.equal(run(product, sceneOf(a, b, product)).mps, 0.8)
})
