/**
 * resizeModel — changing a model's size by pulling an edge of its box.
 *
 * Everything is worked out in the model's own frame: axis 0 is its length, 1 its height,
 * 2 its width. An edge lies between two sides of the box; the first pull decides which of
 * the two moves, and that side then follows the pointer along its axis.
 *
 * Pure apart from three's maths; exercised by `node --test`.
 */
import { Quaternion, Vector3 } from 'three'
import { modelRotation, routes, shapeOf } from './beltPath.js'
import { beltEntry, patchObject, routePosition } from './twinDoc.js'

export const MIN_SIZE = 0.05
const MAX_SIZE = 100
/** Pixels per metre, relative to the longest axis on screen, below which an axis points at the viewer. */
const END_ON = 0.25

// What pulling a side does: which size it changes, by how much per metre pulled, and
// whether the far side is pinned or the model grows evenly about its centre.
const pinned = (dim) => ({ dim, gain: 1 })
const even = (dim) => ({ dim, gain: 2 })
const both = (rule) => [rule, rule]

/** A counter or message that always turns to face the viewer. */
export const facesViewer = (obj) => ['counter', 'message'].includes(obj.options?.variant)
  && obj.options?.orientation === 'viewer'

const isSeated = (obj) => obj.type === 'product' && !obj.options?.manualY

function beltBox(obj) {
  const [length, height, width] = obj.size
  const [l, h, w] = [length / 2, height / 2, width / 2]
  const turn = obj.options?.mirror ? 1 : -1
  // The [low, high] pair across the belt when one side is the turned-off end.
  const turned = (end, side) => (turn > 0 ? [side, end] : [end, side])
  const box = (x, z, xRules, zRules) => ({
    min: [x[0], -h, z[0]], max: [x[1], h, z[1]], sides: [xRules, both(pinned(1)), zRules],
  })
  switch (shapeOf(obj)) {
    case 'curve':
      return box([-l, w], turned(turn * l, -turn * w), [even(0), even(2)], turned(even(0), even(2)))
    case 'tee':
      return box([-l, l], turned(turn * l, -turn * w), both(pinned(0)), turned(even(0), even(2)))
    case 'cross':
      return box([-l, l], [-l, l], both(pinned(0)), both(pinned(0)))
    case 'path': {
      const points = routes(obj)['in>out']
      const span = (i) => [Math.min(...points.map((p) => p[i])) - w, Math.max(...points.map((p) => p[i])) + w]
      return box(span(0), span(1), both(even(2)), both(even(2)))
    }
    default:
      return box([-l, l], [-w, w], both(pinned(0)), both(even(2)))
  }
}

/** The model's box in its own frame, and what each of its [low, high] sides changes. */
export function resizeBox(obj) {
  if (obj.type === 'conveyor') return beltBox(obj)
  const max = obj.size.map((v) => v / 2)
  const min = max.map((v) => -v)
  // Its depth always points at the viewer, so there is nothing to pull it by.
  if (facesViewer(obj)) return { min, max, sides: [both(even(0)), both(even(1)), [null, null]] }
  const sides = [0, 1, 2].map((i) => both(pinned(i)))
  // What it stands on holds the underside of a seated product.
  if (isSeated(obj)) sides[1] = [null, pinned(1)]
  return { min, max, sides }
}

/** The 12 edges: `sides[axis]` is -1 or 1 for the two sides an edge joins, 0 along it. */
export const EDGES = [0, 1, 2].flatMap((along) => [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => {
  const sides = [a, b]
  sides.splice(along, 0, 0)
  return sides
}))

export function edgeEnds(box, edge) {
  return [-1, 1].map((end) => edge.map((side, i) => ((side || end) < 0 ? box.min[i] : box.max[i])))
}

/** How the model is turned as drawn: a product on a belt also turns with the belt. */
export function drawnRotation(scene, obj) {
  const own = new Quaternion().setFromEuler(modelRotation(obj))
  const belt = obj.type === 'product' && scene.objects.find((o) => o.id === obj.options?.conveyorId)
  if (!belt) return own
  const at = beltEntry(belt, [obj.position[0], obj.position[2]], obj.size[1])
  const { yaw } = routePosition(belt, at.route, at.s, obj.size[1])
  return new Quaternion().setFromEuler(modelRotation(belt))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw)).multiply(own)
}

/**
 * Which axis a pull of [dx, dy] pixels means. `choices` are `{axis, dir}`, `dir` being where
 * one metre along the axis goes on screen. Null when none can be followed.
 */
export function pulledAxis(choices, [dx, dy]) {
  const length = (d) => Math.hypot(d[0], d[1])
  const longest = Math.max(...choices.map((c) => length(c.dir)))
  let best = null
  for (const { axis, dir } of choices) {
    const px = length(dir)
    if (!(px > longest * END_ON)) continue
    const fit = Math.abs(dir[0] * dx + dir[1] * dy) / px / (Math.hypot(dx, dy) || 1)
    // Two axes that run the same way on screen: take the one that shows more.
    if (!best || fit > best.fit + 0.08 || (fit > best.fit - 0.08 && px > best.px)) best = { axis, fit, px }
  }
  return best?.axis ?? null
}

/** Metres along the line from `point` towards unit `dir` where it passes closest to a ray, or null. */
export function alongRay(point, dir, ray) {
  const w = point.clone().sub(ray.origin)
  const b = dir.dot(ray.direction)
  const denom = 1 - b * b
  if (denom < 1e-4) return null
  const s = (b * ray.direction.dot(w) - dir.dot(w)) / denom
  return w.addScaledVector(dir, s).dot(ray.direction) > 0 ? s : null
}

/** Pull side `side` (-1 or 1) of `axis` outwards by `distance` metres, from the scene at pointer-down. */
export function pullSide(scene, obj, rotation, axis, side, distance) {
  const rule = resizeBox(obj).sides[axis][side < 0 ? 0 : 1]
  if (!rule || !Number.isFinite(distance) || Math.abs(distance) < 1e-6) return scene
  const old = obj.size[rule.dim]
  const step = old < 0.5 ? 0.01 : 0.05
  const snapped = Math.round((old + rule.gain * distance) / step) * step
  const value = Number(Math.min(Math.max(MAX_SIZE, old), Math.max(Math.min(MIN_SIZE, old), snapped)).toFixed(3))
  if (value === old) return scene
  const patch = { size: obj.size.map((v, i) => (i === rule.dim ? value : v)) }
  if (rule.gain === 1) {
    const shift = new Vector3().setComponent(axis, (side * (value - old)) / 2).applyQuaternion(rotation)
    patch.position = shift.add(new Vector3(...obj.position)).toArray().map((v) => Number(v.toFixed(5)))
    // A changed Y would mark the height as set by hand; seating works it out instead.
    if (isSeated(obj)) patch.position[1] = obj.position[1]
  }
  return patchObject(scene, obj.id, patch)
}
