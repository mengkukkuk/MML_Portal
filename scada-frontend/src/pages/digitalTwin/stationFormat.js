/** Number formats shared by the station panel, the Live Stations board and the setup tab. */
export const count = (v) => (v == null ? '—' : v.toLocaleString('en-US'))
export const percent = (v) => (v == null ? '—' : `${v.toFixed(1)}%`)
export const ms = (v) => (v == null ? '—' : `${v.toFixed(1)} ms`)
