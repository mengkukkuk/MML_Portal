import test from 'node:test'
import assert from 'node:assert/strict'
import { advance } from './motion.js'

test('advance moves along the belt at speed * dt', () => {
  assert.ok(Math.abs(advance(1, 2, 0.5, 10) - 2) < 1e-9)
})

test('advance wraps from the end of the belt to the start', () => {
  assert.ok(Math.abs(advance(9.9, 1, 0.2, 10) - 0.1) < 1e-9)
})

test('a stopped belt does not move the product', () => {
  assert.equal(advance(3, 0, 1, 10), 3)
})

test('negative, NaN or huge time steps are treated as no motion', () => {
  assert.equal(advance(3, 1, -1, 10), 3)
  assert.equal(advance(3, 1, Number.NaN, 10), 3)
  assert.equal(advance(3, Number.NaN, 1, 10), 3)
  assert.equal(advance(3, 1, 1, 0), 3)
})

test('a very long frame (a throttled background tab) still lands on the belt', () => {
  const s = advance(0, 2, 10_000, 10)
  assert.ok(s >= 0 && s < 10)
})
