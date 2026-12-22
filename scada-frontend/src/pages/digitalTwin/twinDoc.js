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

export const SCENE_VERSION = 1
export const GRID = 0.5
export const MAX_OBJECTS = 500
export const TYPES = ['conveyor', 'machine', 'camera', 'product']

const DEFAULT_SIZE = {
  conveyor: [6, 0.4, 1],
  machine: [1.6, 1.6, 1.6],
  camera: [0.5, 1.4, 0.5],
  product: [0.4, 0.3, 0.3],
}

// Phase-1 scenes used other type names; they open as the nearest current type.
const LEGACY_TYPE = { oven: 'machine', vision_station: 'camera', sensor: 'machine' }

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const num = (v, fallback) => (isNum(v) ? v : fallback)
const round = (v) => Math.round(v * 1e6) / 1e6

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
  { type: 'machine', key: 'control', label: 'Electric control box', size: [1, 1.8, 0.6] },
  { type: 'machine', key: 'filler', label: 'Bottle filler', size: [2, 1.9, 1] },
  { type: 'machine', key: 'packer', label: 'Packing machine', size: [2.4, 1.6, 1.2] },
  { type: 'machine', key: 'palletizer', label: 'Palletizer', size: [2.4, 2, 1.6] },
  { type: 'camera', key: 'horizontal', label: 'Horizontal camera', size: [0.5, 0.85, 0.6] },
  { type: 'product', key: 'bottle', label: 'Bottle', size: [0.16, 0.4, 0.16] },
  { type: 'product', key: 'can', label: 'Can', size: [0.18, 0.28, 0.18] },
  { type: 'product', key: 'glass', label: 'Glass', size: [0.2, 0.25, 0.2] },
  { type: 'product', key: 'carton', label: 'Carton box', size: [0.6, 0.4, 0.45] },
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
    rotY: 0,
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
      rotY: num(raw.rotY, num(Array.isArray(raw.rotation) ? raw.rotation[1] : undefined, 0)),
      size: size.length === 3 ? size : [...DEFAULT_SIZE[type]],
      options: raw.options && typeof raw.options === 'object' ? { ...raw.options } : defaultOptions(type),
    }
    if (typeof raw.color === 'string') obj.color = raw.color
    if (typeof raw.device_code === 'string' && raw.device_code) obj.device_code = raw.device_code
    out.objects.push(obj)
  }
  return out
}

// --- belt geometry ---------------------------------------------------------

/**
 * Where a belt runs. Three.js rotates about Y so local +X points to (cos θ, -sin θ)
 * in the (x, z) plane; `origin` is the start of the belt, `perp` points across it.
 */
export function beltFrame(conveyor) {
  const a = (conveyor.rotY * Math.PI) / 180
  const dir = [round(Math.cos(a)), round(-Math.sin(a))]
  const [length, , width] = conveyor.size
  const center = [conveyor.position[0], conveyor.position[2]]
  return {
    center,
    dir,
    perp: [-dir[1], dir[0]],
    length,
    width,
    origin: [center[0] - (dir[0] * length) / 2, center[1] - (dir[1] * length) / 2],
  }
}

/** Metres from the start of the belt to the point's projection, clamped onto the belt. */
export function beltOffset(conveyor, [x, z]) {
  const f = beltFrame(conveyor)
  const along = (x - f.center[0]) * f.dir[0] + (z - f.center[1]) * f.dir[1]
  return Math.min(f.length, Math.max(0, along + f.length / 2))
}

function onBelt(conveyor, [x, z]) {
  const f = beltFrame(conveyor)
  const dx = x - f.center[0]
  const dz = z - f.center[1]
  const along = dx * f.dir[0] + dz * f.dir[1]
  const across = dx * f.perp[0] + dz * f.perp[1]
  return Math.abs(along) <= f.length / 2 && Math.abs(across) <= f.width / 2
}

/** The conveyor whose footprint holds the product's floor point, or null. */
export function attachTarget(scene, product) {
  const at = [product.position[0], product.position[2]]
  return scene.objects.find((o) => o.type === 'conveyor' && onBelt(o, at))?.id ?? null
}

// A product that rides a belt sits on top of it.
function seated(scene, product, conveyorId) {
  const belt = scene.objects.find((o) => o.id === conveyorId)
  const y = belt
    ? belt.position[1] + belt.size[1] / 2 + product.size[1] / 2
    : product.size[1] / 2
  return [product.position[0], y, product.position[2]]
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

export function addObject(scene, obj) {
  if (scene.objects.length >= MAX_OBJECTS) return scene
  const next = { ...scene, objects: [...scene.objects, obj] }
  return obj.type === 'product' ? replaceAt(next, next.objects.length - 1, withAttachment(next, obj)) : next
}

export function patchObject(scene, id, patch) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const cur = scene.objects[i]
  const next = { ...cur, ...patch, options: { ...cur.options, ...(patch.options ?? {}) } }
  const out = replaceAt(scene, i, next)
  return next.type === 'conveyor' ? reattachProducts(out) : out
}

export function moveObject(scene, id, point, grid = GRID) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const [x, z] = snapPoint(point, grid)
  const cur = scene.objects[i]
  const moved = { ...cur, position: [x, cur.position[1], z] }
  if (cur.type === 'product') return replaceAt(scene, i, withAttachment(scene, moved))
  let out = replaceAt(scene, i, moved)
  if (cur.type === 'conveyor') {
    const dx = x - cur.position[0]
    const dz = z - cur.position[2]
    out = {
      ...out,
      objects: out.objects.map((o) => (o.type === 'product' && o.options.conveyorId === id
        ? { ...o, position: [o.position[0] + dx, o.position[1], o.position[2] + dz] }
        : o)),
    }
    out = reattachProducts(out)
  }
  return out
}

export function removeObject(scene, id) {
  if (indexOf(scene, id) < 0) return scene
  return {
    ...scene,
    objects: scene.objects
      .filter((o) => o.id !== id)
      .map((o) => {
        if (o.options?.conveyorId !== id) return o
        const options = { ...o.options }
        delete options.conveyorId
        return { ...o, options, position: seated(scene, o, null) }
      }),
  }
}

export function rotateObject(scene, id, deg = 90) {
  const i = indexOf(scene, id)
  if (i < 0) return scene
  const cur = scene.objects[i]
  const out = replaceAt(scene, i, { ...cur, rotY: (((cur.rotY + deg) % 360) + 360) % 360 })
  return cur.type === 'conveyor' ? reattachProducts(out) : out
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
