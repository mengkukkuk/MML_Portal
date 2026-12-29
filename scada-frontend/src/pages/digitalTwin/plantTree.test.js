import test from 'node:test'
import assert from 'node:assert/strict'
import {
  UNGROUPED, branchLabel, filterOptions, filterTree, pathKeys, plantTree, searchTree, tileRows, validFilter,
} from './plantTree.js'

const g = (id, parent_id, level, name) => ({ id, parent_id, level, name })
const groups = [
  g(1, null, 'region', 'Central'), g(2, null, 'region', 'East'),
  g(3, 1, 'factory', 'Factory A'), g(4, 2, 'factory', 'Factory A'),
  g(5, 3, 'branch', 'Branch 10'), g(6, 3, 'branch', 'Branch 2'), g(7, 4, 'branch', 'Branch 1'),
]
const lines = [
  { id: 1, code: 'L1', name: 'Packing', branch_id: 6 },
  { id: 2, code: 'L2', name: 'Filling', branch_id: 7 },
  { id: 3, code: 'L3', name: 'Loose', branch_id: null },
]
const scenes = [
  { id: 1, line_id: 1, name: 'Main' }, { id: 2, line_id: 1, name: 'Detail' },
  { id: 3, line_id: 2, name: 'Main' }, { id: 4, line_id: 3, name: 'Trial' },
]
const catalog = { groups, lines, scenes }
const tree = plantTree(catalog)
const sceneIds = (nodes) => nodes.flatMap((n) => (n.kind === 'scene' ? [n.id] : sceneIds(n.children)))

test('the tree nests every level, counts scenes and puts unplaced lines last', () => {
  assert.deepEqual(tree.map((n) => [n.kind, n.name, n.count]), [['region', 'Central', 2], ['region', 'East', 1], ['ungrouped', '', 1]])
  assert.deepEqual(tree[0].children[0].children.map((n) => n.name), ['Branch 2', 'Branch 10'])
  assert.deepEqual(sceneIds(tree), [1, 2, 3, 4])
})

test('a scene knows its line, so opening it can switch line', () => {
  assert.equal(tree[1].children[0].children[0].children[0].children[0].lineCode, 'L2')
})

test('a filter keeps one group, inside its parents', () => {
  assert.deepEqual(sceneIds(filterTree(tree, groups, 1)), [1, 2])
  assert.deepEqual(sceneIds(filterTree(tree, groups, 7)), [3])
  assert.equal(filterTree(tree, groups, 6)[0].children[0].children.length, 1)
  assert.deepEqual(sceneIds(filterTree(tree, groups, UNGROUPED)), [4])
  assert.equal(filterTree(tree, groups, null), tree)
})

test('the lists narrow each other and name the parents not chosen yet', () => {
  assert.deepEqual(filterOptions(groups, null, 'factory').map((o) => o.name), ['Central / Factory A', 'East / Factory A'])
  assert.deepEqual(filterOptions(groups, 1, 'factory'), [{ id: 3, name: 'Factory A' }])
  assert.deepEqual(filterOptions(groups, 1, 'branch').map((o) => o.name), ['Factory A / Branch 2', 'Factory A / Branch 10'])
  assert.deepEqual(filterOptions(groups, 6, 'branch').map((o) => o.name), ['Branch 2', 'Branch 10'])
  assert.equal(filterOptions(groups, 6, 'region').length, 2)
})

test('search takes words from anywhere in the path, and line codes', () => {
  assert.deepEqual(sceneIds(searchTree(tree, 'east main')), [3])
  assert.deepEqual(sceneIds(searchTree(tree, 'packing')), [1, 2])
  assert.deepEqual(sceneIds(searchTree(tree, 'l3')), [4])
  assert.deepEqual(searchTree(tree, 'nowhere'), [])
  assert.equal(searchTree(tree, '  '), tree)
})

test('a line without scenes is still listed and found', () => {
  const bare = plantTree({ groups: [], lines: [lines[2]], scenes: [] })
  assert.equal(searchTree(bare, 'loose')[0].children[0].code, 'L3')
})

test('a remembered filter is dropped once its group is gone', () => {
  assert.equal(validFilter(groups, 5), 5)
  assert.equal(validFilter(groups, 99), null)
  assert.equal(validFilter([], UNGROUPED), UNGROUPED)
})

test('labels and the keys that reveal the open line', () => {
  assert.equal(branchLabel(groups, 6), 'Central / Factory A / Branch 2')
  assert.equal(branchLabel(groups, null), '')
  assert.deepEqual(pathKeys(catalog, 1), ['region-1', 'factory-3', 'branch-6', 'line-1'])
  assert.deepEqual(pathKeys(catalog, 3), ['ungrouped-0', 'line-3'])
})

test('tiles go down one row per choice, and stop at a line with nothing to choose', () => {
  const kinds = (picks, follow, from = tree) => tileRows(from, picks, follow).map((r) => r.kind)
  assert.deepEqual(kinds([]), ['region'])
  assert.deepEqual(kinds(['region-1', 'factory-3']), ['region', 'factory', 'branch'])
  assert.deepEqual(kinds(pathKeys(catalog, 1)), ['region', 'factory', 'branch', 'line', 'scene'])
  assert.deepEqual(kinds(pathKeys(catalog, 2)), ['region', 'factory', 'branch', 'line'])
  assert.deepEqual(kinds(['ungrouped-0']), ['region', 'line'])
})

test('a pick under another region does not open a row', () => {
  assert.deepEqual(tileRows(tree, ['region-2', 'factory-3']).map((r) => r.nodes.length), [3, 1])
})

test('a search walks down to its only match', () => {
  assert.deepEqual(tileRows(searchTree(tree, 'filling'), [], true).map((r) => r.kind), ['region', 'factory', 'branch', 'line'])
})
