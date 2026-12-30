/** Number formats shared by the station panel, the Live Stations board and the setup tab. */
export const count = (v) => (v == null ? '—' : v.toLocaleString('en-US'))
export const percent = (v) => (v == null ? '—' : `${v.toFixed(1)}%`)
/** A counter reads better grouped; anything else is shown as it is stored. */
export const grouped = (text) => (/^-?\d+$/.test(text ?? '') ? Number(text).toLocaleString('en-US') : text)
/** A stored time text in the reader's own format, or as it is when it is not a time. */
export function when(text) {
  if (!text) return null
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? text : at.toLocaleString()
}
export const ms = (v) => (v == null ? '—' : `${v.toFixed(1)} ms`)
