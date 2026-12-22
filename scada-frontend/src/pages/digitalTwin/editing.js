import { GRID, moveObject, moveObjectTo, patchObject } from './twinDoc.js'

/** Move an object by whole grid steps (arrow keys): dx/dz are step counts. */
export function nudgeObject(scene, id, dx, dz, grid = GRID) {
  const o = scene.objects.find((x) => x.id === id)
  if (!o) return scene
  return moveObject(scene, id, [o.position[0] + dx * grid, o.position[2] + dz * grid], grid)
}

// PivotControls supplies a cumulative world delta from pointer-down. Each handle
// changes just one inspector field, even for a model that already has a tilt.
export function applyHandle(scene, obj, { component, axis }, delta) {
  const m = delta.elements
  if (component === 'Arrow') {
    const position = [...obj.position]
    const distance = m[12 + axis]
    if (!Number.isFinite(distance) || Math.abs(distance) < 1e-8) return scene
    position[axis] = Number((position[axis] + distance).toFixed(5))
    return moveObjectTo(scene, obj.id, position)
  }
  const field = ['rotX', 'rotY', 'rotZ'][axis]
  // For an axis rotation, the other two basis vectors contain cos and sin.
  const u = (axis + 1) % 3
  const v = (axis + 2) % 3
  const degrees = Math.atan2(m[4 * u + v], m[4 * u + u]) * 180 / Math.PI
  if (!Number.isFinite(degrees) || Math.abs(degrees) < 1e-8) return scene
  const angle = ((obj[field] ?? 0) + degrees + 360) % 360
  return patchObject(scene, obj.id, { [field]: Number(angle.toFixed(3)) % 360 })
}
