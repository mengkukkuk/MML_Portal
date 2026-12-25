import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configPayload, defaultRules, displayText, draftState, editDraft, emptyDraft, inputProblem,
  pickerProblem, withCameraParams, writePayload,
} from './cameraParams.js'

const col = (name, kind, value, over = {}) => ({
  name, kind, value, nullable: true, max_length: null, locked: null, missing: false, ...over,
})
const data = (over = {}) => ({
  row_key: { id: 0 },
  columns: [col('threshold1', 'int', 2), col('edge1', 'text', 'BlackToWhite', { max_length: 12 }), col('note', 'text', null)],
  ...over,
})
const form = {
  datasourceId: '680', table: 'sku_machine', columns: ['threshold1'], matched: 1,
  rows: [{ column: 'location', value: ' Line 13 ' }],
}

test('a table with location and status_code starts with the running-SKU rule', () => {
  assert.deepEqual(defaultRules(['id', 'location', 'status_code'], 'Line 13'), [
    { column: 'location', value: 'Line 13' }, { column: 'status_code', value: 'on process' },
  ])
  assert.deepEqual(defaultRules(['id', 'name'], 'Line 13'), [{ column: '', value: '' }])
})

test('the picker says what is missing, and only a too-wide rule blocks on rows', () => {
  assert.equal(pickerProblem(form), null)
  assert.equal(pickerProblem({ ...form, matched: 0 }), null)
  assert.match(pickerProblem({ ...form, matched: 2 }), /several rows/)
  assert.match(pickerProblem({ ...form, matched: null }), /not been checked/)
  assert.match(pickerProblem({ ...form, datasourceId: '' }), /data source/)
  assert.match(pickerProblem({ ...form, table: '' }), /table/)
  assert.match(pickerProblem({ ...form, rows: [{ column: 'location', value: '' }] }), /row rule/)
  assert.match(pickerProblem({ ...form, rows: [...form.rows, ...form.rows] }), /once/)
  assert.match(pickerProblem({ ...form, columns: [] }), /at least one/)
})

test('the stored shape is numbers and trimmed text', () => {
  assert.deepEqual(configPayload(form), {
    datasource_id: 680, table: 'sku_machine', rows: [{ column: 'location', value: 'Line 13' }], columns: ['threshold1'],
  })
})

test('saving a binding changes that camera and nothing else', () => {
  const other = { id: 'conv-1', type: 'conveyor', options: {} }
  const camera = { id: 'cam-1', type: 'camera', options: { imageFolder: 'ST-01' } }
  const doc = { version: 1, objects: [other, camera] }
  const next = withCameraParams(doc, 'cam-1', { table: 't' })
  assert.equal(next.objects[0], other)
  assert.deepEqual(next.objects[1].options, { imageFolder: 'ST-01', cameraParams: { table: 't' } })
  assert.equal(camera.options.cameraParams, undefined)
  assert.equal(withCameraParams(doc, 'cam-9', { table: 't' }), null)
})

test('input problems by column type', () => {
  assert.equal(inputProblem(col('a', 'int', 1), '-4'), null)
  assert.match(inputProblem(col('a', 'int', 1), '1.5'), /Whole number/)
  assert.equal(inputProblem(col('a', 'float', 1), '1.5'), null)
  assert.match(inputProblem(col('a', 'float', 1), 'abc'), /number/i)
  assert.equal(inputProblem(col('a', 'text', '', { max_length: 3 }), 'abcd'), 'At most {count} characters.')
  assert.equal(inputProblem(col('a', 'int', 1), ''), null)
  assert.match(inputProblem(col('a', 'int', 1, { nullable: false }), ''), /empty/)
  assert.equal(displayText(null), '')
  assert.equal(displayText(false), 'false')
})

test('a draft remembers what was on screen when typing started', () => {
  let draft = editDraft(emptyDraft(), data(), 'threshold1', '7')
  assert.deepEqual(draft, { rowKey: { id: 0 }, values: { threshold1: { old: 2, text: '7' } } })
  // A later poll shows another value: the remembered old one stays.
  const later = data({ columns: [col('threshold1', 'int', 3), col('edge1', 'text', 'BlackToWhite'), col('note', 'text', null)] })
  draft = editDraft(draft, later, 'threshold1', '8')
  assert.equal(draft.values.threshold1.old, 2)
  assert.equal(draftState(draft, later), 'value-changed')
})

test('typing the old value back leaves no draft', () => {
  const draft = editDraft(emptyDraft(), data(), 'threshold1', '7')
  assert.deepEqual(editDraft(draft, data(), 'threshold1', '2'), emptyDraft())
  assert.deepEqual(editDraft(emptyDraft(), data(), 'note', ''), emptyDraft())
})

test('a product change blocks the draft and keeps the row it was typed for', () => {
  const draft = editDraft(emptyDraft(), data(), 'threshold1', '7')
  assert.equal(draftState(draft, data()), 'dirty')
  assert.equal(draftState(draft, data({ row_key: { id: 1 } })), 'product-changed')
  assert.equal(draftState(draft, data({ row_key: null })), 'product-changed')
  const moved = editDraft(draft, data({ row_key: { id: 1 } }), 'edge1', 'x')
  assert.deepEqual(moved.rowKey, { id: 0 })
  assert.equal(writePayload(moved, data({ row_key: { id: 1 } })).row_key.id, 0)
  assert.equal(draftState(emptyDraft(), data({ row_key: null })), 'clean')
  // Same row, another product: the key carries the product, so it counts as a change too.
  const named = data({ row_key: { id: 0, sku: 'A' } })
  assert.equal(draftState(editDraft(emptyDraft(), named, 'threshold1', '7'), data({ row_key: { id: 0, sku: 'B' } })), 'product-changed')
})

test('the write carries old and new, and an empty box is NULL where allowed', () => {
  let draft = editDraft(emptyDraft(), data(), 'threshold1', '')
  draft = editDraft(draft, data(), 'note', 'hi')
  assert.deepEqual(writePayload(draft, data()), {
    row_key: { id: 0 },
    changes: [{ column: 'threshold1', old: 2, new: null }, { column: 'note', old: null, new: 'hi' }],
  })
})
