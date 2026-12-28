// What the packer and the wrapper put on the belt, from the very parts they are drawn making.
import { Asm, carton, pack } from './kit.mjs'

export function stampedPack() {
  const m = new Asm('Stamped_pack')
  pack(m, 0, 0, 0, 'stamped')
  return { root: m }
}

export function wrappedCarton() {
  const m = new Asm('Wrapped_carton')
  carton(m, 0, 0, 0)
  return { root: m }
}
