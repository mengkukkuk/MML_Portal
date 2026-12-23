import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, Mesh, MeshStandardMaterial, Texture, Vector3 } from 'three'
import { LocalLoader } from './localLoader.js'
import { fitScene } from './fitScene.js'
import { components, createMotion, inputValue, mappedValue, newMotion } from './glbMotion.js'
import { bindingKey, collectBindings } from './speed.js'
import { normalizeScene } from './twinDoc.js'
import { createRun, dropMachine, enqueue, stepRun } from './beltItems.js'

const binding = { table: 'device_readings', value_col: 'value_num', filter_col: 'tag', filter_val: 'press', ts_col: 'ts' }
const data = value => new Map([[bindingKey(binding), { value, ts: 1000 }]])
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected)

test('workflow GLB queues one complete clip per belt admission, including releases during loading', async () => {
  const run = createRun()
  const release = { machineId: 'press', machineVariant: 'glb:demo-press', conveyorId: 'belt', entry: 0, len: 0.1 }
  enqueue(run, [release, release, release])
  stepRun(run, 0.1, () => ({ mps: 0, length: 1 }))
  assert.equal(run.clipReleases.size, 0)
  const belt = () => ({ mps: 20, length: 1 })
  stepRun(run, 0.1, belt)
  const { gltf, root, rule } = await press()
  const clip = rule('Entire model', 'play', { workflow: true, binding })
  assert.deepEqual(collectBindings({ objects: [{ options: { animations: [clip] } }] }), [])
  const drive = createMotion(root, gltf, [clip])
  const head = root.getObjectByName('Press_head')
  let contacts = 0
  let down = false
  for (let i = 0; i < 850; i++) {
    stepRun(run, 0.01, belt)
    drive.step(0.01, data(0), i * 10, null, run.clipReleases.get('press'))
    if (head.position.y < 0.8 && !down) contacts++
    down = head.position.y < 0.8
  }
  assert.equal(run.items.length, 0)
  assert.equal(contacts, 3)
  near(head.position.y, 1.22)
  drive.dispose()
})

test('workflow clip stays idle, previews once, and drops pending plays on a source change', async () => {
  const { gltf, root, rule } = await press()
  const drive = createMotion(root, gltf, [rule('Entire model', 'play', { workflow: true })])
  const head = root.getObjectByName('Press_head')
  const frame = (dt, test, releases) => drive.step(dt, data(1), 0, test, releases)
  frame(0.8)
  near(head.position.y, 1.22)
  const preview = { index: 0 }
  frame(0.8, preview)
  near(head.position.y, 0.795)
  frame(1.3, preview)
  frame(0.8, preview)
  near(head.position.y, 1.22)
  const run = createRun()
  run.clipReleases.set('press', { count: 2 })
  frame(0.8, null, run.clipReleases.get('press'))
  near(head.position.y, 0.795)
  dropMachine(run, 'press')
  frame(0.8, null, run.clipReleases.get('press'))
  near(head.position.y, 1.22)
  frame(0.8, null, { count: 1 })
  near(head.position.y, 0.795)
  drive.dispose()
})
async function press({ noClips = false } = {}) {
  const bytes = await readFile(new URL('../../../public/digital-twin/examples/demo-press.glb', import.meta.url))
  if (noClips) {
    // Keep the binary geometry and the chunk offsets unchanged.
    const json = bytes.subarray(20, 20 + bytes.readUInt32LE(12))
    const model = JSON.parse(json.toString())
    delete model.animations
    json.fill(32)
    json.write(JSON.stringify(model))
  }
  const gltf = await new LocalLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  const fitted = fitScene(gltf.scene)
  fitted.scale.multiply(new Vector3(2.4, 2.43, 1.2))
  const root = fitted.children[0]
  const rows = components(root)
  function rule(name, type, changes) {
    return { ...newMotion(rows.find(r => r.name === name).key, type), ...changes }
  }
  return { gltf, root, rule, rows }
}

test('clipless workflow press previews one downward stroke, holds, and returns without drift', async () => {
  const { root, gltf, rule } = await press({ noClips: true })
  assert.equal(gltf.animations.length, 0)
  const piston = root.getObjectByName('Press_head')
  const home = piston.position.y
  const move = rule('Press_head', 'move', {
    workflow: true, to: -0.425, delay: 0.25, travel: 0.5, hold: 0.25, binding,
  })
  const drive = createMotion(root, gltf, [move])
  const preview = { index: 0 }
  const step = dt => drive.step(dt, data(1), 0, preview)
  drive.step(0.75, data(1), 0)
  near(piston.position.y, home)
  step(0.25)
  near(piston.position.y, home)
  step(0.25)
  near(piston.position.y, home - 0.2125)
  step(0.25)
  near(piston.position.y, home - 0.425)
  step(0.25)
  near(piston.position.y, home - 0.425)
  step(0.25)
  near(piston.position.y, home - 0.2125)
  step(0.25)
  step(0.75)
  near(piston.position.y, home)
  drive.dispose()
})

test('clipless component cycles queue at belt release and stay synchronized across different durations', async () => {
  const { root, gltf, rule } = await press({ noClips: true })
  const run = createRun()
  const release = { machineId: 'press', machineVariant: 'glb:demo-press', conveyorId: 'belt', entry: 0, len: 0.1 }
  enqueue(run, [release, release, release])
  const drive = createMotion(root, gltf, [
    rule('Press_head', 'move', { workflow: true, to: -0.425 }),
    rule('Status_lamp', 'glow', { workflow: true, travel: 0.25 }),
    rule('Flywheel', 'rotate', { workflow: true, axis: 'z' }),
  ])
  const piston = root.getObjectByName('Press_head')
  const wheel = root.getObjectByName('Flywheel')
  const lamp = root.getObjectByName('Status_lamp')
  function step(mps) {
    stepRun(run, 0.05, () => ({ mps, length: 1 }))
    drive.step(0.05, null, 0, null, run.clipReleases.get('press'))
  }
  step(0)
  near(piston.position.y, 1.22)
  for (let cycle = 0; cycle < 3; cycle++) {
    for (let i = 1; i <= 24; i++) {
      step(20)
      assert.equal(lamp.material.emissive.getHex() !== 0, i < 5)
      if (i === 12) {
        near(piston.position.y, 0.795)
        near(wheel.rotation.z, Math.PI / 2)
      }
    }
    near(piston.position.y, 1.22)
    near(wheel.rotation.z, 0)
  }
  step(20)
  near(piston.position.y, 1.22)
  enqueue(run, [release, release])
  step(20)
  step(20)
  assert.ok(piston.position.y < 1.22)
  dropMachine(run, 'press')
  step(20)
  near(piston.position.y, 1.22)
  drive.dispose()
})

test('sample GLB hierarchy and clip survive a scene save and a fresh load', async () => {
  const { rows, rule, gltf } = await press()
  assert.ok(rows.length > 35)
  assert.equal(gltf.animations[0].name, 'Press_cycle')
  const animations = [rule('Entire model', 'play', { binding }), rule('Status_lamp', 'glow', { binding })]
  const doc = normalizeScene(JSON.parse(JSON.stringify({ objects: [{ id: 'demo', type: 'machine',
    size: [2.4, 2.43, 1.2], options: { variant: 'glb:demo-press', animations } }] })))
  assert.deepEqual(collectBindings(doc), [binding])
  const fresh = await press()
  const drive = createMotion(fresh.root, fresh.gltf, doc.objects[0].options.animations)
  const head = fresh.root.getObjectByName('Press_head')
  const lamp = fresh.root.getObjectByName('Status_lamp')
  assert.equal(drive.missing.size, 0)
  drive.step(0.8, data(1), 1000)
  near(head.position.y, 0.795)
  assert.equal(lamp.material.emissive.getHexString(), '16ed94')
  drive.step(1, data(0), 1000)
  near(head.position.y, 0.795)
  assert.equal(lamp.material.emissive.getHex(), 0)
  drive.dispose()
  near(head.position.y, 1.22)
})

test('branch clip only drives that assembly, with progress, preview and pivot controls', async () => {
  const { root, gltf, rule } = await press()
  const drive = createMotion(root, gltf, [rule('Press_head', 'scrub', { value: 0.4 }), rule('Flywheel', 'rotate',
    { axis: 'z', pivot: [1, 0, 0] })])
  const head = root.getObjectByName('Press_head')
  const wheel = root.getObjectByName('Flywheel')
  drive.step(1, null, 0)
  near(head.position.y, 0.795)
  near(wheel.rotation.z, 0)
  drive.step(1, null, 0, { index: 1, value: 1 })
  near(wheel.position.x, 1.97)
  near(wheel.position.y, 0.12)
  drive.step(1, null, 0, { index: 0, value: 0 })
  near(head.position.y, 1.22)
  near(wheel.position.x, 0.97)
  drive.dispose()
})

test('motion, RPM, scale and visibility are independent, clamped and do not drift', async () => {
  const { root, gltf, rule } = await press()
  const drive = createMotion(root, gltf, [
    rule('Press_head', 'move', { binding, to: -0.425 }),
    rule('Flywheel', 'spin', { binding }),
    rule('Press_head', 'scale', { binding }),
    rule('Workpiece', 'visible', { binding, invert: true }),
  ])
  for (let i = 0; i < 25; i++) drive.step(0.01, data(1), 2000)
  const head = root.getObjectByName('Press_head')
  near(head.position.y, 0.795)
  near(head.scale.x, 2)
  near(root.getObjectByName('Flywheel').rotation.z, Math.PI / 2)
  assert.equal(root.getObjectByName('Workpiece').visible, false)
  drive.step(1, data(-1), 3000)
  near(head.position.y, 1.22)
  assert.equal(root.getObjectByName('Workpiece').visible, true)
  drive.dispose()
})

test('repeated and unnamed nodes stay distinct and materials and UV offsets stay local', () => {
  const root = new Group()
  const base = new MeshStandardMaterial({ map: new Texture() })
  const part = new Mesh(undefined, base)
  root.add(part, part.clone(), new Group())
  const rows = components(root)
  assert.equal(new Set(rows.map(r => r.key)).size, 4)
  const target = rows[1].key
  const drive = createMotion(root, {}, [
    { ...newMotion(target, 'scroll'), value: 1 },
    { ...newMotion(target, 'color'), value: 1 },
    newMotion(target, 'color'),
    newMotion('missing', 'spin'),
  ])
  assert.ok(drive.missing.has(3))
  drive.step(0.25, null, 0)
  near(part.material.map.offset.x, 0.25)
  assert.equal(part.material.color.getHexString(), '16ed94')
  assert.equal(root.children[1].material, base)
  near(base.map.offset.x, 0)
  assert.equal(base.color.getHex(), 0xffffff)
  drive.dispose()
  assert.equal(part.material, base)
})

test('old values remain valid by default, invalid and expired readings are unavailable', () => {
  const a = { ...newMotion('key', 'move'), binding, from: 1, to: -1 }
  assert.equal(inputValue(a, data(3), 90000), 3)
  assert.equal(inputValue(a, data(null), 1000), null)
  assert.equal(inputValue({ ...a, timeout: 5 }, data(3), 90000), null)
  assert.equal(mappedValue(a, null), null)
  assert.equal(mappedValue(a, 3), -1)
  assert.equal(mappedValue(a, 0.5), 0)
})

test('two presses sharing one GLB can run different cycles and reset independently', async () => {
  const { gltf, root, rule } = await press()
  const other = fitScene(gltf.scene).children[0]
  const first = createMotion(root, gltf, [rule('Entire model', 'play', { once: true, binding })])
  const second = createMotion(other, gltf, [rule('Press_head', 'scrub', { value: 0.4 })])
  const y = model => model.getObjectByName('Press_head').position.y
  first.step(2.1, data(1), 0)
  first.step(0.8, data(1), 0)
  second.step(0, new Map(), 0)
  near(y(root), 1.22)
  near(y(other), 0.795)
  first.step(0.1, data(0), 0)
  first.step(0.8, data(1), 0)
  near(y(root), 0.795)
  first.dispose()
  near(y(root), 1.22)
  near(y(other), 0.795)
  second.dispose()
})
