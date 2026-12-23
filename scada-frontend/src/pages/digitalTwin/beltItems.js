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

export const createRun = () => ({ items: [], queue: [], nextUid: 1, cycles: new Map(), clipReleases: new Map() })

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

/**
 * Advance `dt` seconds. `belt(id)` gives `{mps, length}`, or null when the belt is
 * gone. Returns true when the set of products on the belts changed.
 *
 * A product moves with its belt from its first frame (the push from the machine is
 * only drawn), so the spacing checked at release holds until it leaves.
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
  run.items = run.items.filter((item) => {
    const b = belt(item.conveyorId)
    if (b) {
      item.age += dt
      if (b.mps > 0) item.s += b.mps * dt
      if (item.s < b.length) return true
    }
    changed = true
    return false
  })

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
