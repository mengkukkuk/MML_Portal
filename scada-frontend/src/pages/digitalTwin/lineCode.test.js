import test from 'node:test'
import assert from 'node:assert/strict'
import { isLineCode, lineCodeFromName } from './lineCode.js'

test('a name becomes an upper-case code with dashes', () => {
  assert.equal(lineCodeFromName('Production Line A'), 'PRODUCTION-LINE-A')
})

test('characters a code may not hold are dropped and runs of separators collapse', () => {
  assert.equal(lineCodeFromName('  Line #2 / Hall  '), 'LINE-2-HALL')
})

test('a name with nothing usable gives an empty code', () => {
  assert.equal(lineCodeFromName('###'), '')
  assert.equal(lineCodeFromName(''), '')
})

test('a code is at most 64 characters', () => {
  assert.equal(lineCodeFromName('a'.repeat(100)).length, 64)
})

test('isLineCode matches the backend pattern', () => {
  assert.ok(isLineCode('LINE-A'))
  assert.ok(isLineCode('a_b.c-1'))
  assert.ok(!isLineCode(''))
  assert.ok(!isLineCode('has space'))
  assert.ok(!isLineCode('x'.repeat(65)))
})
