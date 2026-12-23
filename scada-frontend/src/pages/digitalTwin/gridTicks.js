import { Vector3 } from 'three'

export const GRID_METRES = 200
export const MAJOR_METRES = 5
const limit = GRID_METRES / 2

// Coordinates stay in world metres. Move the two rulers to a nearby major
// intersection when the view is panned away from the origin.
export function gridTicks(camera, width, height) {
  const direction = camera.getWorldDirection(new Vector3())
  if (direction.y >= 0 || camera.position.y <= 0 || !width || !height) return []
  const distance = -camera.position.y / direction.y
  const focus = direction.multiplyScalar(distance).add(camera.position)
  const pxPerMetre = height * camera.projectionMatrix.elements[5] / (2 * distance)
  const step = [1, MAJOR_METRES, 10, 20, 50, 100].find(n => n * pxPerMetre >= 64) ?? 100
  const spacing = step === 1 ? 1 : MAJOR_METRES
  const snap = value => Math.max(-limit, Math.min(limit, Math.round(value / spacing) * spacing))
  const x0 = snap(focus.x)
  const z0 = snap(focus.z)
  const ticks = []
  const p = new Vector3()
  function add(x, z, label, axis) {
    p.set(x, 0, z).project(camera)
    if (Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return
    const left = (p.x + 1) * width / 2
    const top = (1 - p.y) * height / 2
    if (left < 26 || left > width - 26 || top < 12 || top > height - 12) return
    if (ticks.some(t => Math.abs(t.left - left) < 52 && Math.abs(t.top - top) < 26)) return
    ticks.push({ x, z, label, axis, left, top })
  }
  if (x0 === 0 && z0 === 0) add(0, 0, '0', '')
  // Prefer ticks near the focus when perspective squeezes distant labels.
  for (let offset = 0; offset <= GRID_METRES; offset += step) {
    for (const delta of offset ? [-offset, offset] : [0]) {
      const x = Math.round(x0 / step) * step + delta
      const z = Math.round(z0 / step) * step + delta
      if (Math.abs(x) <= limit) add(x, z0, 'X ' + x, 'x')
      if (Math.abs(z) <= limit) add(x0, z, 'Z ' + z, 'z')
    }
  }
  return ticks
}
