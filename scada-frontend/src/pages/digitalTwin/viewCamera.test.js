import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three-stdlib'
import { starterScene, emptyScene } from './twinDoc.js'
import {
  HOME, HOME_POSITION, MAX_DISTANCE, MAX_POLAR, MIN_DISTANCE, PRESETS, fitPose, poseBetween, presetAt, readPose,
  scenePoints, tilted, turned, writePose, zoomPercent, zoomed,
} from './viewCamera.js'

function rig(aspect = 1.6) {
  const camera = new PerspectiveCamera(45, aspect, 0.1, 2000)
  camera.position.set(...HOME_POSITION)
  const controls = new OrbitControls(camera)
  controls.enableDamping = true
  controls.maxPolarAngle = MAX_POLAR
  controls.update()
  return { camera, controls }
}
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)
const belt = (options, extra) => ({
  id: 'b', type: 'conveyor', label: '', position: [0, 0.2, 0], rotX: 0, rotY: 0, rotZ: 0, size: [2, 0.4, 1], options, ...extra,
})

test('every preset frames the whole line, at wide and narrow shapes', () => {
  const far = belt({ variant: 'path', points: [[0, 0], [30, 0], [30, 22]] })
  for (const scene of [starterScene(), { objects: [far] }]) {
    for (const aspect of [2.4, 1, 0.5]) {
      const { camera, controls } = rig(aspect)
      for (const preset of PRESETS) {
        writePose(controls, fitPose(scene, preset, 45, aspect))
        camera.updateMatrixWorld()
        assert.equal(presetAt(readPose(controls)), preset.key)
        const seen = scenePoints(scene).map((p) => p.clone().project(camera))
        const reach = Math.max(...seen.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))
        assert.ok(reach <= 1 && reach > 0.6, `${preset.key} at ${aspect} reaches ${reach}`)
      }
    }
  }
})

test('a curve and a drawn belt are measured by where they really go', () => {
  const zs = (obj) => scenePoints({ objects: [obj] }).map((p) => p.z)
  assert.ok(Math.min(...zs(belt({ variant: 'curve' }))) <= -1)
  assert.ok(Math.max(...zs(belt({ variant: 'path', points: [[0, 0], [5, 0], [5, 9]] }))) >= 9)
})

test('an empty scene falls back to the opening view', () => {
  const pose = fitPose(emptyScene(), PRESETS[0], 45, 1.6)
  assert.deepEqual(pose, HOME)
  close(new Vector3().setFromSphericalCoords(HOME.distance, HOME.polar, HOME.azimuth).distanceTo(new Vector3(...HOME_POSITION)), 0)
  assert.equal(zoomPercent(HOME.distance), 100)
})

test('zoom, turn and tilt stay inside the limits the camera itself obeys', () => {
  let near = HOME
  let far = HOME
  let low = HOME
  let high = HOME
  for (let i = 0; i < 40; i += 1) {
    near = zoomed(near, 1.25); far = zoomed(far, 0.8); low = tilted(low, 0.26); high = tilted(high, -0.26)
  }
  assert.equal(near.distance, MIN_DISTANCE)
  assert.equal(far.distance, MAX_DISTANCE)
  assert.equal(low.polar, MAX_POLAR)
  assert.equal(presetAt({ ...high, azimuth: 0 }), 'top')
  assert.equal(presetAt(turned(HOME, 0.5)), null)
})

test('a flight starts and ends exactly on its poses and turns the shorter way', () => {
  const from = { ...HOME, azimuth: 3 }
  const to = { ...HOME, azimuth: -3, distance: 5, target: [4, 0, 2] }
  assert.deepEqual(poseBetween(from, to, 0), from)
  const end = poseBetween(from, to, 1)
  close(Math.sin(end.azimuth), Math.sin(-3)); close(end.distance, 5); assert.deepEqual(end.target, to.target)
  assert.ok(poseBetween(from, to, 0.5).azimuth > 3)
})

test('writing a pose drops the glide left by a drag and leaves damping as it was', () => {
  const { controls } = rig()
  controls.setAzimuthalAngle(2)
  const pose = { azimuth: 0.4, polar: 0.9, distance: 12, target: [3, 1, 2] }
  writePose(controls, pose)
  for (let i = 0; i < 30; i += 1) controls.update()
  const after = readPose(controls)
  close(after.azimuth, 0.4); close(after.polar, 0.9); close(after.distance, 12)
  assert.equal(controls.enableDamping, true)
})
