/**
 * cameraParams - the picker form and the edit draft behind a camera's bound columns.
 *
 * The draft is what stops a value typed for one product landing on the next: it keeps the row's
 * key from the first keystroke, and each column's old value from that column's first keystroke.
 * A later poll never replaces them; the server refuses the write if either has moved.
 *
 * Pure (no imports): exercised by `node --test`. The server re-validates everything.
 */

export const MAX_COLUMNS = 100

const text = (v) => (v == null ? '' : String(v)).trim()

/** The running-SKU rule when the table has the columns for it, else one empty condition. */
export function defaultRules(columnNames, lineName) {
  return columnNames.includes('location') && columnNames.includes('status_code')
    ? [{ column: 'location', value: lineName ?? '' }, { column: 'status_code', value: 'on process' }]
    : [{ column: '', value: '' }]
}

/** What stops the binding being saved, or null. No matching row does not: the line may be idle. */
export function pickerProblem({ datasourceId, table, rows, columns, matched }) {
  if (!text(datasourceId)) return 'Choose a data source.'
  if (!text(table)) return 'Choose a table.'
  if (!rows?.length || rows.some((r) => !text(r.column) || !text(r.value))) return 'Finish the row rule.'
  if (new Set(rows.map((r) => r.column)).size !== rows.length) return 'Use each rule column once.'
  if (matched == null) return 'The row rule has not been checked yet.'
  if (matched > 1) return 'The rule matches several rows. Make it narrower.'
  if (!columns?.length) return 'Tick at least one column.'
  if (columns.length > MAX_COLUMNS) return 'Tick at most 100 columns.'
  return null
}

export const ruleList = (rows) => rows.map((r) => ({ column: r.column, value: text(r.value) }))

export function configPayload(form) {
  return {
    datasource_id: Number(form.datasourceId),
    table: form.table,
    rows: ruleList(form.rows),
    columns: [...form.columns],
  }
}

/** The scene with that camera's binding replaced, or null when the camera is gone. */
export function withCameraParams(doc, objectId, config) {
  const objects = doc?.objects ?? []
  if (!objects.some((o) => o.id === objectId && o.type === 'camera')) return null
  return {
    ...doc,
    objects: objects.map((o) => (o.id === objectId ? { ...o, options: { ...o.options, cameraParams: config } } : o)),
  }
}

export const displayText = (value) => (value == null ? '' : String(value))

/** Why the typed text cannot be written to this column, or null. */
export function inputProblem(column, typed) {
  if (typed === '') return column.nullable || column.kind === 'text' ? null : 'Cannot be empty.'
  if (column.kind === 'int') return /^\s*[+-]?\d+\s*$/.test(typed) ? null : 'Whole numbers only.'
  if (column.kind === 'float') return typed.trim() !== '' && Number.isFinite(Number(typed)) ? null : 'Enter a number.'
  if (column.kind === 'text' && column.max_length != null && typed.length > column.max_length) {
    return 'At most {count} characters.' // the caller passes {count: column.max_length}
  }
  return null
}

export const emptyDraft = () => ({ rowKey: null, values: {} })

export function editDraft(draft, data, name, typed) {
  const held = draft.values[name]
  const old = held ? held.old : data.columns.find((c) => c.name === name).value
  const values = { ...draft.values }
  if (typed === displayText(old)) delete values[name]
  else values[name] = { old, text: typed }
  if (Object.keys(values).length === 0) return emptyDraft()
  return { rowKey: draft.rowKey ?? data.row_key, values }
}

const sameKey = (a, b) => !!a && !!b
  && Object.keys(a).length === Object.keys(b).length
  && Object.entries(a).every(([k, v]) => b[k] === v)

/** 'clean' | 'dirty' | 'product-changed' (another row now) | 'value-changed' (same row, moved on). */
export function draftState(draft, data) {
  const edits = Object.entries(draft.values)
  if (edits.length === 0) return 'clean'
  if (!sameKey(draft.rowKey, data.row_key)) return 'product-changed'
  const moved = edits.some(([name, edit]) => {
    const column = data.columns.find((c) => c.name === name)
    return !column || column.missing || !!column.locked || column.value !== edit.old
  })
  return moved ? 'value-changed' : 'dirty'
}

export function writePayload(draft, data) {
  return {
    row_key: draft.rowKey,
    changes: Object.entries(draft.values).map(([column, { old, text: typed }]) => {
      const nullable = data.columns.find((c) => c.name === column)?.nullable
      return { column, old, new: typed === '' && nullable ? null : typed }
    }),
  }
}
