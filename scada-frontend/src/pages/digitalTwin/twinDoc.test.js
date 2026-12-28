import test from 'node:test'
import assert from 'node:assert/strict'
import { commitDraft, createSession, redoDraft, undoDraft } from '../monitor/editorSession.js'
import { duplicateObject } from './twinDoc.js'
import { GRID, MAX_OBJECTS, VARIANTS, addObject, attachTarget, beltFrame, beltOffset, emptyScene, modelRotation, moveObject, newObject, normalizeScene, patchObject, removeObject, rotateObject, snapPoint, lengthAlongBelt, setKpis } from './twinDoc.js'

const belt = (scene, at = [0, 0]) => addObject(scene, { ...newObject('conveyor', at, scene), id: 'conv-1' })

test('duplicate keeps GLB settings and links independently in one undoable edit', () => {
  const camera = { ...newObject('camera', [1, 2]), device_code: 'cam1', rotY: 90,
    options: { variant: 'glb:vision', liveBinding: { column: 'value' } } }
  const session = createSession(addObject(emptyScene(), camera))
  const next = duplicateObject(session.draft, camera.id)
  const [source, copy] = next.objects
  assert.notEqual(copy.id, source.id)
  assert.notDeepEqual(copy.position, source.position)
  assert.equal(copy.position[1], source.position[1])
  assert.equal(copy.device_code, 'cam1')
  assert.equal(copy.rotY, 90)
  assert.deepEqual(copy.options, source.options)
  assert.notEqual(copy.options.liveBinding, source.options.liveBinding)
  assert.equal(duplicateObject(next, copy.id).objects[2].label, 'Camera 1 (copy 2)')
  const undone = undoDraft(commitDraft(session, next))
  assert.deepEqual(undone.draft, session.draft)
  assert.deepEqual(redoDraft(undone).draft, next)
})

test('duplicate stays on a rotated belt near its end and respects scene limits', () => {
  const scene = rotateObject(belt(emptyScene()), 'conv-1')
  const product = newObject('product', [0, -2.9], scene)
  const next = duplicateObject(addObject(scene, product), product.id)
  assert.equal(next.objects[2].options.conveyorId, 'conv-1')
  assert.notDeepEqual(next.objects[2].position, next.objects[1].position)
  assert.equal(duplicateObject(scene, 'unknown'), scene)
  const full = { ...scene, objects: Array(MAX_OBJECTS).fill(product) }
  assert.equal(duplicateObject(full, product.id), full)
})

test('title size persists per placement, including copied GLBs, without changing model size', () => {
  for (const symbol of ['machine', 'conveyor', 'camera', 'bottle', 'counter', 'tower', 'glb:demo']) {
    const models = new Map([['glb:demo', { key: 'glb:demo', type: 'machine', label: 'Press', size: [1, 2, 3] }]])
    const obj = newObject(symbol, [0, 0], emptyScene(), models)
    const original = addObject(emptyScene(), obj)
    const edited = patchObject(original, obj.id, { options: { titleSize: 150 } })
    const copy = duplicateObject(edited, obj.id)
    const updated = patchObject(copy, copy.objects[1].id, { options: { titleSize: 75 } })
    const restored = normalizeScene(JSON.parse(JSON.stringify(updated)))
    assert.deepEqual(restored.objects.map(o => o.options.titleSize), [150, 75])
    assert.deepEqual(restored.objects[0].size, obj.size)
    assert.equal(original.objects[0].options.titleSize, undefined)
  }
})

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
  assert.ok(Math.abs(f.dir.x) < 1e-9 && Math.abs(Math.abs(f.dir.z) - 1) < 1e-9)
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

test('manual centre Y survives horizontal movement, resize, rotation and save for every type', () => {
  for (const type of ['conveyor', 'machine', 'camera', 'product']) {
    let scene = emptyScene()
    const obj = newObject(type, [0, 0], scene)
    scene = addObject(scene, obj)
    scene = patchObject(scene, obj.id, { position: [0, 1.25, 0] })
    scene = moveObject(scene, obj.id, [2, 3])
    scene = patchObject(scene, obj.id, { size: [2, 1, 2] })
    scene = rotateObject(scene, obj.id)
    const saved = normalizeScene(JSON.parse(JSON.stringify(scene)))
    assert.deepEqual(saved.objects[0].position, [2, 1.25, 3], type)
  }
})

test('product Y can be set manually and returned to automatic belt placement', () => {
  let scene = belt(emptyScene())
  const item = newObject('bottle', [0, 0], scene)
  scene = addObject(scene, item)
  scene = patchObject(scene, item.id, { position: [0, 1.5, 0] })
  scene = normalizeScene(JSON.parse(JSON.stringify(scene)))
  scene = patchObject(scene, 'conv-1', { position: [0, 0.8, 0] })
  assert.equal(scene.objects[1].position[1], 1.5)
  scene = patchObject(scene, item.id, { options: { manualY: false } })
  assert.equal(scene.objects[1].position[1], 1.2)
  scene = patchObject(scene, item.id, { position: [0, 1.2, 5] })
  assert.equal(scene.objects[1].options.conveyorId, undefined)
  assert.equal(scene.objects[1].position[1], 0.2)
})

test('all built-in and GLB behaviours persist three rotations and the shortcut only changes Y', () => {
  for (const type of ['conveyor', 'machine', 'camera', 'product']) {
    const models = new Map([['glb:test', { type, key: 'glb:test', label: 'Test', size: [1, 1, 1] }]])
    for (const key of [type, 'glb:test']) {
      const obj = newObject(key, [0, 0], emptyScene(), models)
      let scene = addObject(emptyScene(), obj)
      scene = patchObject(scene, obj.id, { rotX: 30, rotY: 300, rotZ: 45 })
      scene = rotateObject(scene, obj.id)
      const saved = normalizeScene(JSON.parse(JSON.stringify(scene))).objects[0]
      assert.deepEqual([saved.rotX, saved.rotY, saved.rotZ], [30, 30, 45])
      assert.deepEqual(modelRotation(saved).toArray(), [Math.PI / 6, Math.PI / 6, Math.PI / 4, 'YZX'])
      assert.equal(saved.options.variant, obj.options.variant)
    }
  }
})

test('older scenes keep their heading and default to zero tilt', () => {
  const [obj] = normalizeScene({ objects: [{ type: 'machine', rotY: 40 }] }).objects
  assert.deepEqual([obj.rotX, obj.rotY, obj.rotZ], [0, 40, 0])
})

test('tilted conveyor seating and travel use the same 3D centreline', () => {
  let scene = patchObject(belt(emptyScene()), 'conv-1', { rotX: 15, rotY: 70, rotZ: 30 })
  const conveyor = scene.objects[0]
  const frame = beltFrame(conveyor, 0.3)
  const point = frame.origin.clone().addScaledVector(frame.dir, 4)
  const at = [point.x, point.z]
  scene = addObject(scene, newObject('product', at, scene))
  const product = scene.objects[1]
  assert.equal(product.options.conveyorId, 'conv-1')
  assert.ok(Math.abs(product.position[1] - point.y) < 1e-9)
  assert.ok(Math.abs(beltOffset(conveyor, at, 0.3) - 4) < 1e-9)
  assert.ok(Math.abs(frame.dir.y - 0.5) < 1e-9)
  assert.equal(attachTarget(patchObject(scene, 'conv-1', { rotZ: 90 }), product), null)
})

test('gizmo arrows and arcs update one axis at a time from the original gesture', async () => {
  const { Matrix4 } = await import('three')
  const { applyHandle } = await import('./editing.js')
  const obj = { ...newObject('camera', [1, 2], emptyScene()), rotX: 10, rotY: 20, rotZ: 30 }
  const scene = addObject(emptyScene(), obj)
  for (const [axis, letter] of ['X', 'Y', 'Z'].entries()) {
    const offset = [0, 0, 0]
    offset[axis] = 0.125
    const translate = new Matrix4().makeTranslation(...offset)
    const moved = applyHandle(scene, obj, { component: 'Arrow', axis }, translate).objects[0]
    assert.deepEqual(moved.position, obj.position.map((v, i) => v + offset[i]))
    const rotation = new Matrix4()[`makeRotation${letter}`](-Math.PI / 4)
    const rotated = applyHandle(scene, obj, { component: 'Rotator', axis }, rotation).objects[0]
    const field = 'rot' + letter
    assert.deepEqual(rotated, { ...obj, [field]: (obj[field] + 315) % 360 })
  }
})

test('gizmo moves carry attached products and allow manual elevation', async () => {
  const { Matrix4 } = await import('three')
  const { applyHandle } = await import('./editing.js')
  const scene = belt(emptyScene())
  const base = addObject(scene, newObject('bottle', [0, 0], scene))
  const moved = applyHandle(base, base.objects[0], { component: 'Arrow', axis: 0 }, new Matrix4().makeTranslation(4.25, 0, 0))
  assert.equal(moved.objects[1].position[0], 4.25)
  const elevated = applyHandle(moved, moved.objects[1], { component: 'Arrow', axis: 1 }, new Matrix4().makeTranslation(0, 1, 0))
  assert.equal(elevated.objects[1].options.manualY, true)
  assert.equal(elevated.objects[1].position[1], 1.6)
})

test('removing a product or belt clears it from machine workflows', () => {
  let scene = belt(emptyScene())
  scene = addObject(scene, { ...newObject('product', [0, 0], scene), id: 'product-1' })
  const workflow = { enabled: true, productId: 'product-1', conveyorId: 'conv-1' }
  scene = addObject(scene, { ...newObject('machine', [3, 0], scene), id: 'm-1', options: { workflow } })
  const machine = (s) => s.objects.find((o) => o.id === 'm-1')

  const noProduct = removeObject(scene, 'product-1')
  assert.equal(machine(noProduct).options.workflow.productId, undefined)
  assert.equal(machine(noProduct).options.workflow.conveyorId, 'conv-1')

  const noBelt = removeObject(scene, 'conv-1')
  assert.equal(machine(noBelt).options.workflow.conveyorId, undefined)
  assert.equal(machine(noBelt).options.workflow.productId, 'product-1')
  assert.deepEqual(machine(noBelt).position, machine(scene).position)
})

test('a turned product takes up its width along the belt', () => {
  const size = [0.3, 0.3, 0.8]
  assert.ok(Math.abs(lengthAlongBelt({ size }) - 0.3) < 1e-9)
  assert.ok(Math.abs(lengthAlongBelt({ size, rotY: 90 }) - 0.8) < 1e-9)
})

const conveyorAt = (scene, id, x, z = 0, variant) => {
  const obj = { ...newObject(variant ?? 'conveyor', [x, z], scene), id }
  return addObject(scene, variant ? obj : { ...obj, size: [2, 0.4, 1] })
}
const links = (scene, id) => scene.objects.find((o) => o.id === id).options.links

test('new shapes are conveyors with their own sizes and settings', () => {
  for (const key of ['curve', 'tee', 'cross', 'splitter', 'joiner']) {
    const obj = newObject(key, [0, 0], emptyScene())
    assert.equal(obj.type, 'conveyor')
    assert.equal(obj.options.variant, key)
    assert.deepEqual(obj.size, [2, 0.4, 1])
    assert.equal(obj.options.speed.mode, 'fixed')
  }
})

test('a belt added against another is joined to it, and removing it clears the join', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 'a', 0), 'b', 2)
  assert.deepEqual(links(scene, 'a'), { out: { id: 'b', port: 'in' } })
  assert.equal(links(removeObject(scene, 'b'), 'a'), undefined)
})

test('a belt added near an end snaps onto it', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 'a', 0), 'b', 2.25)
  assert.equal(scene.objects[1].position[0], 2)
  assert.ok(links(scene, 'a'))
})

test('dragging a belt away unjoins it and dragging it back joins it again', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 'a', 0), 'b', 2)
  const away = moveObject(scene, 'b', [2.5, 0])
  assert.equal(away.objects[1].position[0], 2.5)
  assert.equal(links(away, 'a'), undefined)
  assert.ok(links(moveObject(away, 'b', [2, 0]), 'a'))
})

test('a belt placed on a splitter lane takes the lane width', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 's', 0, 0, 'splitter'), 'l', 2, 0)
  assert.equal(scene.objects[1].size[2], 0.5)
  assert.equal(Math.abs(scene.objects[1].position[2]), 0.25)
  assert.ok(links(scene, 's'))
})

test('turning or resizing a joined belt keeps only the joins that still fit', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 'a', 0), 'b', 2)
  assert.equal(links(rotateObject(scene, 'b'), 'a'), undefined)
  assert.equal(links(patchObject(scene, 'b', { size: [3, 0.4, 1] }), 'a'), undefined)
})

test('a duplicate of a joined belt carries no join of its own', () => {
  const scene = conveyorAt(conveyorAt(emptyScene(), 'a', 0), 'b', 2)
  const copy = duplicateObject(scene, 'a').objects[2]
  assert.equal(copy.options.links, undefined)
})

test('a product attaches to a bend along its curve, not its square', () => {
  const scene = conveyorAt(emptyScene(), 'c', 0, 0, 'curve')
  const onArc = newObject('product', [-0.29, -0.29], scene)
  const offArc = newObject('product', [0.8, 0.8], scene)
  assert.equal(attachTarget(scene, onArc), 'c')
  assert.equal(attachTarget(scene, offArc), null)
})

const block = { id: 'kpi-a', label: 'Made', labelEn: '', binding: { table: 't', value_col: 'v' } }

test('a scene keeps its own block strip when it is loaded and edited', () => {
  const loaded = normalizeScene({ version: 1, objects: [], kpis: [block] })
  assert.deepEqual(loaded.kpis, [block])
  const edited = removeObject(moveObject(belt(loaded), 'conv-1', [1, 1]), 'conv-1')
  assert.deepEqual(edited.kpis, [block])
})

test('loading repairs a block that has no id and drops junk', () => {
  const [repaired, ...rest] = normalizeScene({ objects: [], kpis: [{ label: 'x' }, 7] }).kpis
  assert.equal(rest.length, 0)
  assert.ok(repaired.id)
})

test('a scene with no blocks carries no strip key, before and after the last one is removed', () => {
  const plain = emptyScene()
  assert.equal('kpis' in normalizeScene({ objects: [], kpis: [] }), false)
  assert.deepEqual(setKpis(plain, [block]).kpis, [block])
  assert.deepEqual(setKpis(setKpis(plain, [block]), []), plain)
  assert.equal('kpis' in plain, false)
})
