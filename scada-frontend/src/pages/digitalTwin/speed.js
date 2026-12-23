/**
 * speed — what speed a belt or product has right now, from its settings and the
 * latest readings of the data columns it is bound to.
 *
 * Use the latest valid timestamped row regardless of age by default.
 * Missing or invalid rows never fall back to a fixed speed.
 *
 * Relative imports only: this runs under `node --test`, which cannot resolve `@/`.
 */
import { compileExpr } from '../../utils/mathExpr.js'
import { network, runHead } from './beltLinks.js'
import { conditionMet, splitBinding, splitRule } from './splitter.js'

/** Upper bound when a spec sets no `max`: no belt in this plant runs at 10 m/s. */
const DEFAULT_MAX_MPS = 10

/** Stable identity of a binding: what is read, not how it is presented. */
export function bindingKey(b) {
  return JSON.stringify([
    b.datasource_id ?? null, b.table, b.value_col, b.ts_col || null, b.filter_col || null,
    b.filter_val == null ? null : String(b.filter_val),
  ])
}

/** Every distinct binding the scene needs read, wherever it hangs. */
export function collectBindings(scene) {
  const found = new Map()
  const take = (b) => { if (b && b.table && b.value_col) found.set(bindingKey(b), b) }
  for (const o of scene?.objects ?? []) {
    const opts = o.options ?? {}
    if (opts.speed?.mode === 'binding') take(opts.speed.binding)
    take(opts.liveBinding)
    for (const animation of opts.animations ?? []) {
      if (!animation.workflow) take(animation.binding)
    }
    take(opts.runBinding)
    take(splitBinding(o))
    take(opts.statusBinding)
    take(opts.showValue?.binding)
    take(opts.passBinding)
    take(opts.failBinding)
    take(opts.cycleBinding)
  }
  return [...found.values()]
}

/** Ids of the splitters whose data condition is met by the latest readings. */
export function divertedSplitters(scene, readings) {
  const met = new Set()
  for (const o of scene?.objects ?? []) {
    const binding = splitBinding(o)
    if (binding && conditionMet(splitRule(o), readings.get(bindingKey(binding)))) met.add(o.id)
  }
  return met
}

const exprCache = new Map()
function exprFor(src) {
  const key = src || ''
  if (!exprCache.has(key)) exprCache.set(key, compileExpr(key))
  return exprCache.get(key)
}

const clamp = (v, max) => Math.min(max, Math.max(0, v))
const NO_DATA = { mps: 0, state: 'nodata' }
const STOPPED = { mps: 0, state: 'stopped' }

function fromBinding(spec, readings, now, staleMs) {
  const r = spec.binding && readings.get(bindingKey(spec.binding))
  if (!r || !Number.isFinite(r.value) || !Number.isFinite(r.ts)) return NO_DATA
  const stale = now - r.ts > staleMs
  if (stale && spec.useLatest === false) return NO_DATA
  const compiled = exprFor(spec.expr)
  if (!compiled.ok) return NO_DATA
  const out = compiled.fn ? compiled.fn(r.value) : r.value
  if (!Number.isFinite(out)) return NO_DATA
  const max = Number.isFinite(spec.max) ? spec.max : DEFAULT_MAX_MPS
  return { mps: clamp(out, max), state: stale ? 'retained' : 'live' }
}

/**
 * `readings` is Map<bindingKey, {value, ts (ms)}>; `now` and `staleMs` are in ms.
 * Returns `{mps, state}`, state one of 'fixed' | 'live' | 'retained' | 'nodata' | 'stopped'.
 */
export function resolveSpeed(object, scene, readings, now, staleMs) {
  // Joined belts are one belt: its first piece's settings and run flag drive them all.
  const joined = object.type === 'conveyor' && scene.objects.some((o) => o.options?.links)
  const obj = (joined && runHead(network(scene), object.id)) || object
  const spec = obj.options?.speed
  if (!spec) return STOPPED

  if (spec.mode === 'inherit') {
    const belt = scene.objects.find((o) => o.id === obj.options.conveyorId)
    if (!belt || belt.type !== 'conveyor') return STOPPED
    return resolveSpeed(belt, scene, readings, now, staleMs)
  }

  // A belt's own run flag outranks its speed. A flag that is not reporting is ignored
  // here: the speed binding is what proves the drive is alive.
  const flag = obj.options.runBinding && readings.get(bindingKey(obj.options.runBinding))
  if (flag && Number.isFinite(flag.value) && flag.value === 0) return STOPPED

  if (spec.mode === 'binding') return fromBinding(spec, readings, now, staleMs)
  const max = Number.isFinite(spec.max) ? spec.max : DEFAULT_MAX_MPS
  return { mps: clamp(Number.isFinite(spec.value) ? spec.value : 0, max), state: 'fixed' }
}
