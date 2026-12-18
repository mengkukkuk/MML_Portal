import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingKey } from './speed.js'
import { ageLabel, panelEmptyText, stationFigures } from './stationFigures.js'

const B = (col) => ({ datasource_id: null, table: 't', value_col: col, ts_col: 'ts' })
const NOW = 1_000_000
const STALE = 6000
const fresh = (b, value) => [bindingKey(b), { value, ts: NOW - 500 }]
const old = (b, value) => [bindingKey(b), { value, ts: NOW - 9000 }]
const figures = (obj, device, entries = []) => stationFigures(obj, { device, readings: new Map(entries), now: NOW, staleMs: STALE })
const cam = (options = {}) => ({ id: 'c', type: 'camera', device_code: 'ST-01', options })
const DEV = { pass_count: 90, fail_count: 10, last_cycle_time_ms: 67.1, last_ok: false }

test('figures come from fresh bound readings', () => {
  const p = B('p'); const f = B('f'); const c = B('c')
  const out = figures(cam({ passBinding: p, failBinding: f, cycleBinding: c }), DEV,
    [fresh(p, 30), fresh(f, 10), fresh(c, 55.5)])
  assert.deepEqual([out.pass, out.fail, out.cycleMs, out.yieldPct], [30, 10, 55.5, 75])
})

test('a stale or missing bound reading falls back to the linked device', () => {
  const p = B('p')
  const out = figures(cam({ passBinding: p }), DEV, [old(p, 1)])
  assert.deepEqual([out.pass, out.fail, out.cycleMs], [90, 10, 67.1])
  assert.equal(figures(cam({ passBinding: p }), DEV, [[bindingKey(p), { value: NaN, ts: NOW }]]).pass, 90)
})

test('with no binding and no device every figure is null', () => {
  const out = figures({ id: 'c', type: 'camera', options: {} }, undefined)
  assert.deepEqual(out, { pass: null, fail: null, cycleMs: null, yieldPct: null, verdict: null })
})

test('yield is one decimal and only when both counts are known and the total is above zero', () => {
  assert.equal(figures(cam(), { pass_count: 2, fail_count: 1 }).yieldPct, 66.7)
  assert.equal(figures(cam(), { pass_count: 0, fail_count: 0 }).yieldPct, null)
  assert.equal(figures(cam(), { pass_count: 5 }).yieldPct, null)
})

test('the verdict prefers a fresh status binding over the last result', () => {
  const s = B('s')
  assert.equal(figures(cam({ statusBinding: s }), DEV, [fresh(s, 1)]).verdict, 'pass')
  assert.equal(figures(cam({ statusBinding: s }), { ...DEV, last_ok: true }, [fresh(s, 0)]).verdict, 'fail')
  assert.equal(figures(cam({ statusBinding: s }), DEV, [old(s, 1)]).verdict, 'fail') // stale: last_ok is false
  assert.equal(figures(cam(), { last_ok: true }).verdict, 'pass')
  assert.equal(figures(cam(), {}).verdict, null)
})

test('ageLabel reads naturally and never goes negative', () => {
  const at = (s) => NOW - s * 1000
  assert.equal(ageLabel(at(4), NOW), 'just now')
  assert.equal(ageLabel(at(5), NOW), '5 s ago')
  assert.equal(ageLabel(at(59), NOW), '59 s ago')
  assert.equal(ageLabel(at(60), NOW), '1 min ago')
  assert.equal(ageLabel(at(3600), NOW), '1 h ago')
  assert.equal(ageLabel(at(90_000), NOW), '1 d ago')
  assert.equal(ageLabel(at(-30), NOW), 'just now')
  assert.equal(ageLabel(NaN, NOW), '—')
})

test('empty-state text says what to do', () => {
  assert.match(panelEmptyText({ folder: '', canEdit: true }), /Edit scene/)
  assert.doesNotMatch(panelEmptyText({ folder: '', canEdit: false }), /Edit scene/)
  assert.equal(panelEmptyText({ folder: 'ST-01', canEdit: true }), 'No image yet in ST-01.')
  assert.match(panelEmptyText({ folder: 'ST-01', canEdit: true, folderMissing: true }), /ST-01 was not found/)
})
