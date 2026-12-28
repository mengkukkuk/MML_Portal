// Builds the cigarette line's machines and products into the model library: node model-src/cigarette/build.mjs
// models.json lists each file with its size in metres; this fails when the two no longer agree.
import { readFileSync, writeFileSync } from 'node:fs'
import { Box3, Vector3 } from 'three'
import { toGlb } from './kit.mjs'
import { LocalLoader } from '../../src/pages/digitalTwin/localLoader.js'
import { cigaretteMaker } from './maker.mjs'
import { cigarettePacker } from './packer.mjs'
import { cartonWrapper } from './wrapper.mjs'
import { stampedPack, wrappedCarton } from './products.mjs'

const library = new URL('../../public/digital-twin/', import.meta.url)
const listed = JSON.parse(readFileSync(new URL('models.json', library), 'utf8')).categories.flatMap(c => c.models)
globalThis.self ??= globalThis

const designs = {
  'cig-maker': cigaretteMaker, 'cig-packer': cigarettePacker, 'cig-wrapper': cartonWrapper,
  'cig-pack-stamped': stampedPack, 'cig-carton-wrapped': wrappedCarton,
}
for (const [id, design] of Object.entries(designs)) {
  const { root, clip } = design()
  const glb = await toGlb(root, clip)
  writeFileSync(new URL(`cigarette/${id}.glb`, library), glb)
  // Read it back the way the twin does.
  const { scene, animations } = await new LocalLoader().parse(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength))
  if (animations[0]?.tracks.length !== clip?.tracks.length) throw new Error(`${id}: the export lost an animation track`)
  const size = new Box3().setFromObject(scene, true).getSize(new Vector3()).toArray().map(n => +n.toFixed(3))
  console.log(id, size, `${Math.round(glb.length / 1024)} KB`)
  const entry = listed.find(m => m.id === id)
  if (JSON.stringify(entry?.size) !== JSON.stringify(size)) {
    console.error(`  models.json has ${JSON.stringify(entry?.size)} for ${id}`)
    process.exitCode = 1
  }
}
