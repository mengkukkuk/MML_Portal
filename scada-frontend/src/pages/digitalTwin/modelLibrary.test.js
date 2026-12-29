import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, Vector3 } from 'three'
import { fitScene } from './fitScene.js'
import { LocalLoader } from './localLoader.js'
import { groupTiles, modelLibrary } from './modelLibrary.js'
import { addObject, emptyScene, newObject, normalizeScene, TYPES, VARIANTS } from './twinDoc.js'

const entry = { id: 'robot', file: 'robot/arm.glb', name: 'Arm', size: [1, 2, 3] }

test('custom categories and existing categories preserve all built-ins', () => {
  const { categories, models, warnings } = modelLibrary({ categories: [
    { name: 'Machine', type: 'machine', models: [entry] },
    { name: 'Warehouse', type: 'machine', models: [{ ...entry, id: 'second' }] },
  ] })
  assert.deepEqual(warnings, [])
  assert.equal(categories.length, 7)
  const keys = categories.flatMap(c => c.tiles.map(t => t.key))
  for (const key of [...TYPES, ...VARIANTS.map(v => v.key), ...models.keys()]) assert.ok(keys.includes(key))
  assert.equal(categories.find(c => c.title === 'Machine').tiles.at(-1).key, 'glb:robot')
})

test('product designs are listed by production line, ungrouped and uploaded ones first', () => {
  const { categories } = modelLibrary({ categories: [{ name: 'Product', type: 'product', models: [entry] }] })
  const groups = groupTiles(categories.find(c => c.title === 'Product').tiles)
  assert.deepEqual(groups.map(g => [g.name, g.tiles.map(t => t.key)]), [
    ['', ['product', 'carton', 'glb:robot']],
    ['Beverage', ['bottle', 'can', 'glass']],
    ['Cigarette', ['cig-stick', 'cig-pack', 'cig-carton']],
    ['Printing', ['paper-sheet', 'paper-stack', 'paper-reel']],
    ['Pharmaceutical', ['tablet', 'blister', 'medicine-box']],
  ])
})

test('an arbitrary category label uses a supported behaviour and can start empty', () => {
  const group = { name: 'other', type: 'machine', models: [] }
  const empty = modelLibrary({ categories: [group] })
  assert.equal(empty.categories.at(-1).title, 'other')
  const library = modelLibrary({ categories: [{ ...group, models: [entry] }] })
  assert.equal(library.categories.at(-1).tiles[0].type, 'machine')
  assert.equal(modelLibrary({ categories: [{ ...group, type: 'other' }] }).warnings.length, 1)
})

test('invalid paths, types, duplicate IDs and sizes leave valid designs usable', () => {
  const bad = ['../arm.glb', '/arm.glb', 'https://host/a.glb', 'a.gltf', '%2e%2e/a.glb']
  const { models, warnings } = modelLibrary({ categories: [
    { name: 'Tools', type: 'unknown', models: [entry] },
    { name: 'Tools', type: 'machine', models: [
      ...bad.map(file => ({ ...entry, file })), { ...entry, size: [0, 2, 3] }, entry, entry,
    ] },
  ] })
  assert.equal(warnings.length, bad.length + 3)
  assert.equal(models.get('glb:robot').file, entry.file)
  assert.equal(modelLibrary(null).categories.length, 6)
})

test('every behaviour saves the stable ID and dimensions while keeping its native options', () => {
  for (const type of TYPES) {
    const { models } = modelLibrary({ categories: [{ name: 'Custom', type, models: [entry] }] })
    const scene = emptyScene()
    const obj = newObject('glb:robot', [2, 3], scene, models)
    assert.equal(obj.type, type)
    assert.deepEqual(obj.size, entry.size)
    assert.deepEqual(obj.position, [2, 1, 3])
    const saved = JSON.stringify(addObject(scene, obj))
    assert.ok(!saved.includes(entry.file))
    const restored = normalizeScene(JSON.parse(saved)).objects[0]
    assert.equal(restored.options.variant, 'glb:robot')
    assert.deepEqual(restored.options.speed, newObject(type, [2, 3], scene).options.speed)
  }
})

test('real pallet GLB loads as independent centred instances with normalized dimensions', async () => {
  const bytes = await readFile(new URL('../../../public/digital-twin/warehouse/wood-pallet.glb', import.meta.url))
  const loader = new LocalLoader()
  const { scene } = await loader.read('data:model/gltf-binary;base64,' + bytes.toString('base64'))
  const first = fitScene(scene)
  const second = fitScene(scene)
  first.position.x = 9
  const box = new Box3().setFromObject(second, true)
  assert.ok(box.getCenter(new Vector3()).length() < 1e-6)
  assert.ok(box.getSize(new Vector3()).distanceTo(new Vector3(1, 1, 1)) < 1e-6)
  await assert.rejects(loader.read('data:text/html,missing'), /binary GLB/)
})

test('uploaded models may come from the browser cache, built-in ones are checked each time', async () => {
  const real = globalThis.fetch
  const asked = []
  globalThis.fetch = async (url, options) => { asked.push([url, options.cache]); return { ok: false, status: 404 } }
  try {
    for (const file of ['uploads/a.glb', 'other/a.glb']) {
      await assert.rejects(new LocalLoader().read('/digital-twin/' + file))
    }
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual(asked, [['/digital-twin/uploads/a.glb', 'default'], ['/digital-twin/other/a.glb', 'no-cache']])
})
