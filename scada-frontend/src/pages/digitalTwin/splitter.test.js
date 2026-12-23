import test from 'node:test'
import assert from 'node:assert/strict'
import { conditionMet, mainLane, splitLane, splitRule } from './splitter.js'
import { advanceRider, network, nextLeg, chainOf, pieceAfter, routeFrom } from './beltLinks.js'
import { pathLength, routes } from './beltPath.js'
import { createRun, enqueue, stepRun } from './beltItems.js'
import { bindingKey, collectBindings, divertedSplitters } from './speed.js'
import { addObject, emptyScene, newObject } from './twinDoc.js'

const BINDING = { table: 'plc', value_col: 'divert', ts_col: 'ts' }
const splitter = (split) => ({ id: 's', type: 'conveyor', options: { variant: 'splitter', split } })
const lanes = (obj, count, item = {}, diverts) => {
  const turns = new Map()
  return Array.from({ length: count }, () => splitLane(obj, item, turns, diverts)[0]).join('')
}

test('with nothing set the lanes take turns', () => {
  assert.equal(lanes(splitter(undefined), 5), 'lrlrl')
})

test('a ratio sends L products left, then R right, and repeats', () => {
  assert.equal(lanes(splitter({ mode: 'ratio', left: 3, right: 1 }), 9), 'lllrlllrl')
  assert.equal(lanes(splitter({ mode: 'ratio', left: 0, right: 2 }), 3), 'rrr')
})

test('an unusable ratio falls back to taking turns', () => {
  assert.equal(lanes(splitter({ mode: 'ratio', left: 0, right: 0 }), 4), 'lrlr')
  assert.equal(lanes(splitter({ mode: 'ratio', left: -2, right: 1.5 }), 4), 'lrlr')
})

test('a condition keeps the main lane until it is met', () => {
  const data = splitter({ mode: 'condition', main: 'right', when: 'data', binding: BINDING })
  assert.equal(lanes(data, 3), 'rrr')
  assert.equal(lanes(data, 3, {}, new Set(['s'])), 'lll')
})

test('a product result condition reads the arriving product', () => {
  const onFail = splitter({ mode: 'condition', main: 'left', when: 'result', result: 'fail' })
  assert.equal(lanes(onFail, 1, { result: 'NG' }), 'r')
  assert.equal(lanes(onFail, 1, { result: 'OK' }), 'l')
  assert.equal(lanes(onFail, 1, {}), 'l')
  // A numbered result is the product's own count, not a verdict.
  assert.equal(lanes(onFail, 1, { result: 0, numberedResult: true }), 'l')
})

test('a data condition compares numbers, booleans and text', () => {
  const met = (op, value, raw) => conditionMet(splitRule(splitter({ mode: 'condition', op, value })), { raw })
  assert.equal(met('=', '1', 1), true)
  assert.equal(met('=', '1', true), true)
  assert.equal(met('=', 'true', 1), true)
  assert.equal(met('=', '1', '1.0'), true)
  assert.equal(met('!=', '1', 0), true)
  assert.equal(met('>', '50', 51), true)
  assert.equal(met('>=', '50', 50), true)
  assert.equal(met('<', '50', 50), false)
  assert.equal(met('<=', '50', '49.5'), true)
  assert.equal(met('=', 'reject', 'REJECT '), true)
  assert.equal(met('>', '5', 'abc'), false)
})

test('a column that is not reporting does not meet any condition', () => {
  const rule = splitRule(splitter({ mode: 'condition', op: '!=', value: '1' }))
  assert.equal(conditionMet(rule, undefined), false)
  assert.equal(conditionMet(rule, { raw: null }), false)
  assert.equal(conditionMet(rule, { raw: '' }), false)
})

test('the main lane is the ratio side in use, or the condition’s main lane', () => {
  assert.equal(mainLane(splitter(undefined)), 'left')
  assert.equal(mainLane(splitter({ mode: 'ratio', left: 0, right: 1 })), 'right')
  assert.equal(mainLane(splitter({ mode: 'condition', main: 'right' })), 'right')
})

const line = (split) => {
  let s = addObject(emptyScene(), { ...newObject('splitter', [0, 0], emptyScene()), id: 's' })
  s = addObject(s, { ...newObject('conveyor', [2, -0.25], s), id: 'l', size: [2, 0.4, 0.5] })
  s = addObject(s, { ...newObject('conveyor', [2, 0.25], s), id: 'r', size: [2, 0.4, 0.5] })
  s = addObject(s, { ...newObject('conveyor', [-4, 0], s), id: 'in' })
  return { ...s, objects: s.objects.map((o) => (o.id === 's' ? { ...o, options: { ...o.options, split } } : o)) }
}

test('a product crossing onto a splitter takes the lane its rule says', () => {
  const scene = line({ mode: 'condition', main: 'left', when: 'data', binding: BINDING })
  const net = network(scene)
  assert.equal(nextLeg(net, 'in', 'in>out', {}, new Map()).route, 'in>left')
  assert.equal(nextLeg(net, 'in', 'in>out', {}, new Map(), new Set(['s'])).route, 'in>right')
  assert.equal(routeFrom(net, net.byId.get('s'), 'in', {}, new Map(), new Set(['s'])), 'in>right')
})

test('hand-placed products follow the main lane', () => {
  const scene = line({ mode: 'condition', main: 'right' })
  assert.deepEqual(chainOf(network(scene), 'in').map((leg) => leg.id), ['in', 's', 'r'])
})

test('the scene reads a splitter column only while its rule uses it', () => {
  const data = line({ mode: 'condition', when: 'data', op: '=', value: '1', binding: BINDING })
  assert.deepEqual(collectBindings(data), [BINDING])
  assert.deepEqual(collectBindings(line({ mode: 'ratio', left: 1, right: 1, binding: BINDING })), [])
  assert.deepEqual(collectBindings(line({ mode: 'condition', when: 'result', binding: BINDING })), [])
  const key = bindingKey(BINDING)
  assert.deepEqual([...divertedSplitters(data, new Map([[key, { raw: 1 }]]))], ['s'])
  assert.deepEqual([...divertedSplitters(data, new Map([[key, { raw: 0 }]]))], [])
})

test('products waiting at a stopped splitter do not use up its ratio', () => {
  const net = network(line({ mode: 'ratio', left: 3, right: 1 }))
  const run = createRun()
  let splitterMps = 0
  const taken = new Map()
  const belt = (id, route) => {
    const piece = net.byId.get(id)
    // As the live view does: a piece asked about without a route answers for its first one.
    const way = routes(piece)[route] ? route : Object.keys(routes(piece))[0]
    return {
      mps: id === 's' ? splitterMps : 1,
      length: pathLength(routes(piece)[way]),
      ahead: pieceAfter(net, id, way)?.id,
      next: (item) => {
        const leg = nextLeg(net, id, way, item, run.turns)
        if (leg.id === 's') taken.set(item.uid, leg.route === 'in>left' ? 'L' : 'R')
        return leg
      },
    }
  }
  const release = { machineId: 'm', conveyorId: 'in', route: 'in>out', entry: 0, len: 0.4 }
  enqueue(run, Array.from({ length: 8 }, () => ({ ...release })))
  for (let i = 0; i < 150; i++) stepRun(run, 0.1, belt)
  assert.equal(taken.size, 0, 'nothing has crossed onto the stopped splitter')
  splitterMps = 1
  for (let i = 0; i < 400; i++) stepRun(run, 0.1, belt)
  assert.equal([...taken].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(''), 'LLLRLLLR')
})

/** Run hand-placed products round the line, noting the lane at each pass through the splitter. */
function passes(net, riders, steps, turns, diverts) {
  const seen = []
  for (let i = 0; i < steps; i++) {
    riders.forEach((rider, n) => {
      const next = advanceRider(net, rider, 0.1, turns, diverts)
      if (next.id === 's' && rider.id !== 's') seen.push(next.route === 'in>left' ? 'L' : 'R')
      riders[n] = next
    })
  }
  return seen.join('')
}
const riderAt = (s) => ({ home: 'in', id: 'in', route: 'in>out', s })

test('hand-placed products are shared out by the ratio as they go round', () => {
  const net = network(line({ mode: 'ratio', left: 2, right: 1 }))
  const riders = [riderAt(0), riderAt(1.5), riderAt(3), riderAt(4.5), riderAt(5.8)]
  const lanes = passes(net, riders, 600, new Map())
  assert.ok(lanes.length >= 30, `only ${lanes.length} passes`)
  assert.equal(lanes, 'LLR'.repeat(lanes.length).slice(0, lanes.length))
})

test('a hand-placed product rides the lane it was given, then starts the line again', () => {
  const net = network(line({ mode: 'ratio', left: 0, right: 1 }))
  let rider = riderAt(5.9) // the infeed is 6 m; a splitter lane steps sideways, so 2.05 m
  rider = advanceRider(net, rider, 2.6, new Map())
  assert.deepEqual([rider.id, rider.route], ['r', 'in>out'])
  rider = advanceRider(net, rider, 2, new Map())
  assert.deepEqual([rider.id, rider.route], ['in', 'in>out'])
  assert.ok(Math.abs(rider.s - 0.45) < 1e-6, `at ${rider.s}`)
})

test('hand-placed products obey a data condition as it changes', () => {
  const net = network(line({ mode: 'condition', main: 'left', when: 'data', binding: BINDING }))
  assert.match(passes(net, [riderAt(5.9)], 300, new Map()), /^L+$/)
  assert.match(passes(net, [riderAt(5.9)], 300, new Map(), new Set(['s'])), /^R+$/)
})

test('a product on a lone belt still just goes round it', () => {
  const scene = addObject(emptyScene(), { ...newObject('conveyor', [0, 0], emptyScene()), id: 'one' })
  const net = network(scene)
  const rider = advanceRider(net, { home: 'one', id: 'one', route: 'in>out', s: 5 }, 2.5, new Map())
  assert.deepEqual([rider.id, Math.round(rider.s * 1000) / 1000], ['one', 1.5])
})

test('a hand-placed product has no verdict, so a PASS or FAIL splitter keeps it in the main lane', () => {
  for (const result of ['pass', 'fail']) {
    const net = network(line({ mode: 'condition', main: 'left', when: 'result', result }))
    assert.match(passes(net, [riderAt(5.9)], 300, new Map()), /^L+$/)
  }
})
