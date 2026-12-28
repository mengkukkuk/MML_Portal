// Small modelling kit: solids merged per material, named moving assemblies, one looping clip.
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'

// GLTFExporter only needs these two readers when run outside a browser.
globalThis.FileReader ??= class {
  async #read(blob, map) { this.result = map(await blob.arrayBuffer(), blob); this.onloadend?.() }
  readAsArrayBuffer(blob) { this.#read(blob, b => b) }
  readAsDataURL(blob) { this.#read(blob, (b, s) => `data:${s.type};base64,${Buffer.from(b).toString('base64')}`) }
}

const PALETTE = {
  // family A: machine-shop enamel
  enamel: ['#86a598', 0.55], enamelDeep: ['#48685e', 0.6],
  // family B: clean-room panels
  panel: ['#e6eaea', 0.5], petrol: ['#1f6277', 0.5],
  // shared
  steel: ['#b4c0c8', 0.35, 0.2], steelDark: ['#6d7c87', 0.45, 0.2], dark: ['#33424c', 0.6],
  brass: ['#cf9f45', 0.4, 0.2], rubber: ['#3d474e', 0.9], warn: ['#e07b2c', 0.5],
  tobacco: ['#8a5426', 1], tobaccoLight: ['#b57a3a', 1], paper: ['#f7f5ef', 0.8], cork: ['#d08a3c', 0.8],
  livery: ['#a32a40', 0.55], gold: ['#d3ab50', 0.35, 0.2], card: ['#e9e4d8', 0.8], stamp: ['#1c9ad6', 0.6],
  screen: ['#12303b', 0.3], glow: ['#35e0b5', 0.4, 0, '#22c79c'], heat: ['#ff8a3a', 0.4, 0, '#ff5a14'],
  glass: ['#bfe3ee', 0.08, 0, null, 0.2], film: ['#d9f1fb', 0.1, 0, null, 0.34],
}
const mats = Object.fromEntries(Object.entries(PALETTE).map(([name, [color, roughness, metalness = 0, glow, opacity]]) => {
  const m = new T.MeshStandardMaterial({ name, color, roughness, metalness })
  if (glow) m.emissive.set(glow)
  if (opacity) Object.assign(m, { transparent: true, opacity, side: T.DoubleSide })
  return [name, m]
}))

/** A named assembly whose origin is its own shaft or slide. Solids are given in local metres. */
export class Asm extends T.Group {
  constructor(name, at = [0, 0, 0]) { super(); this.name = name; this.position.set(...at); this.parts = new Map() }
  put(mat, g) {
    if (!mats[mat]) throw new Error('no material ' + mat)
    const flat = g.index ? g.toNonIndexed() : g
    for (const key of Object.keys(flat.attributes)) if (!['position', 'normal'].includes(key)) flat.deleteAttribute(key)
    if (!this.parts.has(mat)) this.parts.set(mat, [])
    this.parts.get(mat).push(flat)
    return this
  }
  /** Box by centre. `r` rounds its edges, `rot` = [x, y, z] turns it in place. */
  box(mat, [w, h, d], at = [0, 0, 0], r = 0, rot) {
    const g = r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d)
    return this.put(mat, place(g, at, rot))
  }
  /** Box by its low and high corners. */
  slab(mat, [x0, y0, z0], [x1, y1, z1], r = 0) {
    return this.box(mat, [x1 - x0, y1 - y0, z1 - z0], [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r)
  }
  cyl(mat, radius, length, at = [0, 0, 0], axis = 'z', seg = 32, top = radius) {
    const g = new T.CylinderGeometry(top, radius, length, seg)
    if (axis === 'z') g.rotateX(Math.PI / 2)
    if (axis === 'x') g.rotateZ(-Math.PI / 2)
    return this.put(mat, place(g, at))
  }
  tube(mat, r, inner, length, at = [0, 0, 0], axis = 'z', seg = 36) {
    const s = new T.Shape().absarc(0, 0, r, 0, Math.PI * 2)
    s.holes.push(new T.Path().absarc(0, 0, inner, 0, Math.PI * 2, true))
    const g = new T.ExtrudeGeometry(s, { depth: length, bevelEnabled: false, curveSegments: seg }).translate(0, 0, -length / 2)
    if (axis === 'x') g.rotateY(Math.PI / 2)
    if (axis === 'y') g.rotateX(Math.PI / 2)
    return this.put(mat, place(g, at))
  }
  /** An outline drawn in XY, extruded from z0 to z1. */
  prism(mat, pts, z0, z1) {
    const s = new T.Shape(pts.map(p => new T.Vector2(...p)))
    return this.put(mat, new T.ExtrudeGeometry(s, { depth: z1 - z0, bevelEnabled: false }).translate(0, 0, z0))
  }
  pipe(mat, pts, r, seg = 28) {
    const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p)), false, 'catmullrom', 0.35)
    return this.put(mat, new T.TubeGeometry(curve, seg, r, 12))
  }
  /** Flat web (paper, foil, film) running through XY points, `w` wide across Z. */
  web(mat, pts, w, z = 0, t = 0.008) {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i]
      this.box(mat, [Math.hypot(bx - ax, by - ay), t, w], [(ax + bx) / 2, (ay + by) / 2, z], 0, [0, 0, Math.atan2(by - ay, bx - ax)])
    }
    return this
  }
  bake() {
    for (const c of this.children) c.bake?.()
    for (const [mat, list] of this.parts) {
      const g = mergeVertices(mergeGeometries(list))
      const mesh = new T.Mesh(g, mats[mat])
      mesh.name = `${this.name}_${mat}`
      this.add(mesh)
    }
    this.parts.clear()
    return this
  }
}

function place(g, at, rot) {
  if (rot) g.rotateX(rot[0]).rotateY(rot[1]).rotateZ(rot[2])
  return g.translate(...at)
}

let seed = 7
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647

export const range = (n, f = i => i) => Array.from({ length: n }, (_, i) => f(i))

/** A cigarette across the line, its filter tip facing the viewer. Same scale as the twin's products. */
export const STICK = { r: 0.024, l: 0.3 }
export function stick(a, x, y, z = 0, seg = 10) {
  a.cyl('paper', STICK.r, 0.2, [x, y, z - 0.05], 'z', seg)
  a.cyl('cork', STICK.r + 0.001, 0.1, [x, y, z + 0.1], 'z', seg)
}

/** Loose shreds over a heap, so the leaf reads as leaf and not as a brown block. */
export function shreds(a, n, at) {
  for (let i = 0; i < n; i++) {
    a.box(rnd() < 0.4 ? 'tobaccoLight' : 'tobacco', [0.07 + rnd() * 0.07, 0.012, 0.014], at(rnd(), rnd(), rnd()),
      0, [rnd() * 0.8 - 0.4, rnd() * 6.3, rnd() * 0.9 - 0.45])
  }
}

/** Pack 0.20 x 0.32 x 0.10, standing on y. state: shell | filled | closed | stamped */
export function pack(a, x, y, z, state = 'closed') {
  a.slab('livery', [x - 0.097, y, z - 0.048], [x + 0.097, y + 0.225, z + 0.048])
  a.slab('paper', [x - 0.065, y + 0.05, z + 0.046], [x + 0.065, y + 0.15, z + 0.0505])
  if (state === 'shell' || state === 'filled') {
    a.slab('card', [x - 0.088, y + 0.2, z - 0.042], [x + 0.088, y + 0.25, z + 0.042])
    a.slab('livery', [x - 0.097, y + 0.225, z - 0.062], [x + 0.097, y + 0.315, z - 0.05]) // lid standing open
    if (state === 'filled') {
      [[7, -0.027], [6, 0], [7, 0.027]].forEach(([n, dz]) => range(n, i =>
        a.cyl('cork', 0.0125, 0.04, [x + (i - (n - 1) / 2) * 0.025, y + 0.265, z + dz], 'y', 8)))
    }
    return
  }
  a.slab('gold', [x - 0.099, y + 0.225, z - 0.05], [x + 0.099, y + 0.238, z + 0.05])
  a.slab('livery', [x - 0.097, y + 0.238, z - 0.048], [x + 0.097, y + 0.32, z + 0.048])
  if (state === 'stamped') a.slab('stamp', [x - 0.036, y + 0.175, z - 0.054], [x + 0.036, y + 0.327, z + 0.054])
}

/** Ten stamped packs, five by two; `wrapped` adds the clear film, its end folds and the tear tape. */
export function carton(a, x, y, z, wrapped = true) {
  for (const dz of [-0.05, 0.05]) range(5, i => pack(a, x + (i - 2) * 0.2, y, z + dz, 'stamped'))
  if (!wrapped) return
  a.box('film', [1.03, 0.35, 0.235], [x, y + 0.165, z])
  a.box('gold', [0.02, 0.356, 0.241], [x + 0.4, y + 0.165, z])
  for (const s of [-1, 1]) a.box('paper', [0.004, 0.1, 0.16], [x + s * 0.518, y + 0.165, z])
}

export function hmi(a, x, y, z, face = 'panel') {
  a.box(face, [0.4, 0.28, 0.06], [x, y, z], 0.02, [-0.25, 0, 0])
  a.box('screen', [0.34, 0.22, 0.02], [x, y + 0.008, z + 0.027], 0, [-0.25, 0, 0])
  range(4, i => a.box('glow', [0.04, 0.05 + i * 0.03, 0.01], [x - 0.1 + i * 0.065, y - 0.045 + i * 0.015, z + 0.05 - i * 0.004], 0, [-0.25, 0, 0]))
}

/** Lattice of cigarettes filling the outline given by half-width at height t = 0..1. */
export function stickStack(a, x, y0, y1, half, z) {
  const dy = STICK.r * 1.76
  const rows = Math.floor((y1 - y0) / dy)
  for (let j = 0; j < rows; j++) {
    const w = half(j / (rows - 1)) - STICK.r
    const pitch = STICK.r * 2.03
    const n = Math.floor((2 * w) / pitch) + 1
    range(n, i => stick(a, x + (i - (n - 1) / 2) * pitch, y0 + STICK.r + j * dy, z, 8))
  }
}

/** Fluted drum carrying one cigarette per flute. Turns about its own Z. */
export function drum(name, at, r, flutes, bolts = 4, body = 'steel') {
  const a = new Asm(name, at)
  a.cyl(body, r - 0.03, 0.3, [0, 0, 0])
  a.cyl('steelDark', r * 0.62, 0.32, [0, 0, 0.005])
  a.cyl('brass', r * 0.2, 0.36, [0, 0, 0.01])
  range(bolts, i => { const t = i / bolts * Math.PI * 2; a.cyl('dark', r * 0.09, 0.012, [Math.cos(t) * r * 0.42, Math.sin(t) * r * 0.42, 0.168], 'z', 12) })
  range(flutes, i => { const t = i / flutes * Math.PI * 2; stick(a, Math.cos(t) * r, Math.sin(t) * r) })
  return a
}

/** Reel of web material with a spoked core, turning about Z (or X when `axis` says so). */
export function reel(name, at, r, w, mat, axis = 'z') {
  const a = new Asm(name, at)
  a.tube(mat, r, r * 0.34, w, [0, 0, 0], axis)
  a.tube('card', r * 0.34, r * 0.26, w + 0.01, [0, 0, 0], axis)
  a.cyl('dark', r * 0.26, w * 0.9, [0, 0, 0], axis)
  a.cyl('brass', r * 0.1, w + 0.05, [0, 0, 0], axis, 16)
  range(3, i => {
    const t = i / 3 * Math.PI * 2, d = w / 2 + 0.006, c = Math.cos(t) * r * 0.66, s = Math.sin(t) * r * 0.66
    for (const side of [-1, 1]) a.cyl('steelDark', r * 0.05, 0.012, axis === 'x' ? [side * d, s, c] : [c, s, side * d], axis, 12)
  })
  return a
}

/** Exposed roller chain or slatted band along X at height y. */
export function lane(a, x0, x1, y, z = 0, w = 0.34) {
  a.slab('rubber', [x0, y - 0.05, z - w / 2], [x1, y, z + w / 2])
  for (const s of [-1, 1]) a.slab('steel', [x0, y - 0.07, z + s * (w / 2 + 0.015) - 0.012], [x1, y + 0.025, z + s * (w / 2 + 0.015) + 0.012])
}

// --- motion -----------------------------------------------------------------------------------
const AX = { x: new T.Vector3(1, 0, 0), y: new T.Vector3(0, 1, 0), z: new T.Vector3(0, 0, 1) }

/** Turn `node` by `deg` between t0 and t1 (keys at most 90 degrees apart, so no slerp shortcut). */
export function turn(node, axis, deg, end, t0 = 0, t1 = end) {
  const n = Math.max(1, Math.ceil(Math.abs(deg) / 90))
  const times = [], values = []
  const key = (t, d) => { times.push(t); values.push(...new T.Quaternion().setFromAxisAngle(AX[axis], T.MathUtils.degToRad(d)).toArray()) }
  if (t0 > 0) key(0, 0)
  range(n + 1, i => key(t0 + (t1 - t0) * i / n, deg * i / n))
  if (t1 < end) key(end, deg)
  return new T.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, values)
}

/** Slide `node`: keys are [time, dx, dy, dz] from its rest place. Eased by sampling smoothstep. */
export function slide(node, keys) {
  const times = [], values = [], p = node.position
  const key = (t, d) => { times.push(t); values.push(p.x + d[0], p.y + d[1], p.z + d[2]) }
  keys.forEach(([t, ...d], i) => {
    if (i) {
      const [t0, ...d0] = keys[i - 1]
      const moving = d.some((v, k) => v !== d0[k])
      if (moving && t - t0 > 0.05) for (let s = 1; s < 6; s++) {
        const u = s / 6, e = u * u * (3 - 2 * u)
        key(t0 + (t - t0) * u, d.map((v, k) => d0[k] + (v - d0[k]) * e))
      }
    }
    key(t, d)
  })
  return new T.VectorKeyframeTrack(`${node.name}.position`, times, values)
}

/** Show or hide `node`: keys are [time, shown]. By scale, because glTF has no visibility track. */
export const HIDDEN = 0.001
export function show(node, keys) {
  return new T.VectorKeyframeTrack(`${node.name}.scale`, keys.map(([t]) => t), keys.flatMap(([, on]) => Array(3).fill(on ? 1 : HIDDEN)))
}

export async function toGlb(root, clip) {
  root.bake()
  root.updateMatrixWorld(true)
  const names = new Set()
  root.traverse(o => { if (names.has(o.name)) throw new Error('duplicate node ' + o.name); names.add(o.name) })
  const buffer = await new GLTFExporter().parseAsync(root, { binary: true, animations: clip ? [clip] : [], onlyVisible: false })
  return Buffer.from(buffer)
}
export { T }
