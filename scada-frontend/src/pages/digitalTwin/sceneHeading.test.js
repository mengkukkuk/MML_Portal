import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneHeading } from './sceneHeading.js'

test('view heading follows the camera toward its target with north at -Z and east at +X', () => {
  for (const [x, z, degrees, bearing] of [
    [0, 1, 0, 'N'], [-1, 0, 90, 'E'], [0, -1, 180, 'S'], [1, 0, 270, 'W'],
    [9, 13, 325, 'NW'], [-1, 1, 45, 'NE'], [1, -1, 225, 'SW'], [-1, -1, 135, 'SE'],
  ]) {
    assert.deepEqual(sceneHeading(Math.atan2(x, z)), { degrees, bearing })
  }
})

test('compass rounds through north without displaying negative angles or 360°', () => {
  for (const angle of [-2 * Math.PI, -0.001, 0, 0.001, 2 * Math.PI]) {
    assert.deepEqual(sceneHeading(angle), { degrees: 0, bearing: 'N' })
  }
  assert.deepEqual(sceneHeading(Math.PI / 180), { degrees: 359, bearing: 'N' })
})
