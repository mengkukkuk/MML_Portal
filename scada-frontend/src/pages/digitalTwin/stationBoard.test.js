import test from 'node:test'
import assert from 'node:assert/strict'
import { boardCards, offlineText, verdictFor } from './stationBoard.js'

const cam = (id, label, device_code, extra = {}) => ({ id, type: 'camera', label, device_code, options: extra })
const dev = (code, extra = {}) => ({ code, online: true, last_ok: true, last_serial_number: 'PCB-1', last_defect_class: null, ...extra })
const mapOf = (...ds) => new Map(ds.map((d) => [d.code, d]))

test('boardCards keeps only cameras', () => {
  const scene = { objects: [
    { id: 'c1', type: 'conveyor', label: 'Belt' }, cam('a', 'ST-01', 'ST-01'), { id: 'm', type: 'machine', label: 'Oven' },
  ] }
  assert.deepEqual(boardCards(scene, mapOf()).map((c) => c.id), ['a'])
})

test('boardCards sorts labels in natural order', () => {
  const scene = { objects: [cam('x', 'ST-10', null), cam('y', 'ST-2', null), cam('z', 'ST-1', null)] }
  assert.deepEqual(boardCards(scene, mapOf()).map((c) => c.label), ['ST-1', 'ST-2', 'ST-10'])
})

test('boardCards orders by device code first, so a line reads ST-01 to ST-04 whatever the names are', () => {
  const scene = { objects: [cam('d', 'Final Assembly', 'ST-04'), cam('a', 'Incoming PCB', 'ST-01'), cam('c', 'Post-Reflow', 'ST-03'), cam('b', 'Pre-Reflow', 'ST-02')] }
  assert.deepEqual(boardCards(scene, mapOf()).map((c) => c.code), ['ST-01', 'ST-02', 'ST-03', 'ST-04'])
})

test('boardCards: live, offline and unlinked states', () => {
  const scene = { objects: [cam('a', 'A', 'ST-01'), cam('b', 'B', 'ST-02'), cam('c', 'C', null), cam('d', 'D', 'GONE')] }
  const byCode = mapOf(dev('ST-01'), dev('ST-02', { online: false }))
  const states = Object.fromEntries(boardCards(scene, byCode).map((c) => [c.id, c.state]))
  assert.deepEqual(states, { a: 'live', b: 'offline', c: 'unlinked', d: 'unlinked' })
})

test('boardCards carries code, device, folder and an empty scene gives no cards', () => {
  const scene = { objects: [cam('a', 'A', 'ST-01', { imageFolder: 'ST-01' })] }
  const [c] = boardCards(scene, mapOf(dev('ST-01')))
  assert.equal(c.code, 'ST-01')
  assert.equal(c.folder, 'ST-01')
  assert.equal(c.device.code, 'ST-01')
  assert.deepEqual(boardCards({ objects: [] }, mapOf()), [])
  assert.deepEqual(boardCards(null, mapOf()), [])
})

test('verdictFor: a failing live card carries defect and serial', () => {
  const d = dev('ST-01', { last_ok: false, last_defect_class: 'Missing_Screw', last_serial_number: 'PCB-9' })
  const v = verdictFor({ state: 'live', device: d }, { verdict: 'fail' })
  assert.deepEqual(v, { kind: 'fail', defect: 'Missing_Screw', serial: 'PCB-9' })
})

test('verdictFor: a passing live card has the serial and no defect', () => {
  const d = dev('ST-01', { last_defect_class: 'Stale_Defect' })
  assert.deepEqual(verdictFor({ state: 'live', device: d }, { verdict: 'pass' }), { kind: 'pass', defect: null, serial: 'PCB-1' })
})

test('verdictFor: an offline or unlinked card never shows a verdict, even with last_ok true', () => {
  const d = dev('ST-01', { online: false })
  assert.deepEqual(verdictFor({ state: 'offline', device: d }, { verdict: 'pass' }), { kind: 'none', defect: null, serial: null })
  assert.deepEqual(verdictFor({ state: 'unlinked', device: null }, { verdict: 'pass' }), { kind: 'none', defect: null, serial: null })
})

test('verdictFor: a live card with no result yet is none', () => {
  assert.equal(verdictFor({ state: 'live', device: dev('X') }, { verdict: null }).kind, 'none')
})

test('offlineText says when the device was last seen', () => {
  const now = Date.parse('2026-12-18T10:10:00Z')
  assert.equal(offlineText({ last_seen_at: '2026-12-18T10:05:00Z' }, now), 'Offline · last seen 5 min ago')
  assert.equal(offlineText({ last_seen_at: null }, now), 'Offline · never seen')
  assert.equal(offlineText(null, now), 'Not linked to a device')
})
