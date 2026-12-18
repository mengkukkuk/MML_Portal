import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bindingFromForm, bindingProblem, emptyForm, formFromBinding, speedModePatch,
} from './bindingForm.js'
import { nudgeObject } from './editing.js'
import { addObject, emptyScene, newObject } from './twinDoc.js'

const filled = {
  ...emptyForm(), datasourceId: '3', table: 'device_readings', valueCol: 'value_num',
  filterCol: 'reading_key', filterVal: 'CV-01.speed', tsCol: 'ts',
}

test('a saved binding round-trips through the form unchanged', () => {
  const b = bindingFromForm(filled)
  assert.deepEqual(b, {
    datasource_id: 3, table: 'device_readings', value_col: 'value_num',
    filter_col: 'reading_key', filter_val: 'CV-01.speed', ts_col: 'ts',
  })
  assert.deepEqual(bindingFromForm(formFromBinding(b)), b)
})

test('an empty connection means "follow the header" (datasource_id null)', () => {
  assert.equal(bindingFromForm({ ...filled, datasourceId: '' }).datasource_id, null)
})

test('a blank filter column drops its value', () => {
  const b = bindingFromForm({ ...filled, filterCol: '', filterVal: 'stale' })
  assert.equal(b.filter_col, null)
  assert.equal(b.filter_val, null)
})

test('a speed binding needs a timestamp column, otherwise its reading can never be fresh', () => {
  assert.match(bindingProblem({ ...filled, tsCol: '' }, { requireTs: true }), /timestamp/i)
  assert.equal(bindingProblem(filled, { requireTs: true }), '')
})

test('a table without a value column is a mistake', () => {
  assert.match(bindingProblem({ ...filled, valueCol: '' }), /value column/i)
})

test('without a timestamp column a filter is required (the newest row is otherwise arbitrary)', () => {
  assert.match(bindingProblem({ ...filled, tsCol: '', filterCol: '', filterVal: '' }), /filter/i)
})

test('a null form is "no connection": no problem, no binding', () => {
  assert.equal(bindingProblem(emptyForm()), '')
  assert.equal(bindingFromForm(emptyForm()), null)
})

test('switching a belt to a data column keeps the typed value and adds no binding yet', () => {
  const p = speedModePatch({ options: { speed: { mode: 'fixed', value: 0.8 } } }, 'binding')
  assert.deepEqual(p.options.speed, { mode: 'binding', value: 0.8 })
})

test('switching back to fixed keeps the binding so ticking again does not lose it', () => {
  const b = { table: 't', value_col: 'v' }
  const p = speedModePatch({ options: { speed: { mode: 'binding', value: 1, binding: b } } }, 'fixed')
  assert.deepEqual(p.options.speed, { mode: 'fixed', value: 1, binding: b })
})

test('nudge moves by one grid step and snaps', () => {
  let s = addObject(emptyScene(), newObject('machine', [0, 0], emptyScene()))
  const id = s.objects[0].id
  s = nudgeObject(s, id, 1, 0)
  assert.deepEqual([s.objects[0].position[0], s.objects[0].position[2]], [0.5, 0])
  s = nudgeObject(s, id, 0, -2)
  assert.equal(s.objects[0].position[2], -1)
})

test('nudging an unknown id changes nothing', () => {
  const s = emptyScene()
  assert.equal(nudgeObject(s, 'nope', 1, 0), s)
})
