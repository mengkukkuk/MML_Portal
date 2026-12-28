import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Box3, Vector3 } from 'three'
import { createMotion } from './glbMotion.js'
import { LocalLoader } from './localLoader.js'
import { modelLibrary } from './modelLibrary.js'
import { productModels } from './productTypes.js'

globalThis.self ??= globalThis
const root = new URL('../../../public/digital-twin/', import.meta.url)
const { categories, warnings } = modelLibrary(JSON.parse(await readFile(new URL('models.json', root), 'utf8')))
const line = categories.find((c) => c.title === 'Cigarette line')
const products = categories.find((c) => c.title === 'Cigarette products')
const listed = [...line.tiles, ...products.tiles]

async function load(key) {
  const bytes = await readFile(new URL(listed.find((m) => m.key === key).file, root))
  return new LocalLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}
const pose = (scene) => {
  const out = []
  scene.traverse((n) => out.push(...n.position, ...n.scale))
  return out
}

test('the cigarette line lists its machines and products at the proportions they were drawn in', async () => {
  assert.deepEqual(warnings, [])
  assert.deepEqual(line.tiles.map((m) => m.key), ['glb:cig-maker', 'glb:cig-packer', 'glb:cig-wrapper'])
  assert.deepEqual([...productModels(categories).keys()].filter((k) => k.startsWith('glb:cig-')), ['glb:cig-pack-stamped', 'glb:cig-carton-wrapped'])
  for (const { key, size } of listed) {
    const drawn = new Box3().setFromObject((await load(key)).scene, true).getSize(new Vector3()).toArray()
    drawn.forEach((n, i) => assert.ok(Math.abs(n - size[i]) < 0.002, `${key} axis ${i}`))
  }
})

for (const [key, finished] of [['glb:cig-packer', 'Pack_out'], ['glb:cig-wrapper', 'Carton_out']]) {
  test(`${key} hands its finished product to the belt as each cycle starts, then makes another`, async () => {
    const gltf = await load(key)
    const { scene } = gltf
    const node = scene.getObjectByName(finished)
    const atExit = () => node.scale.x > 0.99 && Math.abs(node.position.x - home) < 0.001
    const home = node.position.x
    const rest = pose(scene)
    const motion = createMotion(scene, gltf, [{ target: '0:Entire model', type: 'play', clip: 0, workflow: true, value: 1 }])
    const releases = { count: 0 }
    motion.step(0.02, null, 0, null, releases)
    assert.ok(atExit())
    releases.count = 1
    motion.step(0.02, null, 0, null, releases)
    assert.ok(!atExit(), 'the product on the belt has taken its place')
    for (let t = 0; t < gltf.animations[0].duration + 0.1; t += 0.02) motion.step(0.02, null, 0, null, releases)
    assert.ok(atExit())
    pose(scene).forEach((n, i) => assert.ok(Math.abs(n - rest[i]) < 1e-3, 'back in the rest pose'))
  })
}
