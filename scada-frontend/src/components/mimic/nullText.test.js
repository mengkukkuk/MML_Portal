import test from 'node:test'
import assert from 'node:assert/strict'
import { NULL_TEXT_DEFAULT, nullTextFields, nullTextFor } from './nullText.js'


test('a binding that did not opt in has no null text', () => {
  assert.equal(nullTextFor(null), null)
  assert.equal(nullTextFor({}), null)
  assert.equal(nullTextFor({ null_display: false, null_text: 'Off' }), null)
})


test('opted in with no text prints the default', () => {
  assert.equal(NULL_TEXT_DEFAULT, 'none')
  assert.equal(nullTextFor({ null_display: true }), 'none')
  assert.equal(nullTextFor({ null_display: true, null_text: '   ' }), 'none')
})


test('opted in with text prints it trimmed, case kept', () => {
  assert.equal(nullTextFor({ null_display: true, null_text: '  Not running ' }), 'Not running')
})


test('the dialogs write nothing when unchecked', () => {
  assert.deepEqual(nullTextFields(false, 'x'), {})
  assert.deepEqual(nullTextFields(true, ' Off '), { null_display: true, null_text: 'Off' })
  assert.deepEqual(nullTextFields(true, undefined), { null_display: true, null_text: '' })
})
