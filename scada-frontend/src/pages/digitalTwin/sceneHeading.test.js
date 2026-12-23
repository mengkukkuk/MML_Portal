import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { OrbitControls } from 'three-stdlib'
import { compassPoints, compassTurn, sceneHeading } from './sceneHeading.js'

test('each compass button turns the orbit camera along the shorter arc and preserves its focus, tilt and zoom', () => {
  const camera = new PerspectiveCamera()
  camera.position.set(9, 9, 13)
  const controls = new OrbitControls(camera)
  controls.target.set(3, 1, 2)
  controls.update()
  const focus = controls.target.clone()
  const tilt = controls.getPolarAngle()
  const distance = controls.getDistance()
  for (const i of [0, 1, 2, 3, 0, 3, 1]) {
    const start = controls.getAzimuthalAngle()
    const end = compassTurn(start, i, 1)
    assert.ok(Math.abs(end - start) <= Math.PI + 1e-8)
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      controls.setAzimuthalAngle(compassTurn(start, i, t))
      assert.ok(Math.abs(controls.getPolarAngle() - tilt) < 1e-8)
      assert.ok(Math.abs(controls.getDistance() - distance) < 1e-8)
      assert.ok(controls.target.equals(focus))
    }
    assert.deepEqual(sceneHeading(controls.getAzimuthalAngle()), { degrees: i * 90, bearing: compassPoints[i][0] })
  }
})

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
