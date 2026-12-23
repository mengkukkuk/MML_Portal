/**
 * drawBelt — turns corners clicked on the floor into one `path` conveyor.
 *
 * Pure; exercised by `node --test`.
 */
import { pathLength, roundCorners } from './beltPath.js'
import { linkIn, linkOut, network } from './beltLinks.js'
import { newObject, snapPoint } from './twinDoc.js'

const PORT_REACH_M = 0.45
const LEAD_M = 0.5 // straight run off an end before the first turn
const STRAIGHT_ON = Math.cos((10 * Math.PI) / 180)
const HEIGHT_M = 0.4

/** A clicked floor point: on a free belt end if one is near, else on the grid. */
export function snapDrawPoint(scene, point) {
  const net = network(scene)
  let best = null
  for (const [id, ends] of net.ends) {
    for (const end of ends) {
      if (linkIn(net, id, end.name) || linkOut(net, id, end.name)) continue
      const d = Math.hypot(end.at.x - point[0], end.at.z - point[1])
      if (d <= PORT_REACH_M && (!best || d < best.d)) best = { d, end }
    }
  }
  if (!best) return { at: snapPoint(point), port: null }
  const { at, dir, role, width } = best.end
  const round = (v) => Math.round(v * 1e4) / 1e4
  return { at: [round(at.x), round(at.z)], port: { dir: [dir.x, dir.z], role, width, y: at.y } }
}

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
const heading = (a, b) => {
  const d = distance(a, b) || 1
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
}

/**
 * The belt to add for these clicks (`snapDrawPoint` results, in order), or null when
 * they make no line. Drawing towards an exit, or away from an entry, is turned round.
 */
export function drawnBelt(scene, clicks) {
  let list = clicks.filter((c, i) => i === 0 || distance(clicks[i - 1].at, c.at) > 0.2)
  if (list.length < 2) return null
  const backwards = list[0].port?.role === 'in' || list.at(-1).port?.role === 'out'
  if (backwards) list = [...list].reverse()

  const points = list.map((c) => c.at)
  // Leave (or arrive at) an end in line with it, or the two would not join.
  const [first, last] = [list[0], list.at(-1)]
  const off = (dir, from, to) => {
    const way = heading(from, to)
    return way[0] * dir[0] + way[1] * dir[1] < STRAIGHT_ON
  }
  const lead = (at, dir) => [at[0] + dir[0] * LEAD_M, at[1] + dir[1] * LEAD_M]
  if (first.port && off(first.port.dir, points[0], points[1])) points.splice(1, 0, lead(points[0], first.port.dir))
  // The last end's direction points out of its piece, towards where the belt comes from.
  if (last.port && off(last.port.dir, points.at(-1), points.at(-2))) points.splice(-1, 0, lead(points.at(-1), last.port.dir))

  const xs = points.map((p) => p[0])
  const zs = points.map((p) => p[1])
  const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]
  const round = (v) => Math.round(v * 1e4) / 1e4
  const relative = points.map((p) => [round(p[0] - centre[0]), round(p[1] - centre[1])])

  const belt = newObject('conveyor', centre, scene)
  const port = first.port ?? last.port
  return {
    ...belt,
    label: `Drawn belt ${belt.id.split('-').pop()}`,
    position: [centre[0], (port?.y ?? HEIGHT_M) - HEIGHT_M / 2, centre[1]],
    size: [round(pathLength(roundCorners(relative))), HEIGHT_M, port?.width ?? 1],
    options: { ...belt.options, variant: 'path', points: relative },
  }
}
