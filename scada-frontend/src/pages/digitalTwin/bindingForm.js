/**
 * The binding dialog's form <-> the Monitor binding shape
 * `{datasource_id, table, value_col, filter_col, filter_val, ts_col}`.
 *
 * Pure so the rules can be tested: what a binding must have to be saved, and what a
 * speed binding must have on top of that.
 */

const str = (v) => (v === '' || v == null ? null : v)

export function emptyForm() {
  return { datasourceId: '', table: '', valueCol: '', tsCol: '', filterCol: '', filterVal: '' }
}

export function formFromBinding(b) {
  if (!b) return emptyForm()
  return {
    datasourceId: b.datasource_id ?? '',
    table: b.table ?? '',
    valueCol: b.value_col ?? '',
    tsCol: b.ts_col ?? '',
    filterCol: b.filter_col ?? '',
    filterVal: b.filter_val ?? '',
  }
}

/** No table means no connection at all: null, which clears the binding. */
export function bindingFromForm(f) {
  if (!f.table) return null
  return {
    datasource_id: f.datasourceId === '' ? null : Number(f.datasourceId),
    table: f.table,
    value_col: f.valueCol,
    filter_col: str(f.filterCol),
    filter_val: f.filterCol ? str(f.filterVal) : null,
    ts_col: str(f.tsCol),
  }
}

/**
 * Why this form cannot be saved, or '' when it can.
 *
 * `requireTs`: a speed binding without a timestamp column has no way to tell a live
 * reading from a stale one, and the scene treats a reading with no timestamp as "no
 * data" (never as a speed), so such a binding could only ever show a stopped belt.
 */
export function bindingProblem(f, { requireTs = false } = {}) {
  if (!f.table) return ''
  if (!f.valueCol) return 'Pick the value column.'
  if (requireTs && !f.tsCol) return 'Pick the timestamp column: without it a reading cannot be told from a stale one.'
  if (!f.tsCol && (!f.filterCol || f.filterVal === '')) {
    return 'Without a timestamp column, pick a filter column and value - otherwise the newest row is arbitrary.'
  }
  return ''
}

/** The patch that switches an object's speed mode, keeping what was typed. */
export function speedModePatch(obj, mode) {
  const cur = obj.options?.speed ?? { mode: 'fixed', value: 0 }
  return { options: { speed: { ...cur, mode } } }
}
