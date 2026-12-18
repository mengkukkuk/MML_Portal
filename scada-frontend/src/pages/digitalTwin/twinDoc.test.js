import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GRID, MAX_OBJECTS, VARIANTS, addObject, attachTarget, beltFrame, beltOffset, emptyScene, moveObject,
  newObject, normalizeScene, patchObject, removeObject, rotateObject, snapPoint,
} from './twinDoc.js'

const belt = (scene, at = [0, 0]) => addObject(scene, { ...newObject('conveyor', at, scene), id: 'conv-1' })

test('snapPoint rounds both axes to the grid', () => {
  assert.deepEqual(snapPoint([0.26, 0.74]), [0.5, 0.5])
  assert.deepEqual(snapPoint([-0.26, 1.2], 1), [-0, 1])
  assert.equal(GRID, 0.5)
})

test('newObject ids stay unique across 600 additions', () => {
  let scene = emptyScene()
  for (let i = 0; i < 600; i += 1) scene = { ...scene, objects: [...scene.objects, newObject('machine', [i, 0], scene)] }
  assert.equal(new Set(scene.objects.map((o) => o.id)).size, 600)
})

test('newObject gives each type its default size and speed options', () => {
  const scene = emptyScene()
  assert.deepEqual(newObject('conveyor', [1, 2], scene).size, [6, 0.4, 1])
  assert.equal(newObject('conveyor', [1, 2], scene).options.speed.mode, 'fixed')
  assert.equal(newObject('product', [0, 0], scene).options.speed.mode, 'inherit')
  assert.deepEqual(newObject('camera', [1, 2], scene).position.slice(0, 1), [1])
})

test('normalizeScene maps a phase-1 scene instead of crashing', () => {
  const scene = normalizeScene({
    version: 1,
    objects: [
      { id: 'oven-1', type: 'oven', label: 'Oven', position: [4, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1], device_code: 'OV-01' },
      { id: 'st-1', type: 'vision_station', position: [1, 0, 1.5], scale: [1, 1, 1], device_code: 'ST-01' },
      { id: 'conv-1', type: 'conveyor', position: [0, 0, 0], scale: [12, 1, 1] },
    ],
  })
  assert.deepEqual(scene.objects.map((o) => o.type), ['machine', 'camera', 'conveyor'])
  assert.equal(scene.objects[0].rotY, 90)
  assert.equal(scene.objects[0].device_code, 'OV-01')
  assert.deepEqual(scene.objects[2].size, [6, 0.4, 1])
})

test('normalizeScene survives null, junk and non-finite numbers', () => {
  assert.deepEqual(normalizeScene(null).objects, [])
  assert.deepEqual(normalizeScene({}).objects, [])
  const scene = normalizeScene({ objects: [null, 5, { id: 'a', type: 'machine', position: [NaN, 'x', 1] }, { id: 'a', type: 'machine' }] })
  assert.equal(scene.objects.length, 2)
  assert.notEqual(scene.objects[0].id, scene.objects[1].id)
  assert.ok(scene.objects[0].position.every(Number.isFinite))
})

test('normalizeScene caps the object count', () => {
  const objects = Array.from({ length: MAX_OBJECTS + 20 }, (_, i) => ({ id: `o${i}`, type: 'machine' }))
  assert.equal(normalizeScene({ objects }).objects.length, MAX_OBJECTS)
})

test('beltFrame follows rotY and attachTarget respects the rotated footprint', () => {
  let scene = belt(emptyScene())
  const product = { ...newObject('product', [2.5, 0], scene), id: 'p-1' }
  assert.equal(attachTarget(scene, product), 'conv-1') // inside the 6 m belt, along +X
  assert.equal(attachTarget(scene, { ...product, position: [2.5, 0, 1.2] }), null) // beside it
  scene = rotateObject(scene, 'conv-1', 90)
  const f = beltFrame(scene.objects[0])
  assert.ok(Math.abs(f.dir[0]) < 1e-9 && Math.abs(Math.abs(f.dir[1]) - 1) < 1e-9)
  assert.equal(attachTarget(scene, product), null) // belt now runs along Z
  assert.equal(attachTarget(scene, { ...product, position: [0, 0, 2.5] }), 'conv-1')
})

test('beltOffset is the distance from the belt start, clamped to its length', () => {
  const scene = belt(emptyScene())
  const conv = scene.objects[0]
  assert.equal(beltOffset(conv, [0, 0]), 3)
  assert.equal(beltOffset(conv, [-100, 0]), 0)
  assert.equal(beltOffset(conv, [100, 0]), 6)
})

test('moving a product onto a belt attaches it and off the belt clears it', () => {
  let scene = belt(emptyScene())
  scene = addObject(scene, { ...newObject('product', [10, 10], scene), id: 'p-1' })
  assert.equal(scene.objects[1].options.conveyorId, undefined)
  scene = moveObject(scene, 'p-1', [1.1, 0.1])
  assert.equal(scene.objects[1].options.conveyorId, 'conv-1')
  assert.deepEqual([scene.objects[1].position[0], scene.objects[1].position[2]], [1, 0]) // snapped
  scene = moveObject(scene, 'p-1', [1, 5])
  assert.equal(scene.objects[1].options.conveyorId, undefined)
})

test('moving a conveyor carries its products along', () => {
  let scene = belt(emptyScene())
  scene = addObject(scene, { ...newObject('product', [1, 0], scene), id: 'p-1', options: { conveyorId: 'conv-1', speed: { mode: 'inherit', value: 0 } } })
  scene = moveObject(scene, 'conv-1', [4, 2])
  assert.deepEqual([scene.objects[1].position[0], scene.objects[1].position[2]], [5, 2])
  assert.equal(scene.objects[1].options.conveyorId, 'conv-1')
})

test('removing a conveyor detaches its products instead of leaving a dangling id', () => {
  let scene = belt(emptyScene())
  scene = addObject(scene, { ...newObject('product', [1, 0], scene), id: 'p-1', options: { conveyorId: 'conv-1', speed: { mode: 'inherit', value: 0 } } })
  scene = removeObject(scene, 'conv-1')
  assert.equal(scene.objects.length, 1)
  assert.equal('conveyorId' in scene.objects[0].options, false)
})

test('patchObject merges options one level and keeps the attach link', () => {
  let scene = belt(emptyScene())
  scene = addObject(scene, { ...newObject('product', [1, 0], scene), id: 'p-1', options: { conveyorId: 'conv-1', speed: { mode: 'inherit', value: 0 } } })
  scene = patchObject(scene, 'p-1', { label: 'PCB', options: { speed: { mode: 'fixed', value: 1 } } })
  assert.equal(scene.objects[1].label, 'PCB')
  assert.equal(scene.objects[1].options.conveyorId, 'conv-1')
  assert.equal(scene.objects[1].options.speed.value, 1)
})

test('operations are immutable and unknown ids are no-ops', () => {
  const scene = belt(emptyScene())
  const frozen = JSON.stringify(scene)
  moveObject(scene, 'conv-1', [3, 3])
  assert.equal(JSON.stringify(scene), frozen)
  assert.equal(moveObject(scene, 'nope', [1, 1]), scene)
  assert.equal(removeObject(scene, 'nope'), scene)
})

test('rotateObject wraps at 360', () => {
  let scene = belt(emptyScene())
  for (let i = 0; i < 5; i += 1) scene = rotateObject(scene, 'conv-1', 90)
  assert.equal(scene.objects[0].rotY, 90)
})

test('starterScene is a drawable line: belt, products riding it, a camera and a machine', async () => {
  const { starterScene } = await import('./twinDoc.js')
  const scene = starterScene()
  assert.deepEqual([...new Set(scene.objects.map((o) => o.type))].sort(), ['camera', 'conveyor', 'machine', 'product'])
  const ids = new Set(scene.objects.map((o) => o.id))
  assert.equal(ids.size, scene.objects.length)
  for (const p of scene.objects.filter((o) => o.type === 'product')) {
    assert.ok(ids.has(p.options.conveyorId))
    assert.equal(p.options.speed.mode, 'inherit')
  }
  assert.equal(scene.version, 1)
})

test('symbol designs survive saving, including belt attachment and speed', () => {
  for (const { key, type, size } of VARIANTS) {
    const scene = belt(emptyScene())
    const obj = newObject(key, [0, 0], scene)
    assert.equal(obj.type, type)
    assert.deepEqual(obj.size, size)
    const saved = JSON.stringify(addObject(scene, obj))
    const restored = normalizeScene(JSON.parse(saved)).objects[1]
    assert.equal(restored.options.variant, key)
    if (type === 'product') {
      assert.equal(restored.options.conveyorId, 'conv-1')
      assert.equal(restored.options.speed.mode, 'inherit')
    }
  }
})
