/**
 * beltItems — the products released by workflow machines: who is waiting to come out
 * and where each one is along its belt. Runtime only, never part of the scene.
 *
 * `stepRun` changes `run` in place because it is called every frame. Pure otherwise:
 * no imports, exercised by `node --test`.
 */
export const MAX_QUEUE = 20
export const MAX_RIDING = 40 // per belt
export const GAP_M = 0.15
export const PUSH_S = 0.6 // how long the push out of a machine is drawn
const MAX_HOPS = 200 // a product on a closed loop is taken off after this many joins
const HOPS_PER_STEP = 8

export const createRun = () => ({
  items: [], queue: [], nextUid: 1, cycles: new Map(), clipReleases: new Map(),
  turns: new Map(), // whose turn it is at each splitter and junction
})

/**
 * Where the push out of a library machine starts, as a share of the way from its centre to
 * the product's place on the belt (`dx`, `dz` metres off): just inside the wall it leaves by.
 * A long machine would otherwise shoot the product through everything on its own lane.
 * 0, the centre, when the belt runs under the machine.
 */
export function pushStart({ size: [w, , d], rotY = 0 }, dx, dz, len) {
  const turn = (rotY * Math.PI) / 180
  const across = Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn))
  const deep = Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn))
  const wall = Math.min(w / 2 / across, d / 2 / deep)
  return wall < 1 ? Math.max(0, wall - len / 2 / Math.hypot(dx, dz)) : 0
}

/**
 * Queue `releases` (`{machineId, conveyorId, entry, len, ...}`); returns how many fit.
 * The limit is per belt, so a stopped belt cannot block the others.
 */
export function enqueue(run, releases) {
  const waiting = {}
  for (const { conveyorId } of run.queue) waiting[conveyorId] = (waiting[conveyorId] ?? 0) + 1
  const before = run.queue.length
  for (const release of releases) {
    const n = waiting[release.conveyorId] ?? 0
    if (n >= MAX_QUEUE) continue
    waiting[release.conveyorId] = n + 1
    run.queue.push(release)
  }
  return run.queue.length - before
}

/** Take a machine's products off the belts and out of the queue; true if it had any. */
export function dropMachine(run, machineId) {
  run.cycles.delete(machineId)
  run.clipReleases.delete(machineId)
  const before = run.items.length + run.queue.length
  run.items = run.items.filter((r) => r.machineId !== machineId)
  run.queue = run.queue.filter((r) => r.machineId !== machineId)
  return run.items.length + run.queue.length < before
}

const gap = (a, b) => (a.len + b.len) / 2 + GAP_M
const exitOf = (route = '') => route.slice(route.indexOf('>') + 1)

/** How far `item` may travel on its piece before it would run into the one ahead of it. */
function behindLeader(run, item) {
  let limit = Infinity
  for (const other of run.items) {
    if (other === item || other.conveyorId !== item.conveyorId || other.s <= item.s) continue
    // Lanes that part (a splitter's) do not block each other; lanes that meet do.
    if (other.route !== item.route && exitOf(other.route) !== exitOf(item.route)) continue
    limit = Math.min(limit, other.s - gap(other, item))
  }
  return limit
}

/**
 * Move one product `distance` metres along the line. False once it has left the line;
 * `true` while it rides, `'hopped'` when it moved on to another piece.
 */
function travel(run, item, b, distance, belt) {
  let here = b
  let move = distance
  let result = true
  for (let hop = 0; hop < HOPS_PER_STEP; hop += 1) {
    const target = Math.max(item.s, Math.min(item.s + move, behindLeader(run, item)))
    let room = Infinity
    if (here.ahead) {
      // How far past the end of this piece the product may go: behind the last one there.
      for (const other of run.items) {
        if (other !== item && other.conveyorId === here.ahead) room = Math.min(room, other.s - gap(other, item))
      }
    }
    if (target < here.length && target <= here.length + room) {
      item.s = target
      return result
    }
    if (!here.ahead) {
      item.s = target
      return target < here.length ? result : false
    }
    // The way on is chosen only once the product can really take it.
    const stopped = !(belt(here.ahead)?.mps > 0)
    if (stopped || room < 0 || target < here.length) {
      item.s = Math.max(item.s, Math.min(target, here.length + Math.min(0, room)))
      return result
    }
    const leg = here.next(item)
    const next = leg && belt(leg.id, leg.route)
    item.hops = (item.hops ?? 0) + 1
    if (!next || item.hops > MAX_HOPS) return false
    move = Math.min(target - here.length, room)
    item.conveyorId = leg.id
    item.route = leg.route
    item.s = 0
    here = next
    result = 'hopped'
  }
  return result
}

/**
 * Advance `dt` seconds. `belt(id, route)` gives `{mps, length}`, or null when the belt is
 * gone; where belts are joined it also gives `ahead` (the next piece's id) and `next()`,
 * which picks the way through it. Returns true when the set of products on the belts, or
 * the belt one is on, changed.
 *
 * A product moves with its belt from its first frame (the push from the machine is only
 * drawn) and never closes on the one ahead, so products queue where the line stops.
 */
export function stepRun(run, dt, belt) {
  let changed = false
  // A short belt can empty before the machine resets. Finish each stroke independently
  // of the product lifetime, speeding up during bursts without restarting mid-stroke.
  for (const [id, cycle] of run.cycles) {
    cycle.phase += dt / Math.max(0.45, 1.6 / cycle.pending)
    if (cycle.phase >= 1) {
      cycle.phase -= 1
      if (--cycle.pending === 0) run.cycles.delete(id)
    }
  }
  run.queue = run.queue.filter((r) => belt(r.conveyorId))
  const gone = new Set()
  // Front first, so nothing is held up by where its leader was before this step.
  for (const item of [...run.items].sort((a, b) => b.s - a.s)) {
    const b = belt(item.conveyorId, item.route)
    let kept = !!b
    if (b) {
      item.age += dt
      if (b.mps > 0) kept = travel(run, item, b, b.mps * dt, belt)
    }
    if (!kept) gone.add(item)
    if (kept !== true) changed = true
  }
  if (gone.size) run.items = run.items.filter((item) => !gone.has(item))

  const tried = new Set() // one release per belt per call, oldest first
  run.queue = run.queue.filter((release) => {
    const { conveyorId, entry, len } = release
    if (tried.has(conveyorId)) return true
    tried.add(conveyorId)
    if (!(belt(conveyorId).mps > 0)) return true
    const riding = run.items.filter((item) => item.conveyorId === conveyorId)
    if (riding.length >= MAX_RIDING) return true
    if (riding.some((item) => Math.abs(item.s - entry) < (item.len + len) / 2 + GAP_M)) return true
    run.items.push({ ...release, uid: run.nextUid, s: entry, age: 0 })
    if (release.machineVariant?.startsWith('glb:')) {
      // Component cycles and clips both consume this count, even if the
      // product has left the belt or the asset is still loading.
      const events = run.clipReleases.get(release.machineId) ?? { count: 0 }
      events.count++
      run.clipReleases.set(release.machineId, events)
    } else if (['palletizer', 'filler', 'packer'].includes(release.machineVariant)) {
      const cycle = run.cycles.get(release.machineId) ?? { phase: 0, pending: 0 }
      cycle.pending++
      run.cycles.set(release.machineId, cycle)
    }
    run.nextUid += 1
    changed = true
    return false
  })
  return changed
}
