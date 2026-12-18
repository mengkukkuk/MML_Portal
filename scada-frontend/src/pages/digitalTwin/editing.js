import { GRID, moveObject } from './twinDoc.js'

/** Move an object by whole grid steps (arrow keys): dx/dz are step counts. */
export function nudgeObject(scene, id, dx, dz, grid = GRID) {
  const o = scene.objects.find((x) => x.id === id)
  if (!o) return scene
  return moveObject(scene, id, [o.position[0] + dx * grid, o.position[2] + dz * grid], grid)
}
