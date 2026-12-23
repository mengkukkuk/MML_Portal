/**
 * beltPath — the shape of a conveyor piece: its ends and the centre lines products follow.
 *
 * Everything is in the piece's own frame: +X is the direction of travel, Z is across the
 * belt, and a point is [x, z]. `size` is [length, height, width]. A piece is flat in its
 * own frame, so its place in the scene is just its position and rotation.
 *
 * Pure apart from three's maths; exercised by `node --test`.
 */
import { Euler, MathUtils, Vector3 } from 'three'

export const BELT_SHAPES = ['curve', 'tee', 'cross', 'splitter', 'joiner', 'path']
/** Pieces that bend the line without choosing anything: they chain into one run. */
export const PLAIN_SHAPES = ['straight', 'curve', 'path']
export const MAX_POINTS = 100
const CORNER_M = 0.75
const ARC_STEPS = 16

// Y sets the heading, Z inclines the length, X rolls about the local length.
export function modelRotation(obj) {
  return new Euler(MathUtils.degToRad(obj.rotX ?? 0), MathUtils.degToRad(obj.rotY ?? 0),
    MathUtils.degToRad(obj.rotZ ?? 0), 'YZX')
}

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** The drawn points of a `path` belt, or null when they cannot make a line. */
function drawnPoints(obj) {
  const raw = obj.options?.points
  if (!Array.isArray(raw) || !raw.every(isPoint)) return null
  const pts = raw.slice(0, MAX_POINTS).filter((p, i) => i === 0 || distance(raw[i - 1], p) > 1e-6)
  return pts.length > 1 ? pts : null
}

export function shapeOf(obj) {
  const variant = obj.options?.variant
  if (!BELT_SHAPES.includes(variant)) return 'straight'
  return variant === 'path' && !drawnPoints(obj) ? 'straight' : variant
}

const unit = (from, to) => {
  const d = distance(from, to) || 1
  return [(to[0] - from[0]) / d, (to[1] - from[1]) / d]
}

/**
 * The open ends of a piece: `{name, at, dir, width, role}`. `dir` points away from the
 * piece; `role` is which way products go through it ('any' for a junction arm).
 */
export function ports(obj) {
  const [length, , width] = obj.size
  const x = length / 2
  const turn = obj.options?.mirror ? 1 : -1
  const end = (name, at, dir, role, w = width) => ({ name, at, dir, width: w, role })
  switch (shapeOf(obj)) {
    case 'curve':
      return [end('in', [-x, 0], [-1, 0], 'in'), end('out', [0, turn * x], [0, turn], 'out')]
    case 'tee':
      return [end('west', [-x, 0], [-1, 0], 'any'), end('east', [x, 0], [1, 0], 'any'),
        end('side', [0, turn * x], [0, turn], 'any')]
    case 'cross':
      return [end('west', [-x, 0], [-1, 0], 'any'), end('east', [x, 0], [1, 0], 'any'),
        end('north', [0, -x], [0, -1], 'any'), end('south', [0, x], [0, 1], 'any')]
    case 'splitter':
      return [end('in', [-x, 0], [-1, 0], 'in'),
        end('left', [x, -width / 4], [1, 0], 'out', width / 2), end('right', [x, width / 4], [1, 0], 'out', width / 2)]
    case 'joiner':
      return [end('left', [-x, -width / 4], [-1, 0], 'in', width / 2), end('right', [-x, width / 4], [-1, 0], 'in', width / 2),
        end('out', [x, 0], [1, 0], 'out')]
    case 'path': {
      const pts = drawnPoints(obj)
      return [end('in', pts[0], unit(pts[1], pts[0]), 'in'), end('out', pts.at(-1), unit(pts.at(-2), pts.at(-1)), 'out')]
    }
    default:
      return [end('in', [-x, 0], [-1, 0], 'in'), end('out', [x, 0], [1, 0], 'out')]
  }
}

/** A quadratic curve from `a` to `b` that leaves and arrives along the lines through `corner`. */
function bend(a, corner, b) {
  return Array.from({ length: ARC_STEPS + 1 }, (_, i) => {
    const t = i / ARC_STEPS
    const u = 1 - t
    return [u * u * a[0] + 2 * u * t * corner[0] + t * t * b[0], u * u * a[1] + 2 * u * t * corner[1] + t * t * b[1]]
  })
}

/** Round each corner of a line, using at most half of either segment beside it. */
export function roundCorners(points, radius = CORNER_M) {
  const out = [points[0]]
  for (let i = 1; i < points.length - 1; i += 1) {
    const [a, c, b] = [points[i - 1], points[i], points[i + 1]]
    const r = Math.min(radius, distance(a, c) / 2, distance(c, b) / 2)
    const before = unit(c, a)
    const after = unit(c, b)
    // Straight through (or doubling back) has no corner to round.
    if (Math.abs(before[0] * after[1] - before[1] * after[0]) < 1e-6) out.push(c)
    else out.push(...bend([c[0] + before[0] * r, c[1] + before[1] * r], c, [c[0] + after[0] * r, c[1] + after[1] * r]))
  }
  out.push(points.at(-1))
  return out.filter((p, i) => i === 0 || distance(out[i - 1], p) > 1e-6)
}

/** Centre lines through a piece, keyed 'entry>exit' by port name. */
export function routes(obj) {
  const list = ports(obj)
  const at = Object.fromEntries(list.map((p) => [p.name, p.at]))
  const [length, , width] = obj.size
  const x = length / 2
  const lane = width / 4
  switch (shapeOf(obj)) {
    case 'curve': {
      const turn = obj.options?.mirror ? 1 : -1
      return {
        'in>out': Array.from({ length: ARC_STEPS + 1 }, (_, i) => {
          const a = (i / ARC_STEPS) * (Math.PI / 2)
          return [-x + x * Math.sin(a), turn * x * (1 - Math.cos(a))]
        }),
      }
    }
    case 'tee':
    case 'cross': {
      const out = {}
      for (const from of list) {
        for (const to of list) {
          if (from === to) continue
          const through = Math.abs(from.at[0] * to.at[1] - from.at[1] * to.at[0]) < 1e-9
          out[`${from.name}>${to.name}`] = through ? [from.at, to.at] : bend(from.at, [0, 0], to.at)
        }
      }
      return out
    }
    case 'splitter': {
      const to = (z) => [at.in, [-length * 0.15, 0], [length * 0.15, z], [x, z]]
      return { 'in>left': to(-lane), 'in>right': to(lane) }
    }
    case 'joiner': {
      const from = (z) => [[-x, z], [-length * 0.15, z], [length * 0.15, 0], at.out]
      return { 'left>out': from(-lane), 'right>out': from(lane) }
    }
    case 'path':
      return { 'in>out': roundCorners(drawnPoints(obj)) }
    default:
      return { 'in>out': [at.in, at.out] }
  }
}

export function pathLength(points) {
  let total = 0
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i])
  return total
}

/** `{x, z, dx, dz}` at `s` metres along the line, held inside its ends. */
export function pointOn(points, s) {
  let left = Math.max(0, s)
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    const d = distance(a, b)
    if (left <= d || i === points.length - 1) {
      const t = d ? Math.min(1, left / d) : 0
      const [dx, dz] = unit(a, b)
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx, dz }
    }
    left -= d
  }
  return { x: points[0][0], z: points[0][1], dx: 1, dz: 0 }
}

/** A point of the piece's own frame as a scene position, `lift` metres above its centre. */
export function worldPoint(obj, [x, z], lift = 0) {
  return new Vector3(x, lift, z).applyEuler(modelRotation(obj)).add(new Vector3(...obj.position))
}
