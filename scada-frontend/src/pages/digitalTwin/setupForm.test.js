import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LOCK_MS, changedValues, initialValues, lockExpired, pullStatus, snap,
} from './setupForm.js'

const P = (extra = {}) => ({
  key: 'min_score', label: 'Min score', unit: '%', min_value: 0, max_value: 100,
  step_value: 1, default_value: 90, value: 90, overridden: false, ...extra,
})

test('snap clamps below and above the range', () => {
  assert.equal(snap(-5, P()), 0)
  assert.equal(snap(140, P()), 100)
})

test('snap rounds to the step grid', () => {
  assert.equal(snap(91.4, P()), 91)
  assert.equal(snap(91.6, P()), 92)
  assert.equal(snap(0.17, P({ step_value: 0.05 })), 0.15)
  assert.equal(snap(0.18, P({ step_value: 0.05 })), 0.2)
})

test('snap keeps a value that is already on the grid exactly (no float noise)', () => {
  assert.equal(snap(0.15, P({ step_value: 0.05 })), 0.15)
  assert.equal(snap(0.3, P({ min_value: 0.1, step_value: 0.1 })), 0.3)
  assert.equal(snap(2.5, P({ min_value: 1, step_value: 0.5 })), 2.5)
})

test('snap counts the grid from the minimum', () => {
  assert.equal(snap(2.4, P({ min_value: 1, step_value: 0.5 })), 2.5)
})

test('snap never leaves the range when the maximum is off the grid', () => {
  assert.equal(snap(10, P({ min_value: 0, max_value: 10, step_value: 3 })), 9)
})

test('snap with no step only clamps; with no range only snaps; NaN is kept out', () => {
  assert.equal(snap(12.345, P({ step_value: null })), 12.345)
  assert.equal(snap(7.4, P({ min_value: null, max_value: null })), 7)
  assert.equal(snap(Number.NaN, P()), 90)
})

test('initialValues maps keys to the values in force', () => {
  assert.deepEqual(initialValues([P(), P({ key: 'b', value: 3 })]), { min_score: 90, b: 3 })
})

test('changedValues is empty when nothing changed and names only the edited key', () => {
  const params = [P(), P({ key: 'b', value: 3 })]
  assert.deepEqual(changedValues(params, { min_score: 90, b: 3 }), {})
  assert.deepEqual(changedValues(params, { min_score: 92, b: 3 }), { min_score: 92 })
  assert.deepEqual(changedValues(params, {}), {})
})

test('lock expires after five idle minutes and restarts on every edit', () => {
  assert.equal(LOCK_MS, 300000)
  assert.equal(lockExpired(null, null, 1000), true)
  assert.equal(lockExpired(0, null, 299999), false)
  assert.equal(lockExpired(0, null, 300000), true)
  assert.equal(lockExpired(0, 200000, 400000), false)
  assert.equal(lockExpired(0, 200000, 500000), true)
})

const D = (extra = {}) => ({
  config_version: 5, config_pulled_version: 5,
  config_pulled_at: new Date(1_000_000 - 12_000).toISOString(), ...extra,
})

test('pullStatus: never pulled is "Not seen yet"', () => {
  const s = pullStatus(D({ config_pulled_version: null, config_pulled_at: null }), 1_000_000)
  assert.deepEqual(s, { state: 'unseen', text: 'Not seen yet' })
})

test('pullStatus: behind the current version is pending and names the version', () => {
  const s = pullStatus(D({ config_pulled_version: 4 }), 1_000_000)
  assert.equal(s.state, 'pending')
  assert.match(s.text, /Pending/)
  assert.match(s.text, /version 5/)
})

test('pullStatus: up to date is applied with the age', () => {
  assert.deepEqual(pullStatus(D(), 1_000_000), { state: 'applied', text: 'Applied · 12 s ago' })
  assert.equal(pullStatus(D(), 1_000_000 + 78_000).text, 'Applied · 1 min ago')
  assert.equal(pullStatus(D({ config_pulled_at: new Date(1_000_000).toISOString() }), 1_000_000).text, 'Applied · just now')
  assert.equal(pullStatus(D({ config_pulled_at: null }), 1_000_000).text, 'Applied')
})

test('pullStatus: a missing device is unseen, not a crash', () => {
  assert.equal(pullStatus(null, 1).state, 'unseen')
})
