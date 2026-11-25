/**
 * Pure logic behind the Batch Production Summary block (and its Excel sheet),
 * over rows of the plant's `v_batch_production_summary` view.
 */

/** The block's own URL params, apart from the report filter bar's. */
export const BP_PREFIX = 'bp_'
export const BP_KEYS = ['preset', 'start', 'end', 'location'].map((k) => BP_PREFIX + k)

/** Column groups: each has `<key>`, `<key>_loss` and `<key>_loss_percent`. */
export const GROUPS = [
  { key: 'stick', label: 'Stick' },
  { key: 'pack', label: 'Pack' },
  { key: 'carton', label: 'Carton' },
]

/**
 * The view reports 0% when the total is 0, even with losses counted. That is
 * "can't be calculated", so it comes back null and renders as a dash.
 */
export function lossPercent(total, percent) {
  if (!Number(total) || percent == null) return null
  return Number(percent)
}

export function locationOptions(rows = [], selected = []) {
  const found = rows.map((r) => r.location).filter(Boolean)
  return [...new Set([...found, ...selected])].sort((a, b) => a.localeCompare(b))
}

export function filterByLocation(rows = [], selected = []) {
  if (!selected.length) return rows
  return rows.filter((r) => selected.includes(r.location))
}

export function batchKey(r) {
  return `${r.datasource_id ?? ''}:${r.location ?? ''}:${r.batch_id}`
}

/**
 * The Excel sheet's columns. Flat headers rather than the screen's two heading
 * rows, so the sheet sorts and pivots.
 */
export function exportColumns(rows = []) {
  const multiSource = new Set(rows.map((r) => r.datasource_id ?? null)).size > 1
  return [
    { header: 'Batch', key: 'batch_id', width: 10 },
    ...(multiSource ? [{ header: 'Source', key: 'datasource_name', width: 20 }] : []),
    ...(rows.some((r) => r.location) ? [{ header: 'Location', key: 'location', width: 16 }] : []),
    { header: 'Start', key: 'created_at', width: 20 },
    { header: 'End', key: 'updated_at', width: 20 },
    ...GROUPS.flatMap((g) => [
      { header: `${g.label} total`, key: g.key, width: 14 },
      { header: `${g.label} loss`, key: `${g.key}_loss`, width: 14 },
      { header: `${g.label} % loss`, key: `${g.key}_loss_percent`, width: 14 },
    ]),
  ]
}

export function exportRows(rows, formatTime) {
  return rows.map((r) => ({
    ...r,
    created_at: formatTime(r.created_at),
    updated_at: formatTime(r.updated_at),
    ...Object.fromEntries(GROUPS.map((g) => [
      `${g.key}_loss_percent`, lossPercent(r[g.key], r[`${g.key}_loss_percent`]),
    ])),
  }))
}
