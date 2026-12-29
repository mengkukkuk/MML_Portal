/**
 * glbShrink - makes a lighter copy of a GLB: the same parts, names, clips, colours and pictures,
 * drawn with far fewer triangles. Bytes in, bytes out; runs in a worker (glbShrink.worker.js)
 * and under `node --test`.
 *
 * Nodes, meshes and primitives keep their order and names, because animation and component rules
 * find a part by them (glbMotion.js `components`). Only a part's points and triangles change.
 */
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { Matrix4, Quaternion, Vector3 } from 'three'

// How far a surface may move, as a share of the part's own size. One part that is the whole model,
// or that carries a picture, is looked at as a whole, so it keeps its curves.
const ERROR_LIMIT = 0.01
const FINE_LIMIT = 0.002
// How much a change of shading counts against a change of shape. Lower leaves flat panels blotchy.
const NORMAL_WEIGHT = 1
const SIZE_LIMIT = 0.01 // the whole model's outer size may move this much
const WORTH_IT = 0.8 // of the original's bytes
const GLB = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const UNUSED = 0xffffffff
const FLOAT = 5126
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }
// Extensions that never point into the geometry data, so moving that data cannot break them.
const SAFE_EXTENSION = /^(KHR_materials_\w+|KHR_texture_transform|KHR_lights_punctual|KHR_mesh_quantization|EXT_texture_(webp|avif))$/

function parse(buffer) {
  const head = new DataView(buffer)
  const n = head.getUint32(12, true)
  if (head.getUint32(0, true) !== GLB || head.getUint32(16, true) !== JSON_CHUNK ||
      head.getUint32(24 + n, true) !== BIN_CHUNK) throw new Error('Not a GLB')
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, n)))
  return { json, bin: new Uint8Array(buffer, 28 + n, head.getUint32(20 + n, true)) }
}

/** One accessor's values as a tight typed array, whatever its stride. */
function values(json, bin, index) {
  const a = json.accessors[index]
  const Type = ARRAYS[a.componentType]
  const size = COMPONENTS[a.type] * Type.BYTES_PER_ELEMENT
  const out = new Uint8Array(a.count * size)
  if (a.bufferView !== undefined) {
    const view = json.bufferViews[a.bufferView]
    const stride = view.byteStride || size
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (a.count && start + stride * (a.count - 1) + size > bin.length) throw new Error('Truncated data')
    if (stride === size) out.set(bin.subarray(start, start + out.length))
    else for (let i = 0; i < a.count; i++) out.set(bin.subarray(start + i * stride, start + i * stride + size), i * size)
  }
  return new Type(out.buffer)
}

function floats(accessor, array) {
  if (array instanceof Float32Array) return array
  const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[accessor.componentType]
  return Float32Array.from(array, v => accessor.normalized ? Math.max(v / max, -1) : v)
}

const isTriangles = p => (p.mode ?? 4) === 4

const triangles = json => json.meshes.reduce((sum, m) => sum + m.primitives.reduce((n, p) => {
  if (!isTriangles(p)) return n
  return n + Math.floor(json.accessors[p.indices ?? p.attributes.POSITION].count / 3)
}, 0), 0)

const pointKey = (positions, i) => positions[i * 3] + ',' + positions[i * 3 + 1] + ',' + positions[i * 3 + 2]

/** The points where two parts of one mesh (its colours) touch; moving one would open a gap. */
function seams(json, bin, mesh) {
  const shared = new Set()
  if (mesh.primitives.length < 2) return shared
  const owner = new Map()
  mesh.primitives.forEach((p, part) => {
    if (!isTriangles(p)) return
    const positions = values(json, bin, p.attributes.POSITION)
    const used = p.indices === undefined ? null : new Set(values(json, bin, p.indices))
    for (const i of used ?? Array(positions.length / 3).keys()) {
      const key = pointKey(positions, i)
      if (!owner.has(key)) owner.set(key, part)
      else if (owner.get(key) !== part) shared.add(key)
    }
  })
  return shared
}

/** The part with fewer triangles as { attributes: {name: array}, indices }, or null to leave it alone. */
function simplify(json, bin, p, touching, single) {
  const position = json.accessors[p.attributes.POSITION]
  if (!isTriangles(p) || p.targets || p.extensions || position?.componentType !== FLOAT ||
      Object.keys(p.attributes).some(k => k.startsWith('JOINTS_'))) return null
  const names = Object.keys(p.attributes)
  const every = Object.fromEntries(names.map(k => [k, values(json, bin, p.attributes[k])]))
  const total = position.count
  const indices = p.indices === undefined
    ? Uint32Array.from({ length: total }, (_, i) => i)
    : Uint32Array.from(values(json, bin, p.indices))
  if (!indices.length || indices.length % 3 || indices.some(i => i >= total) ||
      names.some(k => json.accessors[p.attributes[k]].count !== total)) return null

  // Only the part's own points: some files keep every part's points in one list, and the limit
  // is measured over all the points the simplifier is given.
  const place = new Int32Array(total).fill(-1)
  const own = []
  for (let i = 0; i < indices.length; i++) {
    if (place[indices[i]] < 0) place[indices[i]] = own.push(indices[i]) - 1
    indices[i] = place[indices[i]]
  }
  const count = own.length
  const arrays = Object.fromEntries(names.map(k => {
    const width = every[k].length / total
    const out = new every[k].constructor(count * width)
    own.forEach((from, to) => { for (let c = 0; c < width; c++) out[to * width + c] = every[k][from * width + c] })
    return [k, out]
  }))

  // What must stay right besides the shape: shading, pictures and painted colours.
  const guided = names.filter(k => /^(NORMAL|TEXCOORD_\d+|COLOR_\d+)$/.test(k))
  const weights = guided.flatMap(k => Array(COMPONENTS[json.accessors[p.attributes[k]].type]).fill(k === 'NORMAL' ? NORMAL_WEIGHT : 1))
  const mixed = new Float32Array(count * weights.length)
  let at = 0
  for (const k of guided) {
    const accessor = json.accessors[p.attributes[k]]
    const width = COMPONENTS[accessor.type]
    const source = floats(accessor, arrays[k])
    for (let i = 0; i < count; i++) for (let c = 0; c < width; c++) mixed[i * weights.length + at + c] = source[i * width + c]
    at += width
  }
  // Permissive also joins triangles over an edge where the look changes. Good for CAD's hard
  // edges; on a pictured or painted part it could pull the picture over its seam.
  const plain = guided.every(k => k === 'NORMAL')
  const locked = touching.size
    ? Uint8Array.from({ length: count }, (_, i) => touching.has(pointKey(arrays.POSITION, i)) ? 1 : 0) : null
  let [kept] = MeshoptSimplifier.simplifyWithAttributes(
    indices, arrays.POSITION, 3, mixed, weights.length, weights, locked, 0,
    plain && !single ? ERROR_LIMIT : FINE_LIMIT, plain ? ['Permissive'] : [],
  )
  if (!kept.length) kept = indices // never let a part vanish
  kept = Uint32Array.from(kept)

  const [remap, used] = MeshoptEncoder.reorderMesh(kept, true, true)
  const attributes = {}
  for (const k of names) {
    const source = arrays[k]
    const width = source.length / count
    const out = new source.constructor(used * width)
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] === UNUSED) continue
      for (let c = 0; c < width; c++) out[remap[i] * width + c] = source[i * width + c]
    }
    attributes[k] = out
  }
  return { attributes, indices: used < 65535 ? Uint16Array.from(kept) : kept }
}

/** The model's outer box as [min, max], from every point of every placed part. */
function bounds(json, positionsOf) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const visit = (index, parent) => {
    const node = json.nodes[index]
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1])))
    const world = parent.clone().multiply(local)
    const e = world.elements
    for (const p of json.meshes[node.mesh]?.primitives ?? []) {
      const v = positionsOf(p)
      for (let i = 0; i < v.length; i += 3) for (let c = 0; c < 3; c++) {
        const w = e[c] * v[i] + e[c + 4] * v[i + 1] + e[c + 8] * v[i + 2] + e[c + 12]
        if (w < min[c]) min[c] = w
        if (w > max[c]) max[c] = w
      }
    }
    for (const child of node.children ?? []) visit(child, world)
  }
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, new Matrix4())
  return [min, max]
}

const sameSize = ([min, max], [min2, max2]) => min.every((_, c) => {
  const room = (max[c] - min[c]) * SIZE_LIMIT
  return Math.abs(min2[c] - min[c]) <= room && Math.abs(max2[c] - max[c]) <= room
})

/** Collects the data of the new file; each accessor and picture is written once. */
function writer(json, bin) {
  const accessors = []
  const bufferViews = []
  const chunks = []
  let length = 0
  const moved = new Map()
  const view = (bytes, extra = {}) => {
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...extra })
    chunks.push([length, bytes])
    length += Math.ceil(bytes.length / 4) * 4
    return bufferViews.length - 1
  }
  // `vertex` data must start every point on a multiple of four bytes.
  const add = (accessor, array, vertex) => {
    const width = COMPONENTS[accessor.type]
    const size = width * array.BYTES_PER_ELEMENT
    let bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    const extra = {}
    if (vertex && size % 4) {
      const stride = Math.ceil(size / 4) * 4
      const padded = new Uint8Array(stride * (array.length / width))
      for (let i = 0; i * size < bytes.length; i++) padded.set(bytes.subarray(i * size, (i + 1) * size), i * stride)
      bytes = padded
      extra.byteStride = stride
    }
    const { byteOffset: _offset, ...rest } = accessor
    accessors.push({ ...rest, bufferView: view(bytes, extra), count: array.length / width })
    return accessors.length - 1
  }
  return {
    accessors, bufferViews, add,
    keep(index, vertex) {
      if (!moved.has(index)) moved.set(index, add(json.accessors[index], values(json, bin, index), vertex))
      return moved.get(index)
    },
    keepView(index) {
      const v = json.bufferViews[index]
      return view(bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength))
    },
    finish(next) {
      const text = new TextEncoder().encode(JSON.stringify({ ...next, accessors, bufferViews, buffers: [{ byteLength: length }] }))
      const room = Math.ceil(text.length / 4) * 4
      const out = new Uint8Array(28 + room + length)
      out.fill(32, 20, 20 + room)
      out.set(text, 20)
      const head = new DataView(out.buffer)
      const words = [[0, GLB], [4, 2], [8, out.length], [12, room], [16, JSON_CHUNK], [20 + room, length], [24 + room, BIN_CHUNK]]
      for (const [offset, value] of words) head.setUint32(offset, value, true)
      for (const [offset, bytes] of chunks) out.set(bytes, 28 + room + offset)
      return out
    },
  }
}

const range = positions => {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  positions.forEach((v, i) => {
    if (v < min[i % 3]) min[i % 3] = v
    if (v > max[i % 3]) max[i % 3] = v
  })
  return { min, max }
}

function rebuild(json, bin) {
  const out = writer(json, bin)
  const next = structuredClone(json)
  const done = new Map() // parts drawn from the same data share the lighter data too
  const lighter = new Map() // new primitive -> its points
  const single = json.meshes.reduce((n, m) => n + m.primitives.length, 0) === 1
  const keepAll = attributes => {
    for (const k of Object.keys(attributes)) attributes[k] = out.keep(attributes[k], true)
  }
  next.meshes.forEach((mesh, m) => {
    const touching = seams(json, bin, json.meshes[m])
    mesh.primitives.forEach((p, i) => {
      const was = json.meshes[m].primitives[i]
      const key = JSON.stringify([touching.size ? m : -1, was.attributes, was.indices, was.mode, !!was.targets, !!was.extensions])
      if (!done.has(key)) {
        const light = simplify(json, bin, was, touching, single)
        done.set(key, light && {
          positions: light.attributes.POSITION,
          attributes: Object.fromEntries(Object.entries(light.attributes).map(([k, array]) => {
            const { min: _min, max: _max, ...accessor } = json.accessors[was.attributes[k]]
            return [k, out.add(k === 'POSITION' ? { ...accessor, ...range(array) } : accessor, array, true)]
          })),
          indices: out.add({ type: 'SCALAR', componentType: light.indices instanceof Uint16Array ? 5123 : 5125 }, light.indices, false),
        })
      }
      const light = done.get(key)
      if (light) {
        p.attributes = { ...light.attributes }
        p.indices = light.indices
        lighter.set(p, light.positions)
        return
      }
      keepAll(p.attributes)
      if (p.indices !== undefined) p.indices = out.keep(p.indices, false)
      p.targets?.forEach(keepAll)
    })
  })
  for (const clip of next.animations ?? []) for (const s of clip.samplers) {
    s.input = out.keep(s.input, false)
    s.output = out.keep(s.output, false)
  }
  for (const skin of next.skins ?? []) {
    if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = out.keep(skin.inverseBindMatrices, false)
  }
  for (const image of next.images ?? []) {
    if (image.bufferView !== undefined) image.bufferView = out.keepView(image.bufferView)
  }

  const read = new Map()
  const original = p => {
    const index = p.attributes.POSITION
    if (!read.has(index)) read.set(index, floats(json.accessors[index], values(json, bin, index)))
    return read.get(index)
  }
  const source = new Map()
  next.meshes.forEach((mesh, m) => mesh.primitives.forEach((p, i) => source.set(p, json.meshes[m].primitives[i])))
  const same = sameSize(bounds(json, original), bounds(next, p => lighter.get(p) ?? original(source.get(p))))
  return { same, data: same ? out.finish(next) : null, triangles: triangles({ ...next, accessors: out.accessors }) }
}

/**
 * -> { data, reason, before: { bytes, triangles }, after }. `data` (Uint8Array) is null exactly when
 * `reason` says why there is no lighter copy: 'small' (not worth it), 'shape' (its outer size would
 * change) or 'failed' (unreadable or unsupported). Never throws.
 */
export async function shrinkGlb(buffer) {
  const before = { bytes: buffer.byteLength, triangles: 0 }
  const none = reason => ({ data: null, reason, before, after: null })
  try {
    const { json, bin } = parse(buffer)
    before.triangles = triangles(json)
    if (json.accessors.some(a => a.sparse) || (json.extensionsUsed ?? []).some(e => !SAFE_EXTENSION.test(e))) return none('failed')
    await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready])
    const { same, data, triangles: left } = rebuild(json, bin)
    if (!same) return none('shape')
    if (data.length > before.bytes * WORTH_IT) return none('small')
    return { data, reason: null, before, after: { bytes: data.length, triangles: left } }
  } catch {
    return none('failed')
  }
}
