import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BP_KEYS,
  BP_PREFIX,
  batchKey,
  exportColumns,
  exportRows,
  filterByLocation,
  locationOptions,
  lossPercent,
} from './batchProduction.js'
import { filtersFromParams, paramsFromFilters } from './reportRange.js'
import { mergeParams } from './trendParams.js'

const rows = [
  { batch_id: 1, location: 'Line 2', datasource_id: 7 },
  { batch_id: 2, location: 'Line 1', datasource_id: 7 },
  { batch_id: 3, location: 'Line 2', datasource_id: 7 },
]

test('loss percent is not measured when nothing was counted', () => {
  // The view answers 0 here, which would read as a perfect batch.
  assert.equal(lossPercent(0, 0), null)
  assert.equal(lossPercent(null, 0), null)
})

test('loss percent keeps the view figure when there is a total', () => {
  assert.equal(lossPercent(3127871, 0.25), 0.25)
  assert.equal(lossPercent(68, 0), 0)
  assert.equal(lossPercent(15490, '20.71'), 20.71)
  assert.equal(lossPercent(10, null), null)
})

test('location options are the distinct locations, sorted', () => {
  assert.deepEqual(locationOptions(rows), ['Line 1', 'Line 2'])
})

test('a picked location stays offered when the window has none of its rows', () => {
  assert.deepEqual(locationOptions(rows, ['Line 9']), ['Line 1', 'Line 2', 'Line 9'])
})

test('a view without a location column offers no locations', () => {
  assert.deepEqual(locationOptions([{ batch_id: 1 }, { batch_id: 2, location: null }]), [])
})

test('no picked location keeps every row; picks narrow them', () => {
  assert.equal(filterByLocation(rows, []).length, 3)
  assert.deepEqual(filterByLocation(rows, ['Line 1']).map((r) => r.batch_id), [2])
})

test('the same batch id on two lines or plants gets two keys', () => {
  const keys = new Set([
    batchKey({ batch_id: 5, location: 'Line 1', datasource_id: 1 }),
    batchKey({ batch_id: 5, location: 'Line 2', datasource_id: 1 }),
    batchKey({ batch_id: 5, location: 'Line 1', datasource_id: 2 }),
  ])
  assert.equal(keys.size, 3)
})

const batch = {
  batch_id: 4,
  location: 'Line 1',
  datasource_name: 'Plant A',
  created_at: 'C',
  updated_at: 'U',
  stick: 0,
  stick_loss: 8181,
  stick_loss_percent: 0,
  pack: 309510,
  pack_loss: 2102,
  pack_loss_percent: 0.68,
  carton: 15490,
  carton_loss: 3208,
  carton_loss_percent: 20.71,
}

test('an export row is flat, and leaves loss percent blank when the total is 0', () => {
  const [row] = exportRows([batch], (v) => `at ${v}`)
  assert.equal(row.batch_id, 4)
  assert.equal(row.created_at, 'at C')
  assert.equal(row.updated_at, 'at U')
  assert.equal(row.stick, 0)
  assert.equal(row.stick_loss, 8181)
  assert.equal(row.stick_loss_percent, null)
  assert.equal(row.pack_loss_percent, 0.68)
  assert.equal(row.carton, 15490)
})

test('export columns follow the screen: group by group, with plain headers', () => {
  const headers = exportColumns([batch]).map((c) => c.header)
  assert.deepEqual(headers, [
    'Batch', 'Location', 'Start', 'End',
    'Stick total', 'Stick loss', 'Stick % loss',
    'Pack total', 'Pack loss', 'Pack % loss',
    'Carton total', 'Carton loss', 'Carton % loss',
  ])
  // Every column has a value to read in a row.
  const [row] = exportRows([batch], String)
  for (const c of exportColumns([batch])) assert.ok(c.key in row, c.key)
})

test('export adds Source for several plants and drops Location when there is none', () => {
  const keys = exportColumns([
    { datasource_id: 1 },
    { datasource_id: 2 },
  ]).map((c) => c.key)
  // Batch leads, as in the requested layout; the source follows it.
  assert.deepEqual(keys.slice(0, 2), ['batch_id', 'datasource_name'])
  assert.ok(!keys.includes('location'))
})

test('the block reads its own filters, not the report filter bar', () => {
  const params = new URLSearchParams(
    'preset=today&location=Page+Line&bp_preset=last30d&bp_location=Line+1&bp_location=Line+2',
  )
  const own = filtersFromParams(params, 'last7d', BP_PREFIX)
  assert.equal(own.preset, 'last30d')
  assert.deepEqual(own.locations, ['Line 1', 'Line 2'])
  // And the page bar is unchanged by the block's keys.
  const page = filtersFromParams(params, 'last7d')
  assert.equal(page.preset, 'today')
  assert.deepEqual(page.locations, ['Page Line'])
})

test('writing the block filters leaves the report filters in the URL', () => {
  const current = new URLSearchParams('tab=analysis&preset=today&location=A&bp_location=Old')
  const next = paramsFromFilters(
    { preset: 'last30d', start: null, end: null, locations: ['Line 1'], cameraCodes: [] },
    BP_PREFIX,
  )
  const out = mergeParams(current, next, BP_KEYS)
  assert.equal(out.get('tab'), 'analysis')
  assert.equal(out.get('preset'), 'today')
  assert.deepEqual(out.getAll('location'), ['A'])
  assert.equal(out.get('bp_preset'), 'last30d')
  assert.deepEqual(out.getAll('bp_location'), ['Line 1'])
})
