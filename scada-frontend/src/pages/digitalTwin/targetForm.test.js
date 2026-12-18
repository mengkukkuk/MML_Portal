import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyTarget, formFromTarget, previewBlocked, previewLines, targetPayload, validateTarget } from './targetForm.js'

const cols = [{ name: 'id' }, { name: 'min_score' }, { name: 'max_px' }, { name: 'sku' }, { name: 'label' }, { name: 'recipe_no' }]
const good = (over = {}) => ({
  ...emptyTarget(), datasource_id: '3', table_name: 'recipe_cfg', key_col: 'id', key_val: '7',
  param_columns: { Min_Score_Pct: 'min_score' }, ...over,
})

test('a complete target is valid', () => {
  assert.deepEqual(validateTarget(good(), cols).errors, [])
})

test('source, table, key column and key value are required', () => {
  assert.match(validateTarget(good({ datasource_id: '' }), cols).errors.join('|'), /data source/i)
  assert.match(validateTarget(good({ table_name: '' }), cols).errors.join('|'), /table/i)
  assert.match(validateTarget(good({ key_col: '' }), cols).errors.join('|'), /key column/i)
  assert.match(validateTarget(good({ key_val: '  ' }), cols).errors.join('|'), /key value/i)
})

test('at least one parameter must be mapped; empty rows do not count', () => {
  assert.match(validateTarget(good({ param_columns: {} }), cols).errors.join('|'), /at least one/i)
  assert.match(validateTarget(good({ param_columns: { A: '' } }), cols).errors.join('|'), /at least one/i)
})

test('a column cannot be used twice, across parameters, SKU and recipe', () => {
  assert.match(validateTarget(good({ param_columns: { A: 'min_score', B: 'min_score' } }), cols).errors.join('|'), /more than once/i)
  assert.match(validateTarget(good({ sku_col: 'min_score' }), cols).errors.join('|'), /more than once/i)
  assert.match(validateTarget(good({ recipe_id_col: 'sku', sku_col: 'sku' }), cols).errors.join('|'), /more than once/i)
})

test('the key column cannot be mapped', () => {
  assert.match(validateTarget(good({ param_columns: { A: 'id' } }), cols).errors.join('|'), /key column/i)
  assert.match(validateTarget(good({ sku_col: 'id' }), cols).errors.join('|'), /key column/i)
})

test('every chosen column must exist in the table', () => {
  assert.match(validateTarget(good({ param_columns: { A: 'gone' } }), cols).errors.join('|'), /gone/)
  assert.match(validateTarget(good({ key_col: 'gone' }), cols).errors.join('|'), /gone/)
  assert.match(validateTarget(good({ recipe_label_col: 'gone' }), cols).errors.join('|'), /gone/)
})

test('column checks are skipped while the column list is still loading', () => {
  assert.deepEqual(validateTarget(good(), null).errors, [])
})

test('targetPayload: numbers, trimmed text, empty optionals null, only filled parameter rows', () => {
  assert.deepEqual(targetPayload(good({ key_val: ' 7 ', param_columns: { A: 'min_score', B: '', C: ' ' } })), {
    datasource_id: 3, table_name: 'recipe_cfg', key_col: 'id', key_val: '7',
    param_columns: { A: 'min_score' }, sku_col: null, recipe_id_col: null, recipe_label_col: null,
  })
  const p = targetPayload(good({ sku_col: 'sku', recipe_id_col: 'recipe_no', recipe_label_col: 'label' }))
  assert.deepEqual([p.sku_col, p.recipe_id_col, p.recipe_label_col], ['sku', 'recipe_no', 'label'])
})

test('formFromTarget reads a stored target back into form text', () => {
  const stored = { datasource_id: 3, table_name: 't', key_col: 'id', key_val: '7', param_columns: { A: 'c' }, sku_col: null, recipe_id_col: 'r', recipe_label_col: null }
  assert.deepEqual(formFromTarget(stored), { datasource_id: '3', table_name: 't', key_col: 'id', key_val: '7', param_columns: { A: 'c' }, sku_col: '', recipe_id_col: 'r', recipe_label_col: '' })
  assert.deepEqual(formFromTarget(null), emptyTarget())
})

test('previewLines: one line per change, then warnings', () => {
  const lines = previewLines({
    table: 'recipe_cfg', key_col: 'id', key_val: '7', matched: 1,
    changes: [{ column: 'min_score', old: 90, new: 92 }, { column: 'sku', old: null, new: 'PCB-A' }],
    warnings: ['Parameter \'x\' has no value for this SKU and was skipped'],
  })
  assert.deepEqual(lines, [
    'recipe_cfg · where id = 7 · min_score: 90 → 92',
    'recipe_cfg · where id = 7 · sku: — → PCB-A',
    "Warning: Parameter 'x' has no value for this SKU and was skipped",
  ])
})

test('previewLines: a key that does not match exactly one row leads with a blocking line', () => {
  const zero = previewLines({ table: 't', key_col: 'id', key_val: '9', matched: 0, changes: [{ column: 'c', old: null, new: 1 }], warnings: [] })
  assert.equal(zero[0], 'Key matched 0 rows — nothing will be written')
  const two = previewLines({ table: 't', key_col: 'id', key_val: '9', matched: 2, changes: [], warnings: [] })
  assert.equal(two[0], 'Key matched 2 rows — nothing will be written')
})

test('previewBlocked is true unless exactly one row matches', () => {
  assert.equal(previewBlocked({ matched: 1 }), false)
  assert.equal(previewBlocked({ matched: 0 }), true)
  assert.equal(previewBlocked({ matched: 2 }), true)
  assert.equal(previewBlocked(null), true)
})
