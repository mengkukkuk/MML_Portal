/**
 * stationFigures - the numbers and words of a camera's station panel.
 *
 * Each figure comes from the data column the admin bound to it, while that reading is
 * fresh; otherwise from the linked device's own counters; otherwise it is unknown
 * (`null`, drawn as a dash). A stale reading is never shown as if it were current.
 * Relative imports only: exercised by `node --test`.
 */
import { bindingKey } from './speed.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

function fresh(binding, readings, now, staleMs) {
  const r = binding && readings.get(bindingKey(binding))
  return r && isNum(r.value) && isNum(r.ts) && now - r.ts <= staleMs ? r.value : null
}

export function stationFigures(obj, { device, readings, now, staleMs }) {
  const o = obj.options ?? {}
  const pick = (binding, fallback) => fresh(binding, readings, now, staleMs) ?? (isNum(fallback) ? fallback : null)
  const pass = pick(o.passBinding, device?.pass_count)
  const fail = pick(o.failBinding, device?.fail_count)
  const cycleMs = pick(o.cycleBinding, device?.last_cycle_time_ms)
  const total = isNum(pass) && isNum(fail) ? pass + fail : 0
  const yieldPct = total > 0 ? Math.round((pass / total) * 1000) / 10 : null
  const status = fresh(o.statusBinding, readings, now, staleMs)
  let verdict = null
  if (status != null) verdict = status > 0 ? 'pass' : 'fail'
  else if (device?.last_ok === true) verdict = 'pass'
  else if (device?.last_ok === false) verdict = 'fail'
  return { pass, fail, cycleMs, yieldPct, verdict }
}

/** "12 s ago" - how long ago a frame was taken. Never negative. */
export function ageLabel(takenAtMs, now) {
  if (!Number.isFinite(takenAtMs) || !Number.isFinite(now)) return '—'
  const s = Math.floor((now - takenAtMs) / 1000)
  if (s < 5) return 'just now'
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86_400)} d ago`
}

export function panelEmptyText({ folder, canEdit, folderMissing = false }) {
  if (!folder) {
    return canEdit
      ? 'No image folder chosen. Use Edit scene to pick one.'
      : 'No image folder chosen for this camera.'
  }
  if (folderMissing) return `The folder ${folder} was not found in the image root.`
  return `No image yet in ${folder}.`
}
