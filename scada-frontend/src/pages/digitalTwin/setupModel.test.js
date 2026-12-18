import test from 'node:test'
import assert from 'node:assert/strict'
import { defRows, defsPayload, emptyDef, validateConnection, validateDef, validateDefs } from './setupModel.js'

const ok = (over = {}) => ({ key: 'Min_Score_Pct', label: 'Min score', unit: '%', min: '0', max: '100', step: '1', default: '90', ...over })

test('a complete definition is valid', () => {
  assert.equal(validateDef(ok()), null)
})

test('key must be 1-64 letters, digits, dot, dash or underscore', () => {
  assert.match(validateDef(ok({ key: '' })), /key/i)
  assert.match(validateDef(ok({ key: 'has space' })), /key/i)
  assert.match(validateDef(ok({ key: 'x'.repeat(65) })), /key/i)
  assert.equal(validateDef(ok({ key: 'a.b-c_9' })), null)
})

test('label is required', () => {
  assert.match(validateDef(ok({ label: '  ' })), /label/i)
})

test('min and max may be empty; step may be empty', () => {
  assert.equal(validateDef(ok({ min: '', max: '', step: '' })), null)
  assert.equal(validateDef(ok({ min: '', max: '5', default: '3' })), null)
})

test('default is required and numbers must be finite', () => {
  assert.match(validateDef(ok({ default: '' })), /default/i)
  assert.match(validateDef(ok({ default: 'abc' })), /default/i)
  assert.match(validateDef(ok({ min: 'Infinity' })), /minimum/i)
  assert.match(validateDef(ok({ max: 'x' })), /maximum/i)
})

test('min <= default <= max, and the message names the row key', () => {
  assert.match(validateDef(ok({ min: '10', max: '5' })), /Min_Score_Pct.*minimum.*maximum/i)
  assert.match(validateDef(ok({ default: '101' })), /default.*maximum/i)
  assert.match(validateDef(ok({ default: '-1' })), /default.*minimum/i)
})

test('step must be greater than zero', () => {
  assert.match(validateDef(ok({ step: '0' })), /step/i)
  assert.match(validateDef(ok({ step: '-1' })), /step/i)
})

test('validateDefs reports errors by row index and flags duplicate keys', () => {
  const { errors } = validateDefs([ok(), ok({ key: 'B', label: '' }), ok({ key: 'Min_Score_Pct' })])
  assert.deepEqual(Object.keys(errors), ['0', '1', '2']) // both rows of a duplicate are marked
  assert.match(errors[0], /more than once/i)
  assert.match(errors[2], /more than once/i)
  assert.match(errors[1], /label/i)
})

test('validateDefs on an empty list has no errors', () => {
  assert.deepEqual(validateDefs([]).errors, {})
})

test('defsPayload sends numbers and nulls for empty optionals', () => {
  assert.deepEqual(defsPayload([ok({ min: '', max: '', step: '', unit: '' })]), [{
    key: 'Min_Score_Pct', label: 'Min score', unit: null, min_value: null, max_value: null, step_value: null, default_value: 90,
  }])
  assert.deepEqual(defsPayload([ok()])[0], {
    key: 'Min_Score_Pct', label: 'Min score', unit: '%', min_value: 0, max_value: 100, step_value: 1, default_value: 90,
  })
})

test('defsPayload trims the key and label', () => {
  const [d] = defsPayload([ok({ key: ' K ', label: ' L ' })])
  assert.equal(d.key, 'K'); assert.equal(d.label, 'L')
})

test('defRows turns server definitions into editable text rows and back', () => {
  const server = [{ key: 'A', label: 'Alpha', unit: null, min_value: 0, max_value: 10, step_value: 0.5, default_value: 5, value: 7 }]
  const rows = defRows(server)
  assert.deepEqual(rows[0], { key: 'A', label: 'Alpha', unit: '', min: '0', max: '10', step: '0.5', default: '5' })
  assert.deepEqual(defsPayload(rows)[0], { key: 'A', label: 'Alpha', unit: null, min_value: 0, max_value: 10, step_value: 0.5, default_value: 5 })
})

test('emptyDef is a blank row that is not yet valid', () => {
  assert.notEqual(validateDef(emptyDef()), null)
})

test('connection: name required, ip letters/digits/dot/dash only, port 1-65535 or empty', () => {
  assert.equal(validateConnection({ name: 'ST-01', ip_address: '10.0.0.5', port: '8040' }), null)
  assert.equal(validateConnection({ name: 'ST-01', ip_address: '', port: '' }), null)
  assert.equal(validateConnection({ name: 'ST-01', ip_address: 'cam-1.plant.local', port: '' }), null)
  assert.match(validateConnection({ name: ' ', ip_address: '', port: '' }), /name/i)
  assert.match(validateConnection({ name: 'x', ip_address: 'bad host!', port: '' }), /address/i)
  assert.match(validateConnection({ name: 'x', ip_address: '10.0.0.1', port: '0' }), /port/i)
  assert.match(validateConnection({ name: 'x', ip_address: '10.0.0.1', port: '70000' }), /port/i)
  assert.match(validateConnection({ name: 'x', ip_address: '10.0.0.1', port: '80.5' }), /port/i)
  assert.match(validateConnection({ name: 'x', ip_address: '10.0.0.1', port: 'abc' }), /port/i)
})
