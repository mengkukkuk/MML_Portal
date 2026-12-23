import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceRider, armRole, chainOf, joinBelt, linkOut, matchWidth, network, nextLeg, runHead, snapDelta } from './beltLinks.js'

const belt = (id, x, z = 0, extra = {}) => ({
  id, type: 'conveyor', label: id, position: [x, 0.2, z], size: [2, 0.4, 1], rotX: 0, rotY: 0, rotZ: 0, options: {}, ...extra,
})
const shaped = (id, variant, x, z = 0, options = {}) => belt(id, x, z, { options: { variant, ...options } })
const scene = (...objects) => ({ version: 1, objects })
const join = (s, ...ids) => ids.reduce(joinBelt, s)
const linksOf = (s, id) => s.objects.find((o) => o.id === id).options.links

test('two belts end to end join on the upstream one, whichever was placed last', () => {
  for (const id of ['a', 'b']) {
    const out = joinBelt(scene(belt('a', 0), belt('b', 2)), id)
    assert.deepEqual(linksOf(out, 'a'), { out: { id: 'b', port: 'in' } })
    assert.equal(linksOf(out, 'b'), undefined)
    assert.deepEqual(linkOut(network(out), 'a', 'out'), { id: 'b', port: 'in' })
  }
})

test('belts that do not touch, face each other wrongly or differ in height stay apart', () => {
  for (const other of [belt('b', 2.5), belt('b', 2, 0, { rotY: 180 }), belt('b', 2, 0, { position: [2, 1.2, 0] })]) {
    const before = scene(belt('a', 0), other)
    assert.equal(joinBelt(before, 'b'), before)
  }
})

test('a scene nobody has edited is not joined by touching alone', () => {
  const s = scene(belt('a', 0), belt('b', 2))
  assert.equal(linkOut(network(s), 'a', 'out'), null)
  assert.equal(runHead(network(s), 'b').id, 'b')
})

test('moving a belt away unjoins it, and a stored join that no longer fits is ignored', () => {
  const joined = joinBelt(scene(belt('a', 0), belt('b', 2)), 'b')
  const moved = scene(...joined.objects.map((o) => (o.id === 'b' ? { ...o, position: [5, 0.2, 0] } : o)))
  assert.equal(linkOut(network(moved), 'a', 'out'), null)
  assert.equal(linksOf(joinBelt(moved, 'b'), 'a'), undefined)
})

test('a belt joins a curve, and the curve the next belt', () => {
  const s = join(scene(belt('a', -2), shaped('c', 'curve', 0), belt('b', 0, -2, { rotY: 90 })), 'c', 'b')
  assert.deepEqual(linksOf(s, 'a'), { out: { id: 'c', port: 'in' } })
  assert.deepEqual(linksOf(s, 'c'), { out: { id: 'b', port: 'in' } })
})

test('a junction arm takes its direction from the belt attached to it', () => {
  const s = join(scene(belt('a', -2), shaped('j', 'cross', 0), belt('b', 2), belt('n', 0, -2, { rotY: 270 })), 'j')
  const net = network(s)
  assert.equal(armRole(net, 'j', 'west'), 'in')
  assert.equal(armRole(net, 'j', 'east'), 'out')
  assert.equal(armRole(net, 'j', 'north'), 'in', 'a belt heading south feeds the north arm')
  assert.equal(armRole(net, 'j', 'south'), null)
})

test('two junctions do not join each other', () => {
  const before = scene(shaped('j', 'cross', 0), shaped('k', 'cross', 2))
  assert.equal(joinBelt(before, 'k'), before)
})

test('a run is one belt: every plain piece follows the first one', () => {
  const s = join(scene(belt('a', 0), belt('b', 2), belt('c', 4)), 'b', 'c')
  assert.equal(runHead(network(s), 'c').id, 'a')
  assert.equal(runHead(network(s), 'a').id, 'a')
})

test('a splitter starts a new run of its own, which its lanes follow', () => {
  const half = { size: [2, 0.4, 0.5] }
  const s = join(scene(belt('a', -2), shaped('s', 'splitter', 0), belt('l', 2, -0.25, half), belt('r', 2, 0.25, half)), 's', 'l', 'r')
  const net = network(s)
  assert.equal(runHead(net, 's').id, 's')
  assert.equal(runHead(net, 'l').id, 's')
  assert.equal(runHead(net, 'r').id, 's')
  assert.equal(runHead(net, 'a').id, 'a')
})

test('a closed loop of belts has one first piece and does not hang', () => {
  // Four left curves of radius 1 around the origin.
  const curve = (id, to, x, z, rotY) => ({ ...shaped(id, 'curve', x, z, { links: { out: { id: to, port: 'in' } } }), rotY })
  const s = scene(curve('n', 'e', 1, 1, 0), curve('e', 's', 1, -1, 90), curve('s', 'w', -1, -1, 180), curve('w', 'n', -1, 1, 270))
  const net = network(s)
  assert.equal(net.out.size, 4)
  assert.deepEqual([...new Set(s.objects.map((o) => runHead(net, o.id).id))], ['e'])
  assert.equal(chainOf(net, 'n').length, 4)
})

test('dragging near a free end snaps onto it, and only onto a fitting one', () => {
  const s = scene(belt('a', 0), belt('b', 2.3, 0.2))
  const [dx, dz] = snapDelta(s, 'b')
  assert.ok(Math.abs(dx + 0.3) < 1e-9 && Math.abs(dz + 0.2) < 1e-9)
  assert.equal(snapDelta(scene(belt('a', 0), belt('b', 2.6)), 'b'), null)
  assert.equal(snapDelta(scene(belt('a', 0), belt('b', 2.3, 0, { rotY: 180 })), 'b'), null)
})

test('a belt joining a narrower lane takes its width; one already joined keeps its own', () => {
  const s = joinBelt(scene(shaped('s', 'splitter', 0), belt('l', 2, -0.25)), 'l')
  assert.equal(matchWidth(s, 'l').objects[1].size[2], 0.5)
  const chain = join(scene(belt('a', -2), shaped('s', 'splitter', 0)), 's')
  assert.equal(matchWidth(chain, 's'), chain, 'special pieces keep their width')
})

const item = (extra = {}) => ({ result: null, ...extra })
const junction = (settings) => join(
  scene(belt('a', -2), shaped('j', 'cross', 0, 0, settings ? { junction: settings } : {}),
    belt('e', 2), belt('n', 0, -2, { rotY: 90 }), belt('s', 0, 2, { rotY: 270 })), 'j',
)
const exits = (s, items) => {
  const turns = new Map()
  return items.map((it) => nextLeg(network(s), 'a', 'in>out', it, turns).route.split('>')[1])
}

test('a junction takes its joined exits in turn by default', () => {
  assert.deepEqual(exits(junction(), [item(), item(), item(), item()]), ['east', 'north', 'south', 'east'])
})

test('a junction can sort by the result, sending the rest straight on', () => {
  const s = junction({ rule: 'result', passExit: 'north', failExit: 'south' })
  assert.deepEqual(exits(s, [item({ result: 'PASS' }), item({ result: 'FAIL' }), item({ result: 'WAIT' }),
    item({ result: 1, numberedResult: true }), item()]), ['north', 'south', 'east', 'east', 'east'])
})

test('a junction can always use one exit', () => {
  assert.deepEqual(exits(junction({ rule: 'exit', exit: 'south' }), [item(), item()]), ['south', 'south'])
})

test('a splitter fills its two lanes in turn, joined or not', () => {
  const s = join(scene(belt('a', -2), shaped('s', 'splitter', 0)), 's')
  const turns = new Map()
  const net = network(s)
  assert.deepEqual([0, 1, 2].map(() => nextLeg(net, 'a', 'in>out', item(), turns).route), ['in>left', 'in>right', 'in>left'])
  assert.equal(nextLeg(net, 's', 'in>left', item(), turns), null, 'nothing joined to the lane')
})

test('both lanes of a joiner lead on to the same belt', () => {
  const half = { size: [2, 0.4, 0.5] }
  const s = join(scene(belt('l', -2, -0.25, half), belt('r', -2, 0.25, half), shaped('k', 'joiner', 0), belt('b', 2)), 'k', 'b')
  const net = network(s)
  assert.equal(nextLeg(net, 'l', 'in>out', item(), new Map()).route, 'left>out')
  assert.equal(nextLeg(net, 'r', 'in>out', item(), new Map()).route, 'right>out')
  assert.deepEqual(nextLeg(net, 'k', 'left>out', item(), new Map()), { id: 'b', route: 'in>out' })
})

test('a chain lists the whole run from its first belt', () => {
  const s = join(scene(belt('a', 0), belt('b', 2), belt('c', 4)), 'b', 'c')
  assert.deepEqual(chainOf(network(s), 'b').map((leg) => [leg.id, leg.route]),
    [['a', 'in>out'], ['b', 'in>out'], ['c', 'in>out']])
})

test('a hand-placed product takes a junction by its rule, with no verdict to sort by', () => {
  const ways = (settings) => {
    const net = network(junction(settings))
    const turns = new Map()
    return [1, 2, 3, 4].map(() => advanceRider(net, { home: 'a', id: 'a', route: 'in>out', s: 1.9 }, 0.2, turns).route.split('>')[1])
  }
  assert.deepEqual(ways(), ['east', 'north', 'south', 'east'])
  assert.deepEqual(ways({ rule: 'result', passExit: 'north', failExit: 'south' }), ['east', 'east', 'east', 'east'])
})
