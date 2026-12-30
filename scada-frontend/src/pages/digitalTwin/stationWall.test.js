import test from 'node:test'
import assert from 'node:assert/strict'
import { UNGROUPED } from './plantTree.js'
import { inScope, lineOptions, parseShow, showParam, tally, untilTick, wallLines } from './stationWall.js'

const obj = (id, type, options = {}, extra = {}) => ({ id, type, label: id, position: [0, 0, 0], size: [1, 1, 1], options, ...extra })
const cam = (id, extra) => obj(id, 'camera', {}, extra)
const carded = (id, enabled = true) => obj(id, 'machine', { machineCard: { enabled, cols: {} } })

const groups = [
  { id: 1, parent_id: null, level: 'region', name: 'Central' },
  { id: 2, parent_id: 1, level: 'factory', name: 'PEPSI' },
  { id: 3, parent_id: 2, level: 'branch', name: 'SRI' },
  { id: 4, parent_id: 2, level: 'branch', name: 'RYG' },
  { id: 5, parent_id: null, level: 'region', name: 'North' },
]
const catalog = {
  groups,
  lines: [
    { id: 10, code: 'L-A', name: 'Line A', branch_id: 3 },
    { id: 11, code: 'L-B', name: 'Line B', branch_id: 4 },
    { id: 12, code: 'L-C', name: 'Line C', branch_id: null },
  ],
  scenes: [
    { id: 100, line_id: 10, name: 'Main', objects: [cam('camera-10'), cam('camera-2', { device_code: 'ST-02' }), carded('filler')] },
    { id: 101, line_id: 10, name: 'Second', objects: [cam('camera-2')] },
    { id: 102, line_id: 11, name: 'Bare', objects: [] },
  ],
}
const codes = (lines) => lines.map((l) => l.code)
const wall = wallLines(catalog)
const of = (code) => wall.find((l) => l.code === code)

test('every stored line is there in the picker order, ungrouped last, with or without cards', () => {
  assert.deepEqual(codes(wall), ['L-B', 'L-A', 'L-C'])
  assert.deepEqual(of('L-A').path, ['Central', 'PEPSI', 'SRI'])
  assert.deepEqual([of('L-B').cameras, of('L-B').machines], [[], []])
  assert.deepEqual([of('L-C').path, of('L-C').branchId], [[], null])
})

test('the same object id in two scenes makes two separate cards', () => {
  assert.deepEqual(of('L-A').cameras.map((c) => [c.key, c.scene]), [
    ['100:camera-10', 'Main'], ['100:camera-2', 'Main'], ['101:camera-2', 'Second'],
  ])
})

test('a camera carries its device code and picture folder, or null', () => {
  const [line] = wallLines({ groups: [], lines: [{ id: 1, code: 'X', name: 'X' }], scenes: [
    { id: 1, line_id: 1, name: 's', objects: [obj('a', 'camera', { imageFolder: 'F' }, { device_code: 'A1' }), cam('b')] }] })
  assert.deepEqual(line.cameras.map((c) => [c.code, c.folder]), [['A1', 'F'], [null, null]])
})

test('only a machine with its card switched on, never a signal, gets a machine card', () => {
  const objects = [carded('on'), carded('off', false), obj('light', 'machine', { variant: 'tower', machineCard: { enabled: true } }),
    obj('old', 'vision_station')]
  const [line] = wallLines({ groups: [], lines: [{ id: 1, code: 'X', name: 'X' }], scenes: [{ id: 1, line_id: 1, name: 's', objects }] })
  assert.deepEqual(line.machines.map((m) => m.key), ['1:on'])
  assert.deepEqual(line.cameras.map((c) => c.key), ['1:old'])
})

test('a filter keeps the lines under it', () => {
  const show = (scope) => codes(inScope(wall, groups, { lineCode: null, ...scope }))
  assert.deepEqual(show({ filter: null }), ['L-B', 'L-A', 'L-C'])
  assert.deepEqual(show({ filter: 1 }), ['L-B', 'L-A'])
  assert.deepEqual(show({ filter: 3 }), ['L-A'])
  assert.deepEqual(show({ filter: 5 }), [])
  assert.deepEqual(show({ filter: UNGROUPED }), ['L-C'])
  assert.deepEqual(show({ filter: 3, lineCode: 'L-A' }), ['L-A'])
})

test('the line list narrows with the plant and names what is not chosen yet', () => {
  assert.deepEqual(lineOptions(catalog, null).map((o) => o.name), ['Central / PEPSI / RYG / Line B', 'Central / PEPSI / SRI / Line A', 'Line C'])
  assert.deepEqual(lineOptions(catalog, 2).map((o) => o.name), ['RYG / Line B', 'SRI / Line A'])
  assert.deepEqual(lineOptions(catalog, 3), [{ code: 'L-A', name: 'Line A' }])
  assert.deepEqual(lineOptions(catalog, UNGROUPED), [{ code: 'L-C', name: 'Line C' }])
})

test('a scope survives the address, and a line brings its branch', () => {
  assert.deepEqual(parseShow('line:L-A', catalog), { filter: 3, lineCode: 'L-A' })
  assert.deepEqual(parseShow('line:L-C', catalog), { filter: UNGROUPED, lineCode: 'L-C' })
  for (const text of [null, '2', 'none', 'line:L-B']) assert.equal(showParam(parseShow(text, catalog)), text)
})

test('a bookmark to a plant or line that is gone shows all plants', () => {
  for (const text of ['99', 'line:GONE', 'rubbish', '']) {
    assert.deepEqual(parseShow(text, catalog), { filter: null, lineCode: null })
  }
})

test('the tally counts offline devices only while the device list is known', () => {
  const byCode = new Map([['ST-02', { online: false }]])
  assert.deepEqual(tally(wall, byCode), { lines: 3, cameras: 3, offline: 1, machines: 1 })
  assert.equal(tally(wall, null).offline, null)
  assert.equal(tally(wall, new Map()).offline, 0)
})

test('polls line up on a shared tick', () => {
  assert.equal(untilTick(2000, 10_500), 1500)
  assert.equal(untilTick(2000, 10_000), 2000)
})
