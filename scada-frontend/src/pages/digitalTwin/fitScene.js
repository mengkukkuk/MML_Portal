import { Box3, Group, Vector3 } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'

// Centre arbitrary authoring origins and normalize each axis before applying the
// object's editable dimensions. Clone nodes per placement, sharing GPU resources.
export function fitScene(scene) {
  const copy = clone(scene)
  const lights = []
  copy.traverse(node => { if (node.isLight) lights.push(node) })
  lights.forEach(light => light.removeFromParent())
  const bounds = new Box3().setFromObject(copy, true)
  const size = bounds.getSize(new Vector3())
  if (!size.toArray().every(n => Number.isFinite(n) && n > 0)) throw new Error('Empty or flat model')
  copy.position.sub(bounds.getCenter(new Vector3()))
  const group = new Group()
  group.scale.set(1 / size.x, 1 / size.y, 1 / size.z)
  group.add(copy)
  return group
}
