/**
 * setupModel - validation and payloads for the Config & setup page.
 *
 * Pure (no imports): exercised by `node --test`. The rules mirror the backend request models
 * (`models.Code`, `ParamDefIn`, `_host`); the server stays the authority and re-checks them.
 */

const CODE = /^[A-Za-z0-9_.-]{1,64}$/
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/

/** A number from a text box; null for empty, NaN for anything that is not a finite number. */
function num(text) {
  const t = String(text ?? '').trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : Number.NaN
}

export const emptyDef = () => ({ key: '', label: '', unit: '', min: '', max: '', step: '', default: '' })

/** The first problem with one definition row, or null. */
export function validateDef(row) {
  const name = row.key?.trim() || 'this row'
  if (!CODE.test(String(row.key ?? '').trim())) return 'Key must be 1-64 letters, digits, "." "-" or "_".'
  if (!String(row.label ?? '').trim()) return `Label is required for ${name}.`
  const lo = num(row.min); const hi = num(row.max); const step = num(row.step); const def = num(row.default)
  if (Number.isNaN(lo)) return `Minimum of ${name} must be a number.`
  if (Number.isNaN(hi)) return `Maximum of ${name} must be a number.`
  if (Number.isNaN(step)) return `Step of ${name} must be a number.`
  if (def == null || Number.isNaN(def)) return `Default of ${name} must be a number.`
  if (lo != null && hi != null && lo > hi) return `${name}: minimum must not be above maximum.`
  if (lo != null && def < lo) return `Default of ${name} is below its minimum.`
  if (hi != null && def > hi) return `Default of ${name} is above its maximum.`
  if (step != null && !(step > 0)) return `Step of ${name} must be greater than zero.`
  return null
}

/** `{ errors: { [rowIndex]: message } }` for a whole table, duplicate keys included. */
export function validateDefs(rows) {
  const errors = {}
  const seen = new Map()
  rows.forEach((r, i) => {
    const e = validateDef(r)
    if (e) errors[i] = e
    const key = String(r.key ?? '').trim()
    if (key) {
      if (seen.has(key)) {
        const first = seen.get(key)
        if (!(first in errors)) errors[first] = `Key ${key} is used more than once.`
        errors[i] = `Key ${key} is used more than once.`
      } else seen.set(key, i)
    }
  })
  return { errors }
}

/** `ParamDefIn[]` for the API: numbers, nulls where a box was left empty. */
export function defsPayload(rows) {
  return rows.map((r) => ({
    key: r.key.trim(),
    label: r.label.trim(),
    unit: String(r.unit ?? '').trim() || null,
    min_value: num(r.min),
    max_value: num(r.max),
    step_value: num(r.step),
    default_value: num(r.default),
  }))
}

const text = (v) => (v == null ? '' : String(v))

/** Editable rows (all text) from the definitions the server returns. */
export function defRows(defs) {
  return defs.map((d) => ({
    key: d.key, label: d.label, unit: text(d.unit), min: text(d.min_value), max: text(d.max_value),
    step: text(d.step_value), default: text(d.default_value),
  }))
}

/** The first problem with a camera's connection fields, or null. IP/port may be left empty. */
export function validateConnection({ name, ip_address: ip, port }) {
  if (!String(name ?? '').trim()) return 'Name is required.'
  const host = String(ip ?? '').trim()
  if (host && !HOST.test(host)) return 'Address may contain only letters, digits, "." and "-".'
  const p = String(port ?? '').trim()
  if (p !== '' && !(/^\d+$/.test(p) && Number(p) >= 1 && Number(p) <= 65535)) return 'Port must be a whole number from 1 to 65535.'
  return null
}
