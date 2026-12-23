import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { GRID_METRES, gridTicks } from './gridTicks.js'

function view(x, z, zoom) {
  const camera = new PerspectiveCamera(45, 1.5, 0.1, 1000)
  camera.position.set(x + 9 * zoom, 9 * zoom, z + 13 * zoom)
  camera.lookAt(x, 0, z)
  return gridTicks(camera, 900, 600)
}

test('grid numbers are world metres and show one-metre increments up close', () => {
  const close = view(0, 0, 0.25)
  assert.ok(close.some(t => t.label === '0'))
  assert.ok(close.some(t => t.label === 'X 1' && t.x === 1))
  assert.ok(close.some(t => t.label === 'Z -1' && t.z === -1))
  assert.ok(view(0, 0, 5).every(t => t.x % 5 === 0 && t.z % 5 === 0))
})

test('rulers follow a panned view without overlapping, clipping or exceeding grid bounds', () => {
  for (const zoom of [0.2, 1, 5, 12]) {
    const ticks = view(65, -40, zoom)
    assert.ok(ticks.length > 1)
    for (const [i, t] of ticks.entries()) {
      assert.ok(Math.abs(t.x) <= GRID_METRES / 2 && Math.abs(t.z) <= GRID_METRES / 2)
      assert.ok(t.left >= 24 && t.left <= 876 && t.top >= 9 && t.top <= 591)
      assert.ok(ticks.slice(i + 1).every(b => Math.abs(t.left - b.left) >= 48 || Math.abs(t.top - b.top) >= 18))
      if (t.axis) assert.equal(t.label, t.axis.toUpperCase() + ' ' + t[t.axis])
    }
  }
})
