/**
 * beltMesh — flat ribbon geometry along a belt's centre line.
 */
import { BufferGeometry, Float32BufferAttribute } from 'three'

/** The left and right edge of the ribbon at each point of the line, with distance travelled. */
function edges(points, width) {
  let travelled = 0
  return points.map((p, i) => {
    const before = points[Math.max(0, i - 1)]
    const after = points[Math.min(points.length - 1, i + 1)]
    const length = Math.hypot(after[0] - before[0], after[1] - before[1]) || 1
    // Left of the direction of travel.
    const nx = ((after[1] - before[1]) / length) * (width / 2)
    const nz = (-(after[0] - before[0]) / length) * (width / 2)
    travelled += Math.hypot(p[0] - before[0], p[1] - before[1])
    return { left: [p[0] + nx, p[1] + nz], right: [p[0] - nx, p[1] - nz], at: travelled }
  })
}

function geometry(positions, uvs) {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  if (uvs) g.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  g.computeVertexNormals()
  return g
}

/** The belt surface at height `y`; `u` counts in units of `period` metres so stripes can scroll. */
export function surfaceGeometry(points, width, y, period) {
  const list = edges(points, width)
  const positions = []
  const uvs = []
  const push = (e, side) => {
    const [x, z] = e[side]
    positions.push(x, y, z)
    uvs.push(e.at / period, side === 'left' ? 1 : 0)
  }
  for (let i = 1; i < list.length; i += 1) {
    const [a, b] = [list[i - 1], list[i]]
    push(a, 'left'); push(a, 'right'); push(b, 'right')
    push(a, 'left'); push(b, 'right'); push(b, 'left')
  }
  return geometry(positions, uvs)
}

/** The frame under the surface: top, both sides and both ends, from `-height/2` to `height/2`. */
export function bodyGeometry(points, width, height) {
  const list = edges(points, width)
  const positions = []
  const top = height / 2
  const v = (e, side, y) => [e[side][0], y, e[side][1]]
  const quad = (a, b, c, d) => positions.push(...a, ...b, ...c, ...a, ...c, ...d)
  for (let i = 1; i < list.length; i += 1) {
    const [a, b] = [list[i - 1], list[i]]
    quad(v(a, 'left', top), v(a, 'right', top), v(b, 'right', top), v(b, 'left', top))
    quad(v(a, 'right', top), v(a, 'right', -top), v(b, 'right', -top), v(b, 'right', top))
    quad(v(a, 'left', top), v(b, 'left', top), v(b, 'left', -top), v(a, 'left', -top))
  }
  const [first, last] = [list[0], list.at(-1)]
  quad(v(first, 'left', top), v(first, 'left', -top), v(first, 'right', -top), v(first, 'right', top))
  quad(v(last, 'left', top), v(last, 'right', top), v(last, 'right', -top), v(last, 'left', -top))
  return geometry(positions)
}
