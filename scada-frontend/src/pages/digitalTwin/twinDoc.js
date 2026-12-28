/**
 * twinDoc — the 3D scene document and every edit made to it.
 *
 * The scene is the `doc` stored in digi_twin.twin_layouts (validated server-side by
 * digi_twin/layout_doc.py). Y is up, 1 unit = 1 m. Every operation is immutable and
 * returns the same scene object when it changes nothing, so the editor session's
 * "did this edit anything" check stays cheap.
 *
 * Imports are relative: this file is exercised by `node --test`, which cannot
 * resolve the app's `@/` alias.
 */

import { SIGNALS } from './signals.js'
import { MathUtils, Vector3 } from 'three'
import { modelRotation, pathLength, pointOn, routes, shapeOf, worldPoint } from './beltPath.js'
import { joinBelt, matchWidth, snapDelta } from './beltLinks.js'
import { normalizeKpis } from '../monitor/kpiBoxes.js'

export { modelRotation }

export const SCENE_VERSION = 1
export const GRID = 0.5
export const MAX_OBJECTS = 500
export const TYPES = ['conveyor', 'machine', 'camera', 'product']

export const DEFAULT_SIZE = {
  conveyor: [6, 0.4, 1],
  machine: [1.6, 1.6, 1.6],
  camera: [0.5, 1.4, 0.5],
  product: [0.4, 0.3, 0.3],
}

// Phase-1 scenes used other type names; they open as the nearest current type.
const LEGACY_TYPE = { oven: 'machine', vision_station: 'camera', sensor: 'machine' }

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const num = (v, fallback) => (isNum(v) ? v : fallback)

export function emptyScene() {
  return { version: SCENE_VERSION, units: 'm', grid: GRID, objects: [] }
}

export function snapPoint([x, z], grid = GRID) {
  return [Math.round(x / grid) * grid, Math.round(z / grid) * grid]
}

function defaultOptions(type) {
  if (type === 'conveyor') return { speed: { mode: 'fixed', value: 0.5 } }
  if (type === 'product') return { speed: { mode: 'inherit', value: 0 } }
  return {}
}

const LABEL = { conveyor: 'Conveyor', machine: 'Machine', camera: 'Camera', product: 'Product' }

export const VARIANTS = [
  ...SIGNALS,
  { type: 'machine', key: 'control', label: 'Electric control box', size: [1, 1.8, 0.6] },
  { type: 'machine', key: 'filler', label: 'Bottle filler', size: [2, 1.9, 1] },
  { type: 'machine', key: 'packer', label: 'Packing machine', size: [2.4, 1.6, 1.2] },
  { type: 'machine', key: 'palletizer', label: 'Palletizer', size: [2.4, 2, 1.6] },
  { type: 'camera', key: 'horizontal', label: 'Horizontal camera', size: [0.5, 0.85, 0.6] },
  { type: 'conveyor', key: 'curve', label: 'Curve joint', size: [2, 0.4, 1] },
  { type: 'conveyor', key: 'tee', label: '3-way junction', size: [2, 0.4, 1] },
  { type: 'conveyor', key: 'cross', label: '4-way junction', size: [2, 0.4, 1] },
  { type: 'conveyor', key: 'splitter', label: 'Splitter', size: [2, 0.4, 1] },
  { type: 'conveyor', key: 'joiner', label: 'Joiner', size: [2, 0.4, 1] },
  { type: 'product', key: 'bottle', label: 'Bottle', group: 'Beverage', size: [0.16, 0.4, 0.16] },
  { type: 'product', key: 'can', label: 'Can', group: 'Beverage', size: [0.18, 0.28, 0.18] },
  { type: 'product', key: 'glass', label: 'Glass', group: 'Beverage', size: [0.2, 0.25, 0.2] },
  { type: 'product', key: 'carton', label: 'Carton box', size: [0.6, 0.4, 0.45] },
  // Sizes are enlarged to read on a belt, in proportion within a line: a carton is 5 x 2 packs.
  { type: 'product', key: 'cig-stick', label: 'Cigarette stick', group: 'Cigarette', size: [0.3, 0.05, 0.1] },
  { type: 'product', key: 'cig-pack', label: 'Cigarette pack', group: 'Cigarette', holds: '20 sticks', size: [0.2, 0.32, 0.1] },
  { type: 'product', key: 'cig-carton', label: 'Cigarette carton', group: 'Cigarette', holds: '10 packs', size: [1, 0.32, 0.2] },
  { type: 'product', key: 'paper-sheet', label: 'Paper sheet', group: 'Printing', size: [0.6, 0.05, 0.42] },
  { type: 'product', key: 'paper-stack', label: 'Paper stack', group: 'Printing', size: [0.6, 0.25, 0.42] },
  { type: 'product', key: 'paper-reel', label: 'Paper reel', group: 'Printing', size: [0.45, 0.45, 0.6] },
  { type: 'product', key: 'tablet', label: 'Tablet', group: 'Pharmaceutical', size: [0.1, 0.05, 0.1] },
  { type: 'product', key: 'blister', label: 'Blister strip', group: 'Pharmaceutical', holds: '10 tablets', size: [0.55, 0.05, 0.24] },
  { type: 'product', key: 'medicine-box', label: 'Medicine box', group: 'Pharmaceutical', size: [0.6, 0.18, 0.28] },
]

function freeId(type, taken) {
  for (let n = taken.size + 1; ; n += 1) {
    const id = `${type}-${n}`
    if (!taken.has(id)) return id
  }
}

/** A fresh object at floor point [x, z], not yet in the scene (see addObject). */
export function newObject(symbol, [x, z], scene, models) {
  const variant = models?.get(symbol) ?? VARIANTS.find((v) => v.key === symbol)
  const type = variant?.type ?? symbol
  const taken = new Set((scene?.objects ?? []).map((o) => o.id))
  const id = freeId(type, taken)
  const size = [...(variant?.size ?? DEFAULT_SIZE[type])]
  return {
    id,
    type,
    label: `${variant?.label ?? LABEL[type]} ${id.split('-').pop()}`,
    position: [x, size[1] / 2, z],
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    size,
    options: variant ? { ...defaultOptions(type), variant: variant.key } : defaultOptions(type),
  }
}

/** Never throws: a stored scene of any age or shape becomes one the viewer can draw. */
export function normalizeScene(doc) {
  const out = emptyScene()
  const list = Array.isArray(doc?.objects) ? doc.objects : []
  const taken = new Set()
  for (const raw of list) {
    if (out.objects.length >= MAX_OBJECTS) break
    if (!raw || typeof raw !== 'object') continue
    const type = TYPES.includes(raw.type) ? raw.type : (LEGACY_TYPE[raw.type] ?? 'machine')
    let id = typeof raw.id === 'string' && raw.id ? raw.id : freeId(type, taken)
    if (taken.has(id)) id = freeId(type, taken)
    taken.add(id)
    const legacy = !Array.isArray(raw.size)
    const size = legacy ? [...DEFAULT_SIZE[type]] : raw.size.map((v, i) => (isNum(v) && v > 0 ? v : DEFAULT_SIZE[type][i]))
    const pos = Array.isArray(raw.position) ? raw.position : []
    const obj = {
      id,
      type,
      label: typeof raw.label === 'string' ? raw.label : id,
      position: [num(pos[0], 0), num(pos[1], size[1] / 2), num(pos[2], 0)],
      rotX: num(raw.rotX, num(raw.rotation?.[0], 0)),
      rotY: num(raw.rotY, num(raw.rotation?.[1], 0)),
      rotZ: num(raw.rotZ, num(raw.rotation?.[2], 0)),
      size: size.length === 3 ? size : [...DEFAULT_SIZE[type]],
      options: raw.options && typeof raw.options === 'object' ? { ...raw.options } : defaultOptions(type),
    }
    if (typeof raw.color === 'string') obj.color = raw.color
    if (typeof raw.device_code === 'string' && raw.device_code) obj.device_code = raw.device_code
    out.objects.push(obj)
  }
  // The block strip under the scene: this scene's own, never a Monitor drawing's.
  return setKpis(out, normalizeKpis(doc?.kpis))
}

/** The scene with `kpis` as its block strip; an empty strip leaves no key behind. */
export function setKpis(scene, kpis) {
  const { kpis: _previous, ...rest } = scene
  return kpis.length ? { ...rest, kpis } : rest
}

/** How much of a belt's length a product covers, turned the way it rides. */
export function lengthAlongBelt(obj) {
  const rotation = modelRotation(obj)
  return obj.size.reduce((sum, side, i) => sum + side * Math.abs(new Vector3().setComponent(i, 1).applyEuler(rotation).x), 0)
}

// Centreline for the product's centre, in the same orientation as the rendered belt.
export function beltFrame(conveyor, productHeight = 0) {
  const rotation = modelRotation(conveyor)
  const [length, height, width] = conveyor.size
  const dir = new Vector3(1, 0, 0).applyEuler(rotation)
  const up = new Vector3(0, 1, 0).applyEuler(rotation)
  const across = new Vector3(0, 0, 1).applyEuler(rotation)
  const center = new Vector3(...conveyor.position).addScaledVector(up, (height + productHeight) / 2)
  return { center, dir, up, across, length, width, origin: center.clone().addScaledVector(dir, -length / 2) }
}

// Intersect a vertical line through the editor's X/Z point with the tilted surface.
// A vertical surface has no area to drop onto from above.
function project(frame, [x, z]) {
  const { center, up, dir, across } = frame
  if (Math.abs(up.y) < 1e-8) return null
  const delta = new Vector3(x - center.x, 0, z - center.z)
  delta.y = -delta.dot(up) / up.y
  return { along: delta.dot(dir), across: delta.dot(across), y: center.y + delta.y }
}

/** The nearest place to floor point [x, z] on a piece's centre lines. */
function nearestOnRoutes(conveyor, [x, z], productHeight) {
  const lift = (conveyor.size[1] + productHeight) / 2
  let best = null
  for (const [route, points] of Object.entries(routes(conveyor))) {
    let start = 0
    for (let i = 1; i < points.length; i += 1) {
      const a = worldPoint(conveyor, points[i - 1], lift)
      const b = worldPoint(conveyor, points[i], lift)
      const length = pathLength([points[i - 1], points[i]])
      const dx = b.x - a.x
      const dz = b.z - a.z
      const flat = dx * dx + dz * dz
      const t = flat ? MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / flat, 0, 1) : 0
      const across = Math.hypot(x - a.x - t * dx, z - a.z - t * dz)
      if (!best || across < best.across - 1e-9) {
        best = { route, along: start + t * length, across, y: a.y + t * (b.y - a.y) }
      }
      start += length
    }
  }
  return best
}

/** Which way through a piece, and how far along it, a product put down at `point` starts. */
export function beltEntry(conveyor, point, productHeight = 0) {
  if (shapeOf(conveyor) === 'straight') return { route: 'in>out', s: beltOffset(conveyor, point, productHeight) }
  const { route, along } = nearestOnRoutes(conveyor, point, productHeight)
  return { route, s: along }
}

/** Metres along the piece, and the position there, for drawing a product on it. */
export function routePosition(conveyor, route, s, productHeight = 0) {
  const points = routes(conveyor)[route] ?? Object.values(routes(conveyor))[0]
  const at = pointOn(points, s)
  return {
    position: worldPoint(conveyor, [at.x, at.z], (conveyor.size[1] + productHeight) / 2),
    yaw: Math.atan2(-at.dz, at.dx),
  }
}

export function beltOffset(conveyor, point, productHeight = 0) {
  if (shapeOf(conveyor) !== 'straight') return nearestOnRoutes(conveyor, point, productHeight).along
  const frame = beltFrame(conveyor, productHeight)
  const along = project(frame, point)?.along ?? 0
  return MathUtils.clamp(along + frame.length / 2, 0, frame.length)
}

function productProjection(belt, product) {
  const [x, , z] = product.position
  if (shapeOf(belt) !== 'straight') return nearestOnRoutes(belt, [x, z], product.size[1])
  return project(beltFrame(belt, product.size[1]), [x, z])
}

export function attachTarget(scene, product) {
  return scene.objects.find(o => {
    if (o.type !== 'conveyor') return false
    const hit = productProjection(o, product)
    if (shapeOf(o) !== 'straight') return hit.across <= o.size[2] / 2 + 1e-8
    return hit && Math.abs(hit.along) <= o.size[0] / 2 + 1e-8 && Math.abs(hit.across) <= o.size[2] / 2 + 1e-8
  })?.id ?? null
}

// Products follow the supporting surface until the user sets an absolute centre Y.
function seated(scene, product, conveyorId) {
  if (product.options?.manualY) return product.position
  const belt = scene.objects.find((o) => o.id === conveyorId)
  const y = (belt && productProjection(belt, product)?.y) ?? product.size[1] / 2
  return [product.position[0], Number(y.toPrecision(12)), product.position[2]]
}

function withAttachment(scene, product) {
  const target = attachTarget(scene, product)
  const options = { ...product.options }
  if (target) options.conveyorId = target
  else delete options.conveyorId
  return { ...product, options, position: seated(scene, product, target) }
}

function reattachProducts(scene) {
  return {
    ...scene,
    objects: scene.objects.map((o) => (o.type === 'product' ? withAttachment(scene, o) : o)),
  }
}

// --- edits -----------------------------------------------------------------

const indexOf = (scene, id) => scene.objects.findIndex((o) => o.id === id)

const replaceAt = (scene, i, obj) => ({
  ...scene,
  objects: scene.objects.map((o, j) => (j === i ? obj : o)),
})

/** Put a conveyor's free end onto the one it is nearly touching. */
function snapBelt(scene, id) {
  const move = snapDelta(scene, id)
  if (!move || (Math.abs(move[0]) < 1e-9 && Math.abs(move[1]) < 1e-9)) return scene
  const [x, y, z] = scene.objects[indexOf(scene, id)].position
  const round = (v) => Number(v.toPrecision(12))
  return moveObjectTo(scene, id, [round(x + move[0]), y, round(z + move[1])])
}

export function addObject(scene, obj) {
  if (scene.objects.length >= MAX_OBJECTS) return scene
  const next = { ...scene, objects: [...scene.objects, obj] }
  if (obj.type === 'product') return replaceAt(next, next.objects.length - 1, withAttachment(next, obj))
  if (obj.type !== 'conveyor') return next
  return matchWidth(joinBelt(snapBelt(next, obj.id), obj.id), obj.id)
}

export function duplicateObject(scene, id) {
  const source = scene.objects.find(o => o.id === id)
  if (!source || scene.objects.length >= MAX_OBJECTS) return scene
  const copy = structuredClone(source)
  copy.id = freeId(source.type, new Set(scene.objects.map(o => o.id)))
  delete copy.options.links // its ends are not where the source's are
  const base = source.label.replace(/ \(copy(?: \d+)?\)$/, '')
  const labels = new Set(scene.objects.map(o => o.label))
  copy.label = base + ' (copy)'
  for (let n = 2; labels.has(copy.label); n++) copy.label = base + ' (copy ' + n + ')'

  // Move attached products along their belt, including when it is rotated.
  const belt = source.type === 'product' && scene.objects.find(o => o.id === source.options?.conveyorId)
  if (belt) {
    const { dir, length } = beltFrame(belt)
    const along = productProjection(belt, source)?.along ?? 0
    const step = Math.min(length / 2, Math.max(GRID, source.size[0] + 0.1))
    const distance = along + step > length / 2 ? -step : step
    copy.position[0] += dir.x * distance
    copy.position[2] += dir.z * distance
  } else {
    const axis = source.type === 'conveyor' ? 2 : 0
    const direction = new Vector3().setComponent(axis, 1).applyEuler(modelRotation(source))
    direction.y = 0
    if (direction.lengthSq() < 1e-8) direction.set(1, 0, 0)
    const distance = Math.ceil(source.size[axis] / GRID) * GRID + GRID
    copy.position = new Vector3(...source.position).addScaledVector(direction.normalize(), distance).toArray()
  }
  return addObject(scene, copy)
}

export function patchObject(scene, id, patch) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const cur = scene.objects[i]
  const next = { ...cur, ...patch, options: { ...cur.options, ...(patch.options ?? {}) } }
  if (next.type === 'product' && (patch.position || patch.size || patch.options?.manualY === false)) {
    if (patch.position && patch.position[1] !== cur.position[1]) next.options.manualY = true
    return replaceAt(scene, i, withAttachment(scene, next))
  }
  const out = replaceAt(scene, i, next)
  return next.type === 'conveyor' ? joinBelt(reattachProducts(out), id) : out
}

export function moveObject(scene, id, point, grid = GRID) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const [x, z] = snapPoint(point, grid)
  const out = moveObjectTo(scene, id, [x, scene.objects[i].position[1], z])
  return scene.objects[i].type === 'conveyor' ? snapBelt(out, id) : out
}

/** Exact scene coordinates for gizmo moves, without the floor drag's grid snap. */
export function moveObjectTo(scene, id, position) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const cur = scene.objects[i]
  if (cur.type !== 'conveyor') return patchObject(scene, id, { position })
  const [x, , z] = position
  const out = replaceAt(scene, i, { ...cur, position })
  const dx = x - cur.position[0]
  const dz = z - cur.position[2]
  return joinBelt(reattachProducts({
    ...out,
    objects: out.objects.map(o => o.type === 'product' && o.options.conveyorId === id
      ? { ...o, position: [o.position[0] + dx, o.position[1], o.position[2] + dz] }
      : o),
  }), id)
}

export function removeObject(scene, id) {
  if (indexOf(scene, id) < 0) return scene
  return {
    ...scene,
    objects: scene.objects
      .filter((o) => o.id !== id)
      .map((o) => unlinkWorkflow(o, id))
      .map((o) => unlinkBelt(o, id))
      .map((o) => {
        if (o.options?.conveyorId !== id) return o
        const options = { ...o.options }
        delete options.conveyorId
        return { ...o, options, position: seated(scene, o, null) }
      }),
  }
}

function unlinkBelt(o, id) {
  const entries = Object.entries(o.options?.links ?? {})
  if (!entries.some(([, link]) => link.id === id)) return o
  const kept = entries.filter(([, link]) => link.id !== id)
  const options = { ...o.options }
  if (kept.length) options.links = Object.fromEntries(kept)
  else delete options.links
  return { ...o, options }
}

/** A workflow machine must not keep naming a product or belt that is gone. */
function unlinkWorkflow(o, id) {
  const workflow = o.options?.workflow
  if (workflow?.productId !== id && workflow?.conveyorId !== id) return o
  const next = { ...workflow }
  if (next.productId === id) delete next.productId
  if (next.conveyorId === id) delete next.conveyorId
  return { ...o, options: { ...o.options, workflow: next } }
}

export function rotateObject(scene, id, deg = 90) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const cur = scene.objects[i]
  const out = replaceAt(scene, i, { ...cur, rotY: (((cur.rotY + deg) % 360) + 360) % 360 })
  return cur.type === 'conveyor' ? joinBelt(reattachProducts(out), id) : out
}

/** What a new admin finds in an empty line: a belt with products, a camera and a machine. */
export function starterScene() {
  let scene = emptyScene()
  const put = (type, at, patch = {}) => {
    const obj = { ...newObject(type, at, scene), ...patch }
    scene = addObject(scene, obj)
    return obj
  }
  put('conveyor', [0, 0], { id: 'conv-1', label: 'Main conveyor', size: [10, 0.4, 1.2] })
  for (const x of [-3, 0, 3]) put('product', [x, 0])
  put('camera', [-2, 1.8], { label: 'Inspection camera' })
  put('machine', [6, 0], { label: 'Machine' })
  return scene
}
