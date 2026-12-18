import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { alertRows, inspectTarget } from './alertsModel.js'
import fixture from './alertsFixture.js'

const NOW = Date.parse('2026-12-18T10:00:00Z')
const row = (id, at, extra = {}) => ({
  id, title: `T${id}`, detail: 'd', station: 'ST-01', stationName: 'Incoming', at, level: 'warning',
  status: 'active', device: 'online', ...extra,
})

test('alertRows lists the newest first', () => {
  const rows = alertRows([row(1, '2026-12-18T09:00:00Z'), row(2, '2026-12-18T09:30:00Z'), row(3, '2026-12-18T09:10:00Z')], NOW)
  assert.deepEqual(rows.map((r) => r.id), [2, 3, 1])
})

test('alertRows words the level, status and device', () => {
  const [r] = alertRows([row(1, '2026-12-18T09:00:00Z', { level: 'critical', status: 'acknowledged', device: 'offline' })], NOW)
  assert.equal(r.levelLabel, 'Critical')
  assert.equal(r.statusLabel, 'Acknowledged')
  assert.equal(r.deviceLabel, 'Offline')
  assert.match(r.timeLabel, /^\d{1,2}:\d{2}:\d{2}\s?[AP]M$/)
  assert.equal(r.agoLabel, '1 h ago')
})

test('an unknown level reads as a warning, never as nothing', () => {
  const [r] = alertRows([row(1, '2026-12-18T09:00:00Z', { level: 'meltdown' })], NOW)
  assert.equal(r.level, 'warning')
  assert.equal(r.levelLabel, 'Warning')
})

test('alertRows copes with an empty list and does not reorder its input', () => {
  assert.deepEqual(alertRows([], NOW), [])
  const input = [row(1, '2026-12-18T09:00:00Z'), row(2, '2026-12-18T09:30:00Z')]
  alertRows(input, NOW)
  assert.deepEqual(input.map((r) => r.id), [1, 2])
})

test('inspectTarget goes to the 3D line with the station, keeping the scene', () => {
  assert.equal(inspectTarget({ station: 'ST-02' }, 3), '/digital-twin?layout=3&station=ST-02')
  assert.equal(inspectTarget({ station: 'ST-02' }, null), '/digital-twin?station=ST-02')
  assert.equal(inspectTarget({ station: 'A B' }, 3, 'LINE-B'), '/digital-twin?layout=3&line=LINE-B&station=A%20B')
})

test('the sample fixture is rich enough to judge the layout', () => {
  assert.ok(fixture.length >= 12)
  const levels = new Set(fixture.map((r) => r.level))
  assert.ok(levels.has('warning') && levels.has('critical'))
  assert.ok(new Set(fixture.map((r) => r.station)).size >= 4)
  assert.equal(new Set(fixture.map((r) => r.id)).size, fixture.length)
})

test('the mock never reaches the API: no api import in the page, model or fixture', () => {
  for (const f of ['AlertsMockPage.jsx', 'alertsModel.js', 'alertsFixture.js']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /from\s+['"]@\/api/, `${f} imports the API`)
    assert.doesNotMatch(src, /\bfetch\(|apiClient|axios/, `${f} calls the network`)
  }
})
