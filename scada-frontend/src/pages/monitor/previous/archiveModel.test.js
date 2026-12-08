import test from 'node:test'
import assert from 'node:assert/strict'
import {
  base64ToBlob, chunk, flattenPages, groupByLocation, locationOf, pickDate, pickLocation, pickSlot, pickVerdict,
  progressLabel, scopeKey, thumbKey,
} from './archiveModel.js'
import { archiveFramePath, archiveSlotKey, parseArchiveSlot } from '../../../api/archiveScope.js'

test('chunk splits into groups of at most the size and keeps order', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  assert.deepEqual(chunk([], 24), [])
  assert.equal(chunk(Array.from({ length: 49 }, (_, i) => i), 24).length, 3)
})

test('flattenPages concatenates pages and drops repeated ids', () => {
  const pages = [
    { items: [{ id: 'a' }, { id: 'b' }] },
    { items: [{ id: 'b' }, { id: 'c' }] }, // b slid across the seam as a new capture landed
  ]
  assert.deepEqual(flattenPages(pages).map((f) => f.id), ['a', 'b', 'c'])
  assert.deepEqual(flattenPages(undefined), [])
})

test('pickDate keeps a day that exists and falls back to the newest', () => {
  const dates = [{ date: '2026-10-30' }, { date: '2026-08-30' }]
  assert.equal(pickDate(dates, '2026-08-30'), '2026-08-30')
  assert.equal(pickDate(dates, '2026-09-15'), '2026-10-30') // 09-15 has no folder
  assert.equal(pickDate(dates, null), '2026-10-30')
  assert.equal(pickDate([], '2026-08-30'), null)
})

test('pickVerdict honours the wish only when the day has that verdict', () => {
  assert.equal(pickVerdict({ has_ng: true, has_ok: true }, 'ok'), 'ok')
  assert.equal(pickVerdict({ has_ng: true, has_ok: false }, 'ok'), 'ng')
  assert.equal(pickVerdict({ has_ng: false, has_ok: true }, 'ng'), 'ok')
  assert.equal(pickVerdict({ has_ng: true, has_ok: true }, undefined), 'ng')
})

test('pickSlot prefers the busiest slot, lowest number on a tie', () => {
  const slots = [{ slot: 3, count: 5 }, { slot: 1, count: 5 }, { slot: 2, count: 2 }]
  assert.equal(pickSlot(slots, null), 1)
  assert.equal(pickSlot(slots, 2), 2)
  assert.equal(pickSlot(slots, 9), 1) // wanted slot is not on this day
  assert.equal(pickSlot([], 1), null)
})

test('progressLabel groups digits', () => {
  assert.equal(progressLabel(60, 4212), '60 / 4,212')
})

test('base64ToBlob round-trips bytes and keeps the mime', async () => {
  const blob = base64ToBlob(Buffer.from([1, 2, 3, 255]).toString('base64'), 'image/jpeg')
  assert.equal(blob.type, 'image/jpeg')
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 255])
})

test('thumb and scope keys separate days, verdicts and slots', () => {
  const ng1 = { date: '2026-10-30', verdict: 'ng', slot: 1 }
  const ng2 = { ...ng1, slot: 2 }
  const ok = { date: '2026-10-30', verdict: 'ok', slot: null }
  assert.notEqual(scopeKey('C', ng1), scopeKey('C', ng2))
  assert.notEqual(scopeKey('C', ng1), scopeKey('C', ok))
  assert.equal(thumbKey('C', ng1, 'x'), `${scopeKey('C', ng1)}|x`)
})

test('an archive scope survives the slot-string round trip', () => {
  const ng = { date: '2026-10-30', verdict: 'ng', slot: 2 }
  assert.deepEqual(parseArchiveSlot(archiveSlotKey(ng)), ng)
  const ok = { date: '2026-08-30', verdict: 'ok', slot: null }
  assert.deepEqual(parseArchiveSlot(archiveSlotKey(ok)), ok)
})

test('live-rail slots are never mistaken for an archive scope', () => {
  assert.equal(parseArchiveSlot(3), null)
  assert.equal(parseArchiveSlot('ok'), null) // the live rail's OK_SLOT sentinel
  assert.equal(parseArchiveSlot('arc|2026-10-30|maybe|1'), null)
})

test('archiveFramePath addresses frames by id with the scope in the query', () => {
  const scope = { date: '2026-10-30', verdict: 'ng', slot: 2 }
  assert.equal(
    archiveFramePath('CAM1', scope, 'abc-00000001'),
    '/cameras/archive/CAM1/2026-10-30/frames/id/abc-00000001/image?verdict=ng&slot=2',
  )
  assert.equal(
    archiveFramePath('CAM 1', { date: '2026-10-30', verdict: 'ok', slot: null }, 'abc-00000001', { thumb: true }),
    '/cameras/archive/CAM%201/2026-10-30/frames/id/abc-00000001/thumb?w=240&verdict=ok',
  )
})

test('locationOf reads the trailing -NN tag and nothing else', () => {
  assert.equal(locationOf('CAM001-13'), '13')
  assert.equal(locationOf('CAM006-7'), '7')
  assert.equal(locationOf('CAM-BIG'), '')
  assert.equal(locationOf('Utility'), '')
  assert.equal(locationOf('CAM001-13-old'), '') // the tag must be the very end
  assert.equal(locationOf(undefined), '')
})

test('groupByLocation orders tags numerically and puts untagged last', () => {
  const cams = ['CAM002-13', 'CAM001-14', 'CAM001-13', 'CAM-BIG', 'CAM001-2'].map((code) => ({ code }))
  const groups = groupByLocation(cams)
  assert.deepEqual(groups.map((g) => g.loc), ['2', '13', '14', 'other'])
  assert.deepEqual(groups[1].cameras.map((c) => c.code), ['CAM002-13', 'CAM001-13']) // given order kept
  assert.deepEqual(groupByLocation([{ code: 'Utility' }]).map((g) => g.loc), ['other'])
  assert.deepEqual(groupByLocation(undefined), [])
})

test('pickLocation keeps a tag that exists and falls back to all', () => {
  const groups = groupByLocation([{ code: 'CAM001-13' }, { code: 'X' }])
  assert.equal(pickLocation(groups, '13'), '13')
  assert.equal(pickLocation(groups, 'other'), 'other')
  assert.equal(pickLocation(groups, '99'), 'all')
  assert.equal(pickLocation(groups, null), 'all')
  assert.equal(pickLocation([], '13'), 'all')
})
