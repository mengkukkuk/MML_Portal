import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { useBindingCatalogue } from '../monitor/useBindingCatalogue'
import { MAX_COLS, MAX_KEY_COLS, MAX_TAGS, sourceColumns } from './workflow'
import styles from './TwinEditor.module.css'

const RULE_TEXT = [
  ['count', 'A count column goes up'],
  ['row', 'A new row arrives'],
  ['trigger', 'An on/off column turns on'],
]
const MAX_LABEL_CHARS = 24
const NO_COLUMNS = { tsCol: '', filterCol: '', filterVal: '', valueCol: '', keyCols: ['', ''], tags: [], resultCol: '' }

function formFrom(wf) {
  const source = wf?.source
  return {
    datasourceId: source?.datasource_id ?? '',
    table: source?.table ?? '',
    tsCol: source?.ts_col ?? '',
    filterCol: source?.filter_col ?? '',
    filterVal: source?.filter_val ?? '',
    rule: wf?.rule ?? 'count',
    valueCol: wf?.valueCol ?? '',
    keyCols: Array.from({ length: MAX_KEY_COLS }, (_, i) => wf?.keyCols?.[i] ?? ''),
    tags: wf?.tags ?? [],
    resultCol: wf?.resultCol ?? '',
  }
}

function settingsFrom(form) {
  return {
    source: {
      datasource_id: form.datasourceId === '' ? null : Number(form.datasourceId),
      table: form.table,
      ts_col: form.tsCol,
      filter_col: form.filterCol || null,
      filter_val: form.filterCol ? String(form.filterVal) : null,
    },
    rule: form.rule,
    valueCol: form.rule === 'row' ? undefined : form.valueCol || undefined,
    keyCols: form.rule === 'count' ? [...new Set(form.keyCols.filter(Boolean))] : [],
    tags: form.tags.filter((t) => t.col).map((t) => ({ col: t.col, label: (t.label.trim() || t.col).slice(0, MAX_LABEL_CHARS) })),
    resultCol: form.resultCol || undefined,
  }
}

function problemWith(form) {
  if (!form.table || !form.tsCol) return 'Choose a table and timestamp column.'
  if (form.filterCol && form.filterVal === '') return 'Choose the filter value.'
  if (form.rule !== 'row' && !form.valueCol) return form.rule === 'trigger' ? 'Choose the on/off column.' : 'Choose the count column.'
  if (sourceColumns(settingsFrom(form)).length > MAX_COLS) return `Use at most ${MAX_COLS} different columns.`
  return ''
}

function Columns({ label, value, names, empty, onChange }) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {value && !names.includes(value) && <option value={value}>{value}</option>}
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  )
}

/** Which table a workflow machine reads, when it releases, and what goes on the tag. */
export default function WorkflowSourceDialog({ open, value, onClose, onSave }) {
  const [form, setForm] = useState(() => formFrom(value))
  useEffect(() => { if (open) setForm(formFrom(value)) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const { datasourcesQuery, tablesQuery, columnsQuery, valuesQuery } = useBindingCatalogue({ open, form })
  const cols = columnsQuery.data
  const every = [...new Set(Object.values(cols ?? {}).filter(Array.isArray).flat())]
  const counted = form.rule === 'trigger'
    ? [...new Set([...(cols?.bool_columns ?? []), ...(cols?.value_columns ?? [])])]
    : cols?.value_columns ?? []
  const values = valuesQuery.data ?? []
  const problem = problemWith(form)

  const setTag = (i, patch) => set({ tags: form.tags.map((t, j) => (i === j ? { ...t, ...patch } : t)) })
  const setKey = (i, v) => set({ keyCols: form.keyCols.map((k, j) => (i === j ? v : k)) })

  return (
    // Keys typed here must not reach the editor's Delete / arrow shortcuts behind it.
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={(e) => e.stopPropagation()}>
      <DialogTitle>Table and columns</DialogTitle>
      <DialogContent className={styles.dialogBody}>
        <label className={styles.field}>
          <span>Connection</span>
          <select
            value={form.datasourceId}
            onChange={(e) => set({ datasourceId: e.target.value, table: '', ...NO_COLUMNS })}
          >
            <option value="">Follow header selection</option>
            {(datasourcesQuery.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>Table</span>
          <select value={form.table} onChange={(e) => set({ table: e.target.value, ...NO_COLUMNS })}>
            <option value="">Select a table…</option>
            {form.table && !(tablesQuery.data ?? []).some((t) => t.table === form.table) && (
              <option value={form.table}>{form.table}</option>
            )}
            {(tablesQuery.data ?? []).map((t) => <option key={t.table} value={t.table}>{t.label ?? t.table}</option>)}
          </select>
        </label>
        {tablesQuery.isError && <Alert severity="error">{apiErrorMessage(tablesQuery.error, 'Could not list tables.')}</Alert>}
        {columnsQuery.isError && <Alert severity="error">{apiErrorMessage(columnsQuery.error, 'Could not list columns.')}</Alert>}
        {/* Date-and-time only: a date or a time alone cannot put rows in order. */}
        <Columns label="Timestamp column (required)" value={form.tsCol} names={cols?.datetime_columns ?? []} empty="—"
          onChange={(tsCol) => set({ tsCol })} />
        {cols && !cols.datetime_columns?.length && (
          <Alert severity="warning">This table has no date-and-time column, so a machine cannot read it.</Alert>
        )}
        <Columns label="Filter column" value={form.filterCol} names={cols?.filter_columns ?? []} empty="None"
          onChange={(filterCol) => set({ filterCol, filterVal: '' })} />
        {form.filterCol && (
          <Columns label="Filter value" value={form.filterVal} names={values} empty="Select…"
            onChange={(filterVal) => set({ filterVal })} />
        )}

        <label className={styles.field}>
          <span>Release a product when</span>
          <select value={form.rule} onChange={(e) => set({ rule: e.target.value, valueCol: '' })}>
            {RULE_TEXT.map(([rule, text]) => <option key={rule} value={rule}>{text}</option>)}
          </select>
        </label>
        {form.rule === 'row' ? (
          <Alert severity="info">For tables that only add rows: a row edited in place counts again.</Alert>
        ) : (
          <Columns label={form.rule === 'trigger' ? 'On/off column' : 'Count column'} value={form.valueCol}
            names={counted} empty="—" onChange={(valueCol) => set({ valueCol })} />
        )}
        {form.rule === 'count' && form.keyCols.map((key, i) => (
          <Columns key={i} label={i === 0 ? 'Columns that identify a row (for example batch and SKU)' : 'Second identifying column'}
            value={key} names={every} empty="None" onChange={(v) => setKey(i, v)} />
        ))}

        {form.rule === 'count' && form.table && !form.keyCols.some(Boolean) && (
          <Alert severity="warning">
            With no identifying column only the newest row is watched. If rows for different batches take turns,
            products come out by mistake.
          </Alert>
        )}

        <div className={styles.field}><span>Tag lines (up to {MAX_TAGS})</span></div>
        {form.tags.map((tag, i) => (
          <div key={i} className={styles.tagRow}>
            <label className={styles.field}>
              <span>Label</span>
              <input type="text" value={tag.label} maxLength={MAX_LABEL_CHARS} placeholder={tag.col}
                onChange={(e) => setTag(i, { label: e.target.value })} />
            </label>
            <Columns label="Column" value={tag.col} names={every} empty="—" onChange={(col) => setTag(i, { col })} />
            <button type="button" className={styles.smallButton} aria-label={`Remove tag line ${i + 1}`}
              onClick={() => set({ tags: form.tags.filter((_, j) => j !== i) })}>×</button>
          </div>
        ))}
        <button type="button" className={styles.smallButton} disabled={form.tags.length >= MAX_TAGS}
          onClick={() => set({ tags: [...form.tags, { label: '', col: '' }] })}>Add tag line</button>
        <Columns label="Result column (optional, colours the tag pass or fail)" value={form.resultCol}
          names={every} empty="None" onChange={(resultCol) => set({ resultCol })} />

        {problem && <Alert severity="warning">{problem}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!!problem} onClick={() => onSave(settingsFrom(form))}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
