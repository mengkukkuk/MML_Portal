/**
 * setupForm - the arithmetic of the Engineering Setup tab.
 *
 * Pure (relative imports only): exercised by `node --test`. The slider and number box
 * snap through `snap`, the write lock through `lockExpired`, and the Pending / Applied
 * chip through `pullStatus`. The server re-checks range and step on every Apply.
 */

export const LOCK_MS = 5 * 60 * 1000

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/** Decimal places of a step such as 0.05 → 2 (capped, so float noise cannot grow it). */
function decimals(step) {
  const text = String(step)
  if (text.includes('e-')) return Math.min(10, Number(text.split('e-')[1]) + (text.split('e-')[0].split('.')[1] ?? '').length)
  return Math.min(10, (text.split('.')[1] ?? '').length)
}

/**
 * The value a parameter may actually take: inside [min, max] and on the step grid counted
 * from the minimum (0 when there is none). Never leaves the range, even when the maximum
 * is not on the grid. Not a number → the value currently in force.
 */
export function snap(value, def) {
  if (!isNum(value)) return def.value
  const lo = isNum(def.min_value) ? def.min_value : null
  const hi = isNum(def.max_value) ? def.max_value : null
  let v = value
  if (lo != null && v < lo) v = lo
  if (hi != null && v > hi) v = hi
  const step = isNum(def.step_value) && def.step_value > 0 ? def.step_value : null
  if (step == null) return v
  const base = lo ?? 0
  const places = Math.max(decimals(step), decimals(base))
  const grid = (n) => Number((base + n * step).toFixed(places))
  let n = Math.round((v - base) / step)
  let out = grid(n)
  if (hi != null && out > hi) out = grid(n - 1)
  if (lo != null && out < lo) out = grid(n + 1)
  return out
}

/** `{ key: value }` for every parameter, as the sliders start. */
export function initialValues(params) {
  return Object.fromEntries(params.map((p) => [p.key, p.value]))
}

/** Only the keys whose edited value differs from the value in force. */
export function changedValues(params, edited) {
  const out = {}
  for (const p of params) {
    if (p.key in edited && edited[p.key] !== p.value) out[p.key] = edited[p.key]
  }
  return out
}

/** True when write access must be locked again: never unlocked, or five idle minutes. */
export function lockExpired(unlockedAt, lastEditAt, now) {
  if (unlockedAt == null) return true
  return now - Math.max(unlockedAt, lastEditAt ?? 0) >= LOCK_MS
}

function age(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 1) return 'just now'
  if (s < 60) return `${s} s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  return `${Math.floor(m / 60)} h ago`
}

/** Has the device taken the latest applied version? */
export function pullStatus(device, now) {
  const pulled = device?.config_pulled_version
  if (pulled == null) return { state: 'unseen', text: 'Not seen yet' }
  if (pulled < device.config_version) {
    return { state: 'pending', text: `Pending — device has not pulled version ${device.config_version}` }
  }
  const at = Date.parse(device.config_pulled_at)
  return { state: 'applied', text: Number.isFinite(at) ? `Applied · ${age(now - at)}` : 'Applied' }
}
