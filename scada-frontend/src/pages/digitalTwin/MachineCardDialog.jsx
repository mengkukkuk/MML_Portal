import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { useBindingCatalogue } from '../monitor/useBindingCatalogue'
import { CARD_FIELDS, HISTORY_FIELDS, cardProblem, guessColumns } from './machineCard'
import styles from './TwinEditor.module.css'

function formFrom(card) {
  const source = card?.source
  return {
    datasourceId: source?.datasource_id ?? '',
    table: source?.table ?? '',
    tsCol: source?.ts_col ?? '',
    filterCol: source?.filter_col ?? '',
    filterVal: source?.filter_val ?? '',
    cols: card?.cols ?? {},
    historyTable: card?.history?.table ?? '',
    historyTs: card?.history?.ts_col ?? '',
    historyCols: card?.history?.cols ?? {},
    // Only a table picked just now has its columns filled in for the user.
    guess: false,
    guessHistory: false,
  }
}

const chosen = (cols) => Object.fromEntries(Object.entries(cols).filter(([, column]) => column))
const allColumns = (cols) => [...new Set(Object.values(cols ?? {}).filter(Array.isArray).flat())]
const timeColumn = (times) => ['update_at', 'updated_at', 'ts'].find((c) => times.includes(c)) ?? times[0] ?? ''

function settingsFrom(form) {
  return {
    source: {
      datasource_id: form.datasourceId === '' ? null : Number(form.datasourceId),
      table: form.table,
      ts_col: form.tsCol,
      filter_col: form.filterCol || null,
      filter_val: form.filterCol ? String(form.filterVal) : null,
    },
    cols: chosen(form.cols),
    history: form.historyTable
      ? { table: form.historyTable, ts_col: form.historyTs, cols: chosen(form.historyCols) }
      : undefined,
  }
}

function problemWith(form) {
  if (form.filterCol && form.filterVal === '') return 'Choose the filter value.'
  if (form.historyTable && !form.historyTs) return 'Choose the history date-and-time column.'
  return cardProblem(settingsFrom(form))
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

/** Which table a machine card reads, and which column fills each line of it. */
export default function MachineCardDialog({ open, value, onClose, onSave }) {
  const t = useTranslation()
  const [form, setForm] = useState(() => formFrom(value))
  useEffect(() => { if (open) setForm(formFrom(value)) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const pickTable = (datasourceId, table) => setForm({ ...formFrom(null), datasourceId, table, guess: !!table })
  const pickHistory = (historyTable) => set({ historyTable, historyTs: '', historyCols: {}, guessHistory: !!historyTable })

  const { datasourcesQuery, tablesQuery, columnsQuery, valuesQuery } = useBindingCatalogue({ open, form })
  const cols = columnsQuery.data
  const every = allColumns(cols)
  const times = cols?.datetime_columns ?? []
  // The same catalogue, asked about the history table.
  const past = useBindingCatalogue({
    open: open && !!form.historyTable, form: { datasourceId: form.datasourceId, table: form.historyTable, filterCol: '' },
  }).columnsQuery
  const pastNames = allColumns(past.data)
  const pastTimes = past.data?.datetime_columns ?? []
  const filterMissing = form.filterCol && past.data && !pastNames.includes(form.filterCol)
  const problem = problemWith(form)

  useEffect(() => {
    if (!cols || !form.guess) return
    set({
      guess: false,
      cols: guessColumns(every),
      tsCol: timeColumn(times),
      filterCol: ['pos', 'station'].find((c) => cols.filter_columns?.includes(c)) ?? '',
    })
  }, [cols, form.guess]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!past.data || !form.guessHistory) return
    const found = guessColumns(pastNames)
    set({
      guessHistory: false,
      historyTs: timeColumn(pastTimes),
      historyCols: Object.fromEntries(HISTORY_FIELDS.flatMap(([key]) => (found[key] ? [[key, found[key]]] : []))),
    })
  }, [past.data, form.guessHistory]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // Keys typed here must not reach the editor's Delete / arrow shortcuts behind it.
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={(e) => e.stopPropagation()}>
      <DialogTitle>{t('Table and columns')}</DialogTitle>
      <DialogContent className={styles.dialogBody}>
        <label className={styles.field}>
          <span>{t('Connection')}</span>
          <select value={form.datasourceId} onChange={(e) => pickTable(e.target.value, '')}>
            <option value="">{t('Follow header selection')}</option>
            {(datasourcesQuery.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('Table')}</span>
          <select value={form.table} onChange={(e) => pickTable(form.datasourceId, e.target.value)}>
            <option value="">{t('Select a table…')}</option>
            {form.table && !(tablesQuery.data ?? []).some((x) => x.table === form.table) && (
              <option value={form.table}>{form.table}</option>
            )}
            {(tablesQuery.data ?? []).map((x) => <option key={x.table} value={x.table}>{x.label ?? x.table}</option>)}
          </select>
        </label>
        {tablesQuery.isError && <Alert severity="error">{apiErrorMessage(tablesQuery.error, t('Could not list tables.'))}</Alert>}
        {columnsQuery.isError && <Alert severity="error">{apiErrorMessage(columnsQuery.error, t('Could not list columns.'))}</Alert>}
        <Columns label={t('Date-and-time column (required)')} value={form.tsCol} names={times} empty="—"
          onChange={(tsCol) => set({ tsCol })} />
        <Columns label={t('Filter column')} value={form.filterCol} names={cols?.filter_columns ?? []} empty={t('None')}
          onChange={(filterCol) => set({ filterCol, filterVal: '' })} />
        {/* Typed or picked: a machine can be set up before its first row is written. */}
        {form.filterCol && (
          <label className={styles.field}>
            <span>{t('Filter value')}</span>
            <input type="text" list="machine-card-values" value={form.filterVal}
              onChange={(e) => set({ filterVal: e.target.value })} />
            <datalist id="machine-card-values">
              {(valuesQuery.data ?? []).map((v) => <option key={v} value={v} />)}
            </datalist>
          </label>
        )}
        {CARD_FIELDS.map(([key, label]) => (
          <Columns key={key} label={t(label)} value={form.cols[key] ?? ''} names={every} empty={t('None')}
            onChange={(column) => set({ cols: { ...form.cols, [key]: column } })} />
        ))}
        <label className={styles.field}>
          <span>{t('Batch history table')}</span>
          <select value={form.historyTable} onChange={(e) => pickHistory(e.target.value)}>
            <option value="">{t('Same as above')}</option>
            {form.historyTable && !(tablesQuery.data ?? []).some((x) => x.table === form.historyTable) && (
              <option value={form.historyTable}>{form.historyTable}</option>
            )}
            {(tablesQuery.data ?? []).map((x) => <option key={x.table} value={x.table}>{x.label ?? x.table}</option>)}
          </select>
        </label>
        {form.historyTable && (
          <>
            <Columns label={t('History date-and-time column')} value={form.historyTs} names={pastTimes} empty="—"
              onChange={(historyTs) => set({ historyTs })} />
            {HISTORY_FIELDS.map(([key, label]) => (
              <Columns key={key} label={t('History: {field}', { field: t(label) })} value={form.historyCols[key] ?? ''}
                names={pastNames} empty={t('None')}
                onChange={(column) => set({ historyCols: { ...form.historyCols, [key]: column } })} />
            ))}
            {filterMissing && (
              <Alert severity="warning">{t('The history table has no {column} column, so it cannot be filtered.', { column: form.filterCol })}</Alert>
            )}
          </>
        )}
        {problem && <Alert severity="warning">{t(problem)}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="contained" disabled={!!problem || !!filterMissing} onClick={() => onSave(settingsFrom(form))}>{t('Save')}</Button>
      </DialogActions>
    </Dialog>
  )
}
