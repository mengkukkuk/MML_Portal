/**
 * targetForm - the "Write to data source" mapping of one camera, as a form.
 *
 * Pure (no imports): exercised by `node --test`. The server re-validates everything against the
 * live schema; this only catches what can be seen without it, and words the preview.
 */

const OPTIONAL = ['sku_col', 'recipe_id_col', 'recipe_label_col']
const text = (v) => (v == null ? '' : String(v)).trim()

export const emptyTarget = () => ({
  datasource_id: '', table_name: '', key_col: '', key_val: '',
  param_columns: {}, sku_col: '', recipe_id_col: '', recipe_label_col: '',
})

/** A stored target read back into form text. */
export function formFromTarget(t) {
  if (!t) return emptyTarget()
  return {
    datasource_id: String(t.datasource_id), table_name: t.table_name, key_col: t.key_col, key_val: t.key_val,
    param_columns: { ...(t.param_columns ?? {}) },
    sku_col: t.sku_col ?? '', recipe_id_col: t.recipe_id_col ?? '', recipe_label_col: t.recipe_label_col ?? '',
  }
}

/** `{ errors: string[] }`. `columns` is the table's column list, or null while it loads. */
export function validateTarget(t, columns) {
  const errors = []
  if (!text(t.datasource_id)) errors.push('Choose a data source.')
  if (!text(t.table_name)) errors.push('Choose a table.')
  if (!text(t.key_col)) errors.push('Choose the key column.')
  if (!text(t.key_val)) errors.push('Enter the key value of the row to update.')

  const mapped = Object.entries(t.param_columns ?? {}).filter(([, c]) => text(c))
  if (mapped.length === 0) errors.push('Map at least one parameter to a column.')

  const chosen = [...mapped.map(([, c]) => text(c)), ...OPTIONAL.map((f) => text(t[f])).filter(Boolean)]
  const key = text(t.key_col)
  if (key && chosen.includes(key)) errors.push(`The key column "${key}" cannot also hold a value.`)
  const dup = chosen.find((c, i) => chosen.indexOf(c) !== i)
  if (dup) errors.push(`Column "${dup}" is used more than once.`)

  if (columns) {
    const known = new Set(columns.map((c) => c.name))
    for (const c of [key, ...chosen].filter(Boolean)) {
      if (!known.has(c)) errors.push(`Column "${c}" does not exist in this table.`)
    }
  }
  return { errors: [...new Set(errors)] }
}

/** `SetupTargetIn` for the API: numbers, trimmed text, empty optionals as null, filled rows only. */
export function targetPayload(t) {
  return {
    datasource_id: Number(t.datasource_id),
    table_name: text(t.table_name),
    key_col: text(t.key_col),
    key_val: text(t.key_val),
    param_columns: Object.fromEntries(Object.entries(t.param_columns ?? {}).filter(([, c]) => text(c)).map(([k, c]) => [k, text(c)])),
    sku_col: text(t.sku_col) || null,
    recipe_id_col: text(t.recipe_id_col) || null,
    recipe_label_col: text(t.recipe_label_col) || null,
  }
}

/** True unless exactly one row matched: the write is refused by the server in every other case. */
export const previewBlocked = (p) => !p || p.matched !== 1

const val = (v) => (v == null ? '—' : String(v))

/** The preview as readable lines: a blocking line first when the key is wrong, then changes, then warnings. */
export function previewLines(p) {
  const lines = []
  if (p.matched !== 1) lines.push(`Key matched ${p.matched} rows — nothing will be written`)
  for (const c of p.changes ?? []) {
    lines.push(`${p.table} · where ${p.key_col} = ${p.key_val} · ${c.column}: ${val(c.old)} → ${val(c.new)}`)
  }
  for (const w of p.warnings ?? []) lines.push(`Warning: ${w}`)
  return lines
}
