import test from 'node:test'
import assert from 'node:assert/strict'
import { pathLength, pointOn, ports, routes, shapeOf, worldPoint } from './beltPath.js'

const belt = (variant, extra = {}) => ({
  id: 'c1', type: 'conveyor', position: [0, 0.2, 0], size: [2, 0.4, 1], rotX: 0, rotY: 0, rotZ: 0,
  options: variant ? { variant } : {}, ...extra,
})
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6)
const port = (obj, name) => ports(obj).find((p) => p.name === name)
const ends = (obj, key) => {
  const pts = routes(obj)[key]
  return [pts[0], pts.at(-1)]
}

test('a belt with no shape, or a library model, is straight from start to end', () => {
  for (const obj of [belt(), belt('glb:roller')]) {
    assert.equal(shapeOf(obj), 'straight')
    assert.deepEqual(Object.keys(routes(obj)), ['in>out'])
    assert.ok(near(port(obj, 'in').at, [-1, 0]) && near(port(obj, 'in').dir, [-1, 0]))
    assert.ok(near(port(obj, 'out').at, [1, 0]) && near(port(obj, 'out').dir, [1, 0]))
    assert.equal(pathLength(routes(obj)['in>out']), 2)
  }
})

test('a curve turns a quarter, left by default and right when mirrored', () => {
  const left = belt('curve')
  assert.ok(near(port(left, 'out').at, [0, -1]) && near(port(left, 'out').dir, [0, -1]))
  const [from, to] = ends(left, 'in>out')
  assert.ok(near(from, [-1, 0]) && near(to, [0, -1]))
  assert.ok(Math.abs(pathLength(routes(left)['in>out']) - Math.PI / 2) < 0.01)
  const right = belt('curve', { options: { variant: 'curve', mirror: true } })
  assert.ok(near(port(right, 'out').at, [0, 1]))
})

test('junction arms take either direction; a cross has four and a tee three', () => {
  assert.deepEqual(ports(belt('tee')).map((p) => p.name), ['west', 'east', 'side'])
  assert.deepEqual(ports(belt('cross')).map((p) => p.name), ['west', 'east', 'north', 'south'])
  assert.ok(ports(belt('cross')).every((p) => p.role === 'any' && p.width === 1))
  const [from, to] = ends(belt('cross'), 'west>north')
  assert.ok(near(from, [-1, 0]) && near(to, [0, -1]))
})

test('a splitter parts one full-width belt into two half-width lanes side by side', () => {
  const obj = belt('splitter')
  assert.equal(port(obj, 'in').width, 1)
  assert.ok(near(port(obj, 'left').at, [1, -0.25]) && near(port(obj, 'left').dir, [1, 0]))
  assert.ok(near(port(obj, 'right').at, [1, 0.25]))
  assert.equal(port(obj, 'left').width, 0.5)
  assert.deepEqual(Object.keys(routes(obj)), ['in>left', 'in>right'])
})

test('a joiner is the splitter reversed', () => {
  const obj = belt('joiner')
  assert.ok(near(port(obj, 'left').at, [-1, -0.25]) && near(port(obj, 'left').dir, [-1, 0]))
  assert.equal(port(obj, 'left').role, 'in')
  assert.equal(port(obj, 'out').width, 1)
  assert.deepEqual(Object.keys(routes(obj)), ['left>out', 'right>out'])
})

test('a drawn belt follows its points with rounded corners', () => {
  const obj = belt('path', { options: { variant: 'path', points: [[-2, 0], [0, 0], [0, 2]] } })
  const pts = routes(obj)['in>out']
  assert.ok(near(pts[0], [-2, 0]) && near(pts.at(-1), [0, 2]))
  assert.ok(pts.length > 3, 'the corner is sampled')
  assert.ok(pathLength(pts) < 4 && pathLength(pts) > 3.5)
  assert.ok(near(port(obj, 'in').dir, [-1, 0]) && near(port(obj, 'out').dir, [0, 1]))
})

test('a drawn belt with unusable points is drawn straight instead of breaking', () => {
  for (const points of [undefined, [], [[0, 0]], [[0, 0], [0, 0]], [['a', 1], [2, 2]], 'x']) {
    assert.equal(shapeOf(belt('path', { options: { variant: 'path', points } })), 'straight')
  }
})

test('a point along a route carries its heading, held inside the ends', () => {
  const pts = [[0, 0], [2, 0], [2, 2]]
  assert.deepEqual(pointOn(pts, 1), { x: 1, z: 0, dx: 1, dz: 0 })
  assert.deepEqual(pointOn(pts, 3), { x: 2, z: 1, dx: 0, dz: 1 })
  assert.deepEqual(pointOn(pts, 99), { x: 2, z: 2, dx: 0, dz: 1 })
  assert.deepEqual(pointOn(pts, -1), { x: 0, z: 0, dx: 1, dz: 0 })
})

test('local points follow the piece when it is moved and turned', () => {
  const obj = belt(null, { position: [10, 0.2, 5], rotY: 90 })
  assert.ok(near(worldPoint(obj, [1, 0], 0.2).toArray(), [10, 0.4, 4]))
})
