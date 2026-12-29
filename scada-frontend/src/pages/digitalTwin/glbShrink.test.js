import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, Vector3 } from 'three'
import { components } from './glbMotion.js'
import { LocalLoader } from './localLoader.js'
import { shrinkGlb } from './glbShrink.js'

const library = async file => {
  const b = await readFile(new URL('../../../public/digital-twin/' + file, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
}
const PACK = 'uploads/685a0cba1a36473db2cfb2791ba43344.glb'
const COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const ARRAYS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }

function open(data) {
  const buf = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  const n = new DataView(buf).getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n)))
  const bin = 28 + n
  const read = i => {
    const a = json.accessors[i]
    const v = json.bufferViews[a.bufferView]
    const T = ARRAYS[a.componentType]
    const k = COMPS[a.type]
    const out = new T(a.count * k)
    const stride = v.byteStride ?? k * T.BYTES_PER_ELEMENT
    for (let e = 0; e < a.count; e++) {
      const at = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + e * stride
      out.set(new T(buf.slice(at, at + k * T.BYTES_PER_ELEMENT)), e * k)
    }
    return out
  }
  const view = i => {
    const v = json.bufferViews[i]
    return new Uint8Array(buf.slice(bin + (v.byteOffset ?? 0), bin + (v.byteOffset ?? 0) + v.byteLength))
  }
  return { json, read, view }
}

/** A GLB from [{ attributes: { NAME: [type, typedArray] }, indices, targets }] parts, one node each. */
function build(parts, extra = {}) {
  const accessors = [], bufferViews = [], chunks = []
  let length = 0
  const add = (type, array) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length })
    chunks.push(bytes, new Uint8Array((4 - bytes.length % 4) % 4))
    length += bytes.length + (4 - bytes.length % 4) % 4
    const componentType = Number(Object.keys(ARRAYS).find(c => array instanceof ARRAYS[c]))
    accessors.push({ bufferView: bufferViews.length - 1, componentType, type, count: array.length / COMPS[type] })
    return accessors.length - 1
  }
  const all = o => Object.fromEntries(Object.entries(o).map(([k, [type, array]]) => [k, add(type, array)]))
  const meshes = parts.map(p => ({ primitives: [{
    attributes: all(p.attributes), ...(p.indices ? { indices: add('SCALAR', p.indices) } : {}),
    ...(p.targets ? { targets: p.targets.map(all) } : {}), ...(p.material === undefined ? {} : { material: p.material }),
  }] }))
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: parts.map((_, i) => ({ name: 'Part ' + i, mesh: i })), meshes, accessors, bufferViews,
    buffers: [{ byteLength: length }], ...extra,
  }
  let text = new TextEncoder().encode(JSON.stringify(json))
  text = Uint8Array.from([...text, ...Array((4 - text.length % 4) % 4).fill(32)])
  const out = new Uint8Array(28 + text.length + length)
  const head = new DataView(out.buffer)
  ;[[0, 0x46546c67], [4, 2], [8, out.length], [12, text.length], [16, 0x4e4f534a],
    [20 + text.length, length], [24 + text.length, 0x004e4942]].forEach(([at, v]) => head.setUint32(at, v, true))
  out.set(text, 20)
  let at = 28 + text.length
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out.buffer
}

/** A flat n x n grid of squares over [x0, x0+w] x [0, 1], with u running over [u0, u1]. */
function grid(n, { x0 = 0, w = 1, u0 = 0, u1 = 1, base = 0 } = {}) {
  const pos = [], nor = [], uv = [], idx = []
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    pos.push(x0 + w * i / n, j / n, 0)
    nor.push(0, 0, 1)
    uv.push(u0 + (u1 - u0) * i / n, j / n)
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = base + j * (n + 1) + i
    idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1)
  }
  return { pos, nor, uv, idx }
}
const part = g => ({
  attributes: { POSITION: ['VEC3', new Float32Array(g.pos)], NORMAL: ['VEC3', new Float32Array(g.nor)] },
  indices: new Uint32Array(g.idx),
})

test('a CAD model becomes much lighter and keeps its size, parts and names', async () => {
  const source = await library(PACK)
  const r = await shrinkGlb(source)
  assert.equal(r.reason, null)
  assert.deepEqual(r.before, { bytes: source.byteLength, triangles: 230420 })
  assert.ok(r.after.triangles < 40000, String(r.after.triangles))
  assert.ok(r.after.bytes < 2_000_000, String(r.after.bytes))
  assert.equal(r.after.bytes, r.data.byteLength)

  const loader = new LocalLoader()
  const was = (await loader.parse(source)).scene
  const now = (await loader.parse(r.data.buffer)).scene
  const [a, b] = [was, now].map(s => new Box3().setFromObject(s, true).getSize(new Vector3()).toArray())
  a.forEach((side, i) => assert.ok(Math.abs(b[i] - side) < side * 0.01, `${side} -> ${b[i]}`))
  assert.deepEqual(components(now).map(c => c.key), components(was).map(c => c.key))
})

test('embedded pictures are identical and every texture position comes from the original', async () => {
  const source = await library('other/hello3d.glb')
  const r = await shrinkGlb(source)
  assert.equal(r.reason, null)
  const [a, b] = [open(source), open(r.data)]
  assert.equal(b.json.images.length, a.json.images.length)
  a.json.images.forEach((image, i) => assert.deepEqual(b.view(b.json.images[i].bufferView), a.view(image.bufferView)))
  assert.deepEqual(b.json.materials, a.json.materials)
  const points = f => f.json.meshes.flatMap(m => m.primitives.flatMap(p => {
    const uv = f.read(p.attributes.TEXCOORD_0)
    return Array.from({ length: uv.length / 2 }, (_, i) => uv[i * 2] + ',' + uv[i * 2 + 1])
  }))
  const known = new Set(points(a))
  assert.ok(points(b).every(p => known.has(p)))
})

test('a picture is never stretched across a seam', async () => {
  const left = grid(40, { w: 0.5, u1: 0.4 })
  const right = grid(40, { x0: 0.5, w: 0.5, u0: 0.6, base: 41 * 41 })
  const source = build([{
    attributes: {
      POSITION: ['VEC3', new Float32Array([...left.pos, ...right.pos])],
      NORMAL: ['VEC3', new Float32Array([...left.nor, ...right.nor])],
      TEXCOORD_0: ['VEC2', new Float32Array([...left.uv, ...right.uv])],
    },
    indices: new Uint32Array([...left.idx, ...right.idx]), material: 0,
  }], { materials: [{ name: 'Label' }] })
  const { data } = await shrinkGlb(source)
  const { json, read } = open(data)
  const p = json.meshes[0].primitives[0]
  const uv = read(p.attributes.TEXCOORD_0), pos = read(p.attributes.POSITION), idx = read(p.indices)
  for (let i = 0; i < idx.length; i += 3) {
    const sides = new Set([0, 1, 2].map(k => uv[idx[i + k] * 2] < 0.5))
    assert.equal(sides.size, 1)
  }
  for (let v = 0; v < uv.length / 2; v++) {
    const x = pos[v * 3]
    const u = uv[v * 2]
    assert.ok(Math.abs(u - (u < 0.5 ? x * 0.8 : 0.6 + (x - 0.5) * 0.8)) < 1e-5)
  }
})

test('clips, nodes and materials are carried over', async () => {
  const times = new Float32Array([0, 1])
  const moves = new Float32Array([0, 0, 0, 0, 1, 0])
  const dense = part(grid(60))
  // The clip's numbers ride on a hidden part's accessors, so the builder needs no special case.
  const source = build([dense, { attributes: { POSITION: ['VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])],
    _T: ['SCALAR', times], _M: ['VEC3', moves] } }])
  const o = open(source)
  const { _T, _M } = o.json.meshes[1].primitives[0].attributes
  const animations = [{ name: 'Lift', samplers: [{ input: _T, output: _M }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }]
  const withClip = build([dense, { attributes: { POSITION: ['VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])],
    _T: ['SCALAR', times], _M: ['VEC3', moves] } }], { animations })
  const { data } = await shrinkGlb(withClip)
  const [a, b] = [open(withClip), open(data)]
  assert.deepEqual(b.json.nodes, a.json.nodes)
  assert.equal(b.json.animations[0].name, 'Lift')
  assert.deepEqual(b.json.animations[0].channels, animations[0].channels)
  const s = b.json.animations[0].samplers[0]
  assert.deepEqual([...b.read(s.input)], [...times])
  assert.deepEqual([...b.read(s.output)], [...moves])
})

test('a tiny part beside a large one never vanishes', async () => {
  const speck = { attributes: { POSITION: ['VEC3', new Float32Array([0, 0, 0, 1e-6, 0, 0, 0, 1e-6, 0])] }, indices: new Uint32Array([0, 1, 2]) }
  const { data } = await shrinkGlb(build([part(grid(60)), speck]))
  const { json } = open(data)
  assert.equal(json.meshes.length, 2)
  for (const m of json.meshes) assert.ok(json.accessors[m.primitives[0].indices].count >= 3)
})

test('skinned and morphing parts are left as they are', async () => {
  const g = grid(12)
  const count = g.pos.length / 3
  const skinned = part(g)
  skinned.attributes.JOINTS_0 = ['VEC4', new Uint8Array(count * 4)]
  skinned.attributes.WEIGHTS_0 = ['VEC4', new Float32Array(count * 4).fill(0.25)]
  const morphing = { ...part(g), targets: [{ POSITION: ['VEC3', new Float32Array(g.pos).fill(0.1)] }] }
  const source = build([part(grid(80)), skinned, morphing])
  const { data } = await shrinkGlb(source)
  const [a, b] = [open(source), open(data)]
  for (const m of [1, 2]) {
    const [p, q] = [a, b].map(f => f.json.meshes[m].primitives[0])
    assert.deepEqual(b.read(q.indices), a.read(p.indices))
    for (const k of Object.keys(p.attributes)) assert.deepEqual(b.read(q.attributes[k]), a.read(p.attributes[k]))
  }
  assert.deepEqual(b.read(b.json.meshes[2].primitives[0].targets[0].POSITION), a.read(a.json.meshes[2].primitives[0].targets[0].POSITION))
})

test('a light model says so, and an unreadable or unsupported one does not throw', async () => {
  const small = await shrinkGlb(await library('warehouse/wood-pallet.glb'))
  assert.deepEqual([small.data, small.reason, small.after], [null, 'small', null])
  const bad = await shrinkGlb(new ArrayBuffer(8))
  assert.deepEqual([bad.data, bad.reason, bad.before], [null, 'failed', { bytes: 8, triangles: 0 }])
  const odd = await shrinkGlb(build([part(grid(60))], { extensionsUsed: ['EXT_mesh_gpu_instancing'] }))
  assert.equal(odd.reason, 'failed')
})

/** A sphere of `n` rings; `half` keeps only the rings on one side of the equator. */
function ball(r, [cx, cy, cz], n = 40, half = null) {
  const pos = [], nor = [], idx = []
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const a = Math.PI * j / n, b = 2 * Math.PI * (i % n) / n
    const d = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]
    nor.push(...d)
    pos.push(cx + r * d[0], cy + r * d[1], cz + r * d[2])
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (half !== null && (j < n / 2) !== half) continue
    const a = j * (n + 1) + i
    if (j) idx.push(a, a + 1, a + n + 1)
    if (j < n - 1) idx.push(a + 1, a + n + 2, a + n + 1)
  }
  return { pos, nor, idx }
}

/** One mesh drawing several index lists from the same points, as some exporters write it. */
function shared(g, lists) {
  const parts = lists.map(idx => part({ ...g, idx }))
  const o = open(build(parts))
  const source = build(parts, { meshes: [{ primitives: o.json.meshes.map(m => ({
    attributes: o.json.meshes[0].primitives[0].attributes, indices: m.primitives[0].indices })) }],
  nodes: [{ name: 'Part 0', mesh: 0 }], scenes: [{ nodes: [0] }] })
  return source
}

test('flat panels keep their shading', async () => {
  const wrongArea = data => {
    const { json, read } = open(data)
    let wrong = 0, all = 0
    for (const { primitives } of json.meshes) for (const p of primitives) {
      const pos = read(p.attributes.POSITION), nor = read(p.attributes.NORMAL), idx = read(p.indices)
      const at = (a, i) => new Vector3().fromArray(a, idx[i] * 3)
      for (let i = 0; i < idx.length; i += 3) {
        const a = at(pos, i)
        const face = at(pos, i + 1).sub(a).cross(at(pos, i + 2).sub(a))
        const area = face.length()
        if (!area) continue
        all += area * 3
        for (let k = 0; k < 3; k++) if (face.dot(at(nor, i + k)) < area * Math.SQRT1_2) wrong += area
      }
    }
    return wrong / all
  }
  const { data } = await shrinkGlb(await library(PACK))
  assert.ok(wrongArea(data) < 0.01, String(wrongArea(data)))
})

test('a small part keeps its shape when it shares its points with a large one', async () => {
  const body = ball(2.5, [0, 0, 0])
  const knob = ball(0.05, [6, 0, 0])
  const offset = body.pos.length / 3
  const g = { pos: [...body.pos, ...knob.pos], nor: [...body.nor, ...knob.nor] }
  const { data } = await shrinkGlb(shared(g, [body.idx, knob.idx.map(i => i + offset)]))
  const { json } = open(data)
  const { min, max } = json.accessors[json.meshes[0].primitives[1].attributes.POSITION]
  min.forEach((v, c) => assert.ok(max[c] - v > 0.097, `${max[c] - v}`))
})

test('a loose detail inside a part stays', async () => {
  const body = ball(2.5, [0, 0, 0])
  const knob = ball(0.025, [0, 2.4, 1.5], 12)
  const offset = body.pos.length / 3
  const { data } = await shrinkGlb(build([part({
    pos: [...body.pos, ...knob.pos], nor: [...body.nor, ...knob.nor], idx: [...body.idx, ...knob.idx.map(i => i + offset)],
  }), part(grid(2))]))
  const { json, read } = open(data)
  const pos = read(json.meshes[0].primitives[0].attributes.POSITION)
  let near = 0
  for (let i = 0; i < pos.length; i += 3) if (Math.hypot(pos[i], pos[i + 1] - 2.4, pos[i + 2] - 1.5) < 0.026) near++
  assert.ok(near >= 4, `${near} points left`)
})

test('no gap opens where two colours of one part meet', async () => {
  const g = ball(2.5, [0, 0, 0])
  const { data } = await shrinkGlb(shared(g, [ball(2.5, [0, 0, 0], 40, true).idx, ball(2.5, [0, 0, 0], 40, false).idx]))
  const { json, read } = open(data)
  const [upper, lower] = json.meshes[0].primitives.map(p => {
    const pos = read(p.attributes.POSITION)
    const edge = new Set()
    for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i + 1]) < 1e-5) edge.add(pos[i].toFixed(4) + ',' + pos[i + 2].toFixed(4))
    return edge
  })
  assert.equal(upper.size, 40)
  assert.deepEqual([...upper].sort(), [...lower].sort())
})

test('a model that is one part, or carries a picture, keeps its curves', async () => {
  const { before, after } = await shrinkGlb(await library('other/hello3d.glb'))
  assert.ok(after.triangles > 8000 && after.bytes < before.bytes * 0.85, String(after.triangles))
  const flat = await shrinkGlb(build([part(ball(1, [0, 0, 0], 100))]))
  const { json, read } = open(flat.data)
  const p = json.meshes[0].primitives[0]
  const pos = read(p.attributes.POSITION), idx = read(p.indices)
  // The middle of every triangle stays close to the true surface.
  for (let i = 0; i < idx.length; i += 3) {
    const mid = [0, 1, 2].map(c => (pos[idx[i] * 3 + c] + pos[idx[i + 1] * 3 + c] + pos[idx[i + 2] * 3 + c]) / 3)
    assert.ok(Math.hypot(...mid) > 0.985, String(Math.hypot(...mid)))
  }
})
