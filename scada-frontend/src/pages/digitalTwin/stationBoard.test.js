import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingKey } from './speed.js'
import { liveFigures, offlineText, verdictFor, withDevice } from './stationBoard.js'

const NOW = Date.parse('2026-12-18T10:10:00Z')
const dev = (extra = {}) => ({
  code: 'ST-01', online: true, last_ok: true, last_serial_number: 'PCB-1', last_defect_class: null,
  pass_count: 9, fail_count: 1, last_cycle_time_ms: 50, last_seen_at: '2026-12-18T10:05:00Z', ...extra,
})
const cam = (code = 'ST-01', options = {}) => ({ code, obj: { id: 'c', type: 'camera', options } })
const card = (device, camera = cam()) => withDevice(camera, new Map(device ? [[device.code, device]] : []))
const live = (entries = []) => ({ readings: new Map(entries), now: NOW, staleMs: 6000 })
const STATUS = { table: 't', value_col: 'ok', ts_col: 'ts' }
const status = (value, ts = NOW) => [bindingKey(STATUS), { value, ts }]

test('live, offline, unlinked, and unknown while the device list cannot be read', () => {
  assert.equal(card(dev()).state, 'live')
  assert.equal(card(dev({ online: false })).state, 'offline')
  assert.equal(card(null).state, 'unlinked')
  assert.equal(card(null, cam(null)).state, 'unlinked')
  assert.equal(withDevice(cam(), null).state, 'unknown')
  assert.equal(withDevice(cam(null), null).state, 'unlinked')
})

test('an online device gives the figures and the verdict with its serial', () => {
  const c = card(dev())
  const figures = liveFigures(c, live())
  assert.deepEqual([figures.pass, figures.fail, figures.yieldPct, figures.cycleMs], [9, 1, 90, 50])
  assert.deepEqual(verdictFor(c, figures), { kind: 'pass', defect: null, serial: 'PCB-1' })
})

test('a failure names the defect; a pass never shows an old one', () => {
  const failed = card(dev({ last_ok: false, last_defect_class: 'Missing_Screw' }))
  assert.deepEqual(verdictFor(failed, liveFigures(failed, live())), { kind: 'fail', defect: 'Missing_Screw', serial: 'PCB-1' })
  const passed = card(dev({ last_defect_class: 'Stale_Defect' }))
  assert.equal(verdictFor(passed, liveFigures(passed, live())).defect, null)
})

test('an offline device shows neither its last verdict nor its counters', () => {
  const c = card(dev({ online: false }))
  const figures = liveFigures(c, live())
  assert.deepEqual(figures, { pass: null, fail: null, cycleMs: null, yieldPct: null, verdict: null })
  assert.equal(verdictFor(c, figures).kind, 'none')
})

test('a fresh bound status is a verdict without a device; a stale one is not', () => {
  const c = card(null, cam(null, { statusBinding: STATUS }))
  assert.deepEqual(verdictFor(c, liveFigures(c, live([status(0)]))), { kind: 'fail', defect: null, serial: null })
  assert.equal(verdictFor(c, liveFigures(c, live([status(1, NOW - 60_000)]))).kind, 'none')
})

test('a bound verdict never borrows the serial of an offline device', () => {
  const c = card(dev({ online: false }), cam('ST-01', { statusBinding: STATUS }))
  assert.deepEqual(verdictFor(c, liveFigures(c, live([status(1)]))), { kind: 'pass', defect: null, serial: null })
})

test('a live card with no result yet has no verdict', () => {
  const c = card(dev({ last_ok: null }))
  assert.equal(verdictFor(c, liveFigures(c, live())).kind, 'none')
})

test('offlineText says why the card is not live', () => {
  assert.equal(offlineText(card(dev({ online: false })), NOW), 'Offline · last seen 5 min ago')
  assert.equal(offlineText(card(dev({ online: false, last_seen_at: null })), NOW), 'Offline · never seen')
  assert.equal(offlineText(card(null), NOW), 'Not linked to a device')
  assert.equal(offlineText(withDevice(cam(), null), NOW), 'The device status could not be read.')
})
