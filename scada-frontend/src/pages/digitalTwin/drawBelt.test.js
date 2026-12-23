import test from 'node:test'
import assert from 'node:assert/strict'
import { drawnBelt, snapDrawPoint } from './drawBelt.js'
import { settleBelt } from './beltLinks.js'
import { addObject, emptyScene, moveObject, newObject, patchObject } from './twinDoc.js'

const flat = () => addObject(emptyScene(), { ...newObject('conveyor', [0, 0], emptyScene()), id: 'a', size: [2, 0.4, 1] })
const click = (scene, x, z) => snapDrawPoint(scene, [x, z])
const absolute = (belt) => belt.options.points.map(([x, z]) => [
  Math.round((x + belt.position[0]) * 1000) / 1000, Math.round((z + belt.position[2]) * 1000) / 1000,
])
const links = (scene, id) => scene.objects.find((o) => o.id === id).options.links

test('clicks snap to the half-metre grid, or onto a free end nearby', () => {
  assert.deepEqual(click(emptyScene(), 1.26, -0.7), { at: [1.5, -0.5], port: null })
  const end = click(flat(), 1.2, 0.1)
  assert.deepEqual(end.at, [1, 0])
  assert.equal(end.port.role, 'out')
})

test('clicked corners become one drawn belt centred on them', () => {
  const scene = emptyScene()
  const belt = drawnBelt(scene, [click(scene, 0, 0), click(scene, 4, 0), click(scene, 4, 2)])
  assert.equal(belt.type, 'conveyor')
  assert.equal(belt.options.variant, 'path')
  assert.equal(belt.options.speed.mode, 'fixed')
  assert.match(belt.label, /^Drawn belt/)
  assert.deepEqual(belt.position, [2, 0.2, 1])
  assert.deepEqual(absolute(belt), [[0, 0], [4, 0], [4, 2]])
  assert.ok(belt.size[0] > 5.5 && belt.size[0] < 6, 'the rounded length')
})

test('one point, or the same point twice, is not a belt', () => {
  const scene = emptyScene()
  assert.equal(drawnBelt(scene, [click(scene, 0, 0)]), null)
  assert.equal(drawnBelt(scene, [click(scene, 0, 0), click(scene, 0.1, 0)]), null)
})

test('a belt drawn off an end at an angle leaves it straight first, and joins', () => {
  const scene = flat()
  const belt = drawnBelt(scene, [click(scene, 1, 0), click(scene, 3, 3)])
  assert.deepEqual(absolute(belt), [[1, 0], [1.5, 0], [3, 3]])
  assert.deepEqual(links(addObject(scene, belt), 'a'), { out: { id: belt.id, port: 'in' } })
})

test('drawing towards the line is turned round so products still run the right way', () => {
  const scene = flat()
  const belt = drawnBelt(scene, [click(scene, 5, 0), click(scene, 1, 0)])
  assert.deepEqual(absolute(belt), [[1, 0], [5, 0]])
  const feeding = drawnBelt(scene, [click(scene, -1, 0), click(scene, -5, 0)])
  assert.deepEqual(absolute(feeding), [[-5, 0], [-1, 0]])
  assert.ok(links(addObject(scene, feeding), feeding.id))
})

test('a belt drawn onto a splitter lane is as wide as the lane', () => {
  const scene = addObject(emptyScene(), { ...newObject('splitter', [0, 0], emptyScene()), id: 's' })
  const belt = drawnBelt(scene, [click(scene, 1, -0.25), click(scene, 4, -0.25)])
  assert.equal(belt.size[2], 0.5)
  assert.ok(links(addObject(scene, belt), 's'))
})

const withLane = () => {
  const s = addObject(emptyScene(), { ...newObject('splitter', [0, 0], emptyScene()), id: 's' })
  return addObject(s, { ...newObject('conveyor', [6, 3], s), id: 'n', size: [2, 0.4, 1] })
}
const width = (scene, id) => scene.objects.find((o) => o.id === id).size[2]

test('a belt dropped onto a splitter lane takes the lane width', () => {
  const before = withLane()
  const moved = moveObject(before, 'n', [2, -0.5])
  assert.ok(links(moved, 's').left)
  assert.equal(width(settleBelt(before, moved, 'n'), 'n'), 0.5)
})

test('a click, or moving a belt that was already joined, leaves its width alone', () => {
  const before = withLane()
  const moved = moveObject(before, 'n', [2, -0.5])
  const joined = patchObject(settleBelt(before, moved, 'n'), 'n', { size: [2, 0.4, 0.8] })
  assert.equal(settleBelt(joined, joined, 'n'), joined)
  const nudged = moveObject(joined, 'n', [2.05, -0.5])
  assert.equal(width(settleBelt(joined, nudged, 'n'), 'n'), 0.8)
})
