/**
 * beltLinks — which conveyor ends are joined, and where a product goes next.
 *
 * A join is stored on the upstream piece (`options.links[outPort] = {id, port}`) and only
 * counts while the two ends still touch and face each other. So scenes saved before joins
 * existed stay unjoined, and moving a piece away unjoins it without any cleanup.
 *
 * Pure; exercised by `node --test`.
 */
import { PLAIN_SHAPES, pathLength, ports, routes, shapeOf, worldPoint } from './beltPath.js'
import { mainLane, splitLane } from './splitter.js'
import { verdict } from './verdict.js'

const TOUCH_M = 0.1
const SNAP_M = 0.45
const FACING = -0.9 // cosine: ends within about 25 degrees of head-on
export const JUNCTION_RULES = ['turns', 'result', 'exit']
const OPPOSITE = { west: 'east', east: 'west', north: 'south', south: 'north', side: 'east' }

const belts = (scene) => scene.objects.filter((o) => o.type === 'conveyor')
const isJunction = (obj) => shapeOf(obj) === 'tee' || shapeOf(obj) === 'cross'
export const isPlain = (obj) => PLAIN_SHAPES.includes(shapeOf(obj))

/** A piece's ends as scene positions on its belt surface, with outward directions. */
export function worldPorts(obj) {
  return ports(obj).map((p) => {
    const at = worldPoint(obj, p.at, obj.size[1] / 2)
    const out = worldPoint(obj, [p.at[0] + p.dir[0], p.at[1] + p.dir[1]], obj.size[1] / 2).sub(at)
    return { ...p, at, dir: out }
  })
}

const gives = (p) => p.role !== 'in'
const takes = (p) => p.role !== 'out'
/** Can `from` feed `to`, were they touching? Two junction arms have no direction to share. */
const compatible = (from, to) => gives(from) && takes(to) && !(from.role === 'any' && to.role === 'any')
  && from.dir.dot(to.dir) <= FACING

const cache = new WeakMap()

/** The joins that hold in this scene. Cached: scenes are immutable. */
export function network(scene) {
  let net = cache.get(scene)
  if (net) return net
  const byId = new Map(belts(scene).map((o) => [o.id, o]))
  const ends = new Map([...byId].map(([id, o]) => [id, worldPorts(o)]))
  net = { byId, ends, out: new Map(), in: new Map() }
  for (const [id, obj] of byId) {
    for (const [name, link] of Object.entries(obj.options?.links ?? {})) {
      const from = ends.get(id).find((p) => p.name === name)
      const to = ends.get(link?.id)?.find((p) => p.name === link.port)
      const a = `${id}:${name}`
      const b = `${link?.id}:${link?.port}`
      if (!from || !to || link.id === id || !compatible(from, to) || from.at.distanceTo(to.at) > TOUCH_M) continue
      // One belt per end, and a junction arm goes one way only.
      if (net.out.has(a) || net.in.has(a) || net.in.has(b) || net.out.has(b)) continue
      net.out.set(a, { id: link.id, port: link.port })
      net.in.set(b, { id, port: name })
    }
  }
  cache.set(scene, net)
  return net
}

export const linkOut = (net, id, port) => net.out.get(`${id}:${port}`) ?? null
export const linkIn = (net, id, port) => net.in.get(`${id}:${port}`) ?? null

/** 'in' or 'out' for a junction arm by what is attached to it; null while it is free. */
export const armRole = (net, id, port) => (linkIn(net, id, port) ? 'in' : linkOut(net, id, port) ? 'out' : null)

/** Is this end of this piece joined to anything? */
export const isJoined = (net, id, port) => armRole(net, id, port) !== null

/** Join every free end of `id` that touches a fitting one, and drop joins that no longer hold. */
export function joinBelt(scene, id) {
  if (!scene.objects.some((o) => o.id === id && o.type === 'conveyor')) return scene
  const net = network(scene)
  const out = new Map(net.out)
  const used = new Set([...out.keys(), ...net.in.keys()])
  for (const mine of net.ends.get(id)) {
    for (const [otherId, list] of net.ends) {
      if (otherId === id) continue
      for (const theirs of list) {
        const here = `${id}:${mine.name}`
        const there = `${otherId}:${theirs.name}`
        if (used.has(here) || used.has(there) || mine.at.distanceTo(theirs.at) > TOUCH_M) continue
        if (compatible(mine, theirs)) out.set(here, { id: otherId, port: theirs.name })
        else if (compatible(theirs, mine)) out.set(there, { id, port: mine.name })
        else continue
        used.add(here).add(there)
      }
    }
  }
  let changed = false
  const objects = scene.objects.map((o) => {
    if (o.type !== 'conveyor') return o
    const links = {}
    for (const p of net.ends.get(o.id)) {
      const link = out.get(`${o.id}:${p.name}`)
      if (link) links[p.name] = link
    }
    const next = Object.keys(links).length ? links : undefined
    if (JSON.stringify(next) === JSON.stringify(o.options?.links)) return o
    changed = true
    const options = { ...o.options }
    if (next) options.links = next
    else delete options.links
    return { ...o, options }
  })
  return changed ? { ...scene, objects } : scene
}

/** A newly placed plain belt takes the width of the ends it joined, when they agree. */
export function matchWidth(scene, id) {
  const net = network(scene)
  const obj = net.byId.get(id)
  if (!obj || !isPlain(obj)) return scene
  const widths = new Set()
  for (const p of net.ends.get(id)) {
    const link = linkOut(net, id, p.name) ?? linkIn(net, id, p.name)
    if (link) widths.add(net.ends.get(link.id).find((q) => q.name === link.port).width)
  }
  const [width] = widths
  if (widths.size !== 1 || width === obj.size[2]) return scene
  const resized = {
    ...scene,
    objects: scene.objects.map((o) => (o.id === id ? { ...o, size: [o.size[0], o.size[1], width] } : o)),
  }
  return joinBelt(resized, id)
}

/** After a drag: a belt that was not joined before, and has moved, takes the width of the end it was put on. */
export function settleBelt(before, scene, id) {
  const pose = (s) => {
    const o = s.objects.find((x) => x.id === id)
    return JSON.stringify([o?.position, o?.rotX, o?.rotY, o?.rotZ])
  }
  const net = network(before)
  const wasJoined = (net.ends.get(id) ?? []).some((p) => isJoined(net, id, p.name))
  return wasJoined || pose(before) === pose(scene) ? scene : matchWidth(scene, id)
}

/** The floor move that would put a free end of `id` onto a fitting free end, or null. */
export function snapDelta(scene, id, reach = SNAP_M) {
  const net = network(scene)
  if (!net.byId.has(id)) return null
  let best = null
  for (const mine of net.ends.get(id)) {
    for (const [otherId, list] of net.ends) {
      if (otherId === id) continue
      for (const theirs of list) {
        const busy = linkIn(net, otherId, theirs.name) ?? linkOut(net, otherId, theirs.name)
        if (busy && busy.id !== id) continue
        if (!compatible(mine, theirs) && !compatible(theirs, mine)) continue
        if (Math.abs(theirs.at.y - mine.at.y) > TOUCH_M) continue
        const dx = theirs.at.x - mine.at.x
        const dz = theirs.at.z - mine.at.z
        const d = Math.hypot(dx, dz)
        if (d <= reach && (!best || d < best.d)) best = { d, move: [dx, dz] }
      }
    }
  }
  return best?.move ?? null
}

/** The first end that feeds `obj`, if any. */
function feeder(net, obj) {
  for (const p of net.ends.get(obj.id)) {
    const link = linkIn(net, obj.id, p.name)
    if (link) return net.byId.get(link.id)
  }
  return null
}

/**
 * The piece whose speed settings `id` runs on: plain pieces follow what feeds them, back to
 * the start of the line or to the junction, splitter or joiner that starts this run.
 */
export function runHead(net, id) {
  let cur = net.byId.get(id)
  const seen = []
  while (cur && isPlain(cur)) {
    // A closed loop has no start: every piece agrees on the lowest id.
    if (seen.includes(cur.id)) return net.byId.get([...seen].sort()[0])
    seen.push(cur.id)
    const prev = feeder(net, cur)
    if (!prev) break
    cur = prev
  }
  return cur ?? null
}

/** Which way a product leaves a junction it entered by `entry`. */
function junctionExit(net, obj, entry, item, turns) {
  const names = net.ends.get(obj.id).map((p) => p.name)
  const others = names.filter((n) => n !== entry)
  const straight = others.includes(OPPOSITE[entry]) ? OPPOSITE[entry] : others[0]
  const joined = others.filter((n) => linkOut(net, obj.id, n))
  const { rule, exit, passExit, failExit } = obj.options?.junction ?? {}
  const chosen = (name) => (others.includes(name) ? name : null)
  if (rule === 'exit') return chosen(exit) ?? straight
  if (rule === 'result') {
    // A numbered result is the product's own count, not a verdict.
    const kind = item.numberedResult ? null : verdict(item.result)
    const want = kind === 'pass' ? passExit : kind === 'fail' ? failExit : null
    return chosen(want) ?? (joined.includes(straight) || !joined.length ? straight : joined[0])
  }
  if (!joined.length) return straight
  const n = turns.get(obj.id) ?? 0
  turns.set(obj.id, n + 1)
  return joined[n % joined.length]
}

/** The route a product takes through `obj` having come in by `entry`. */
export function routeFrom(net, obj, entry, item, turns, diverts) {
  switch (shapeOf(obj)) {
    case 'splitter':
      return `in>${splitLane(obj, item, turns, diverts)}`
    case 'joiner':
      return `${entry}>out`
    case 'tee':
    case 'cross':
      return `${entry}>${junctionExit(net, obj, entry, item, turns)}`
    default:
      return 'in>out'
  }
}

/** The piece joined to the far end of `route`, without choosing a way through it. */
export const pieceAfter = (net, id, route) => linkOut(net, id, route.split('>')[1])

/** `{id, route}` after `route` of `id`, or null where the line ends. `turns` is kept by the caller. */
export function nextLeg(net, id, route, item, turns, diverts) {
  const link = pieceAfter(net, id, route)
  return link && { id: link.id, route: routeFrom(net, net.byId.get(link.id), link.port, item, turns, diverts) }
}

/** The way through `id` used where nothing decides: its first exit. */
function plainRoute(net, obj, entry) {
  if (isJunction(obj)) {
    const names = net.ends.get(obj.id).map((p) => p.name)
    const from = entry ?? names.find((n) => !linkOut(net, obj.id, n)) ?? names[0]
    return `${from}>${junctionExit(net, obj, from, { result: null }, new Map())}`
  }
  if (shapeOf(obj) === 'joiner') return `${entry ?? 'left'}>out`
  return shapeOf(obj) === 'splitter' ? `in>${mainLane(obj)}` : 'in>out'
}

/** The line through `id` as `[{id, route}]`, from its start to its end (or once round a loop). */
export function chainOf(net, id) {
  let start = net.byId.get(id)
  const back = new Set()
  while (start && !back.has(start.id)) {
    back.add(start.id)
    const prev = feeder(net, start)
    if (!prev || back.has(prev.id)) break
    start = prev
  }
  const chain = []
  const seen = new Set()
  let leg = start && { id: start.id, route: plainRoute(net, start) }
  while (leg && !seen.has(leg.id)) {
    seen.add(leg.id)
    chain.push(leg)
    const link = pieceAfter(net, leg.id, leg.route)
    leg = link && { id: link.id, route: plainRoute(net, net.byId.get(link.id), link.port) }
  }
  return chain
}

/**
 * Move a hand-placed product `distance` metres on from `rider` (`{home, id, route, s}`).
 * It takes each junction and splitter by its rule, as released products do, and where
 * the line ends starts again from the start of the line through `home`. Returns the new rider.
 */
export function advanceRider(net, rider, distance, turns, diverts) {
  let { id, route, s } = rider
  s += distance
  for (let hop = 0; hop < 8; hop += 1) {
    const length = pathLength(routes(net.byId.get(id))[route])
    if (s <= length) return { ...rider, id, route, s }
    s -= length
    let leg = nextLeg(net, id, route, {}, turns, diverts)
    if (!leg) {
      const [first] = chainOf(net, rider.home)
      const piece = net.byId.get(first.id)
      leg = { id: first.id, route: routeFrom(net, piece, first.route.split('>')[0], {}, turns, diverts) }
    }
    ;({ id, route } = leg)
  }
  return { ...rider, id, route, s: 0 }
}
