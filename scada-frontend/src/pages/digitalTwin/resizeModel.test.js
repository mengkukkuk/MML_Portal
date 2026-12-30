import test from 'node:test'
import assert from 'node:assert/strict'
import { Quaternion, Ray, Vector3 } from 'three'
import { EDGES, MIN_SIZE, alongRay, drawnRotation, edgeEnds, pullSide, pulledAxis, resizeBox } from './resizeModel.js'
import { addObject, emptyScene, newObject } from './twinDoc.js'
import { isJoined, network } from './beltLinks.js'

const put = (scene, symbol, at, patch = {}) => {
  const obj = { ...newObject(symbol, at, scene), ...patch }
  return addObject(scene, obj)
}
const get = (scene, id) => scene.objects.find((o) => o.id === id)
const pull = (scene, id, axis, side, d) => {
  const obj = get(scene, id)
  return pullSide(scene, obj, drawnRotation(scene, obj), axis, side, d)
}
const near = (a, b, eps = 1e-3) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`))
/** The middle of a side of the model, in the scene. */
const sideAt = (scene, id, axis, side) => {
  const obj = get(scene, id)
  const box = resizeBox(obj)
  const p = [0, 1, 2].map((i) => (i !== axis ? (box.min[i] + box.max[i]) / 2 : side < 0 ? box.min[i] : box.max[i]))
  return new Vector3(...p).applyQuaternion(drawnRotation(scene, obj)).add(new Vector3(...obj.position)).toArray()
}

test('12 different edges, each between two sides', () => {
  assert.equal(new Set(EDGES.map(String)).size, 12)
  assert.ok(EDGES.every((e) => e.filter(Boolean).length === 2))
  const box = { min: [-1, -2, -3], max: [1, 2, 3] }
  assert.deepEqual(edgeEnds(box, [0, 1, -1]), [[-1, 2, -3], [1, 2, -3]])
})

test('a turned and tilted machine: the pulled side follows, the far side stays', () => {
  const scene = put(emptyScene(), 'machine', [2, 1], { rotX: 20, rotY: 35, rotZ: 10 })
  for (const axis of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const next = pull(scene, 'machine-1', axis, side, 0.5)
      assert.equal(get(next, 'machine-1').size[axis], 2.1)
      near(sideAt(next, 'machine-1', axis, -side), sideAt(scene, 'machine-1', axis, -side))
      const moved = new Vector3(...sideAt(next, 'machine-1', axis, side)).distanceTo(new Vector3(...sideAt(scene, 'machine-1', axis, side)))
      assert.ok(Math.abs(moved - 0.5) < 1e-3)
    }
  }
})

test('sizes snap, stop at the minimum, and an unmoved pull changes nothing', () => {
  const scene = put(emptyScene(), 'machine', [0, 0])
  assert.equal(get(pull(scene, 'machine-1', 0, 1, 0.13), 'machine-1').size[0], 1.75)
  assert.equal(get(pull(scene, 'machine-1', 0, 1, -9), 'machine-1').size[0], MIN_SIZE)
  assert.equal(pull(scene, 'machine-1', 0, 1, 0.01), scene)
  assert.equal(pull(scene, 'machine-1', 0, 1, NaN), scene)
})

test('a product stays seated on its belt and its Y is not marked as set by hand', () => {
  let scene = put(emptyScene(), 'conveyor', [0, 0], { rotY: 30 })
  scene = put(scene, 'product', [0, 0])
  const next = pull(scene, 'product-2', 1, 1, 0.2)
  const product = get(next, 'product-2')
  assert.equal(product.size[1], 0.5)
  near([product.position[1]], [0.4 + 0.25])
  assert.equal(product.options.manualY, undefined)
  assert.equal(product.options.conveyorId, 'conveyor-1')
  assert.equal(pull(scene, 'product-2', 1, -1, 0.2), scene)
  // Its own length runs along the turned belt.
  near(sideAt(pull(scene, 'product-2', 0, 1, 0.2), 'product-2', 0, -1), sideAt(scene, 'product-2', 0, -1))
})

test('a product placed by hand keeps its underside in the air', () => {
  const scene = put(emptyScene(), 'product', [0, 0], { position: [0, 2, 0], options: { manualY: true } })
  const next = pull(scene, 'product-1', 1, 1, 0.2)
  near(sideAt(next, 'product-1', 1, -1), sideAt(scene, 'product-1', 1, -1))
})

test('belts: width grows about the centre line and joins hold; the far end holds on length', () => {
  let scene = put(emptyScene(), 'conveyor', [0, 0])
  scene = put(scene, 'conveyor', [6, 0])
  assert.ok(isJoined(network(scene), 'conveyor-2', 'in'))
  const wide = pull(scene, 'conveyor-2', 2, 1, 0.2)
  assert.equal(get(wide, 'conveyor-2').size[2], 1.4)
  assert.deepEqual(get(wide, 'conveyor-2').position, get(scene, 'conveyor-2').position)
  assert.ok(isJoined(network(wide), 'conveyor-2', 'in'))
  const long = pull(scene, 'conveyor-2', 0, 1, 1)
  assert.equal(get(long, 'conveyor-2').size[0], 7)
  assert.ok(isJoined(network(long), 'conveyor-2', 'in'))
})

test('every side of a shaped belt follows the pull', () => {
  const drawn = { options: { variant: 'path', points: [[-2, 0], [1, 0], [1, 3]] } }
  const cases = [['curve'], ['curve', { options: { variant: 'curve', mirror: true } }], ['tee'],
    ['tee', { options: { variant: 'tee', mirror: true } }], ['cross'], ['splitter'], ['joiner'], ['conveyor', drawn]]
  for (const [symbol, patch] of cases) {
    const scene = put(emptyScene(), symbol, [0, 0], patch)
    const { id } = scene.objects[0]
    for (const axis of [0, 1, 2]) {
      for (const side of [-1, 1]) {
        const a = new Vector3(...sideAt(scene, id, axis, side))
        const b = new Vector3(...sideAt(pull(scene, id, axis, side, 0.1), id, axis, side))
        const moved = b.sub(a).getComponent(axis) * side
        assert.ok(Math.abs(moved - 0.1) < 1e-3, `${symbol} axis ${axis} side ${side}: ${moved}`)
      }
    }
  }
  const scene = put(emptyScene(), 'conveyor', [0, 0], drawn)
  assert.equal(get(pull(scene, 'conveyor-1', 0, 1, 0.3), 'conveyor-1').size[0], 6)
})

test('a display that faces the viewer grows about its centre', () => {
  const scene = put(emptyScene(), 'counter', [0, 0], { options: { variant: 'counter', orientation: 'viewer' } })
  const obj = scene.objects[0]
  const next = pullSide(scene, obj, new Quaternion(), 0, 1, 0.1).objects[0]
  near([next.size[0]], [obj.size[0] + 0.2])
  assert.deepEqual(next.position, obj.position)
  assert.equal(pullSide(scene, obj, new Quaternion(), 2, 1, 0.1), scene)
})

test('the pull picks the axis it runs along, never one pointing at the viewer', () => {
  const up = { axis: 1, dir: [0, -60] }
  const side = { axis: 2, dir: [40, 20] }
  assert.equal(pulledAxis([up, side], [0, 5]), 1)
  assert.equal(pulledAxis([up, side], [-5, -2]), 2)
  assert.equal(pulledAxis([{ axis: 1, dir: [1, 0] }, side], [5, 0]), 2)
  assert.equal(pulledAxis([up, { axis: 0, dir: [0, -20] }], [0, 5]), 1)
  assert.equal(pulledAxis([{ axis: 1, dir: [0, 0] }], [1, 1]), null)
})

test('alongRay finds the point under the pointer', () => {
  const ray = new Ray(new Vector3(3, 5, 0), new Vector3(0, -1, 0))
  assert.equal(alongRay(new Vector3(1, 0, 0), new Vector3(1, 0, 0), ray), 2)
  assert.equal(alongRay(new Vector3(1, 0, 0), new Vector3(0, 1, 0), ray), null)
  assert.equal(alongRay(new Vector3(1, 9, 0), new Vector3(1, 0, 0), ray), null)
})
