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
import { DETAIL_FIELDS, HISTORY_FIELDS, counterSetup, guessColumns, historySetup, setupProblem, startingFilter } from './machineCard'
import styles from './TwinEditor.module.css'

const choiceFrom = (source) => ({
  datasourceId: source?.datasource_id ?? '',
  table: source?.table ?? '',
  tsCol: source?.ts_col ?? '',
  filterCol: source?.filter_col ?? '',
  filterVal: source?.filter_val ?? '',
})

const sourceFrom = (choice) => ({
  datasource_id: choice.datasourceId === '' ? null : Number(choice.datasourceId),
  table: choice.table,
  ts_col: choice.tsCol,
  filter_col: choice.filterCol || null,
  filter_val: choice.filterCol ? String(choice.filterVal) : null,
})

function formFrom(card) {
  const { counter: _, ...cols } = card?.cols ?? {}
  const counter = counterSetup(card)
  const past = historySetup(card)
  return {
    ...choiceFrom(card?.source),
    cols,
    counter: { ...choiceFrom(counter?.source), col: counter?.col ?? '', guess: false },
    history: { ...choiceFrom(past?.source), cols: past?.cols ?? {}, guess: false },
    // Only a table picked just now has its columns filled in for the user.
    guess: false,
  }
}

const chosen = (cols) => Object.fromEntries(Object.entries(cols).filter(([, column]) => column))
const allColumns = (cols) => [...new Set(Object.values(cols ?? {}).filter(Array.isArray).flat())]
const timeColumn = (times) => ['update_at', 'updated_at', 'ts'].find((c) => times.includes(c)) ?? times[0] ?? ''

function settingsFrom(form) {
  return {
    source: form.table ? sourceFrom(form) : undefined,
    cols: chosen(form.cols),
    counter: form.counter.table ? { source: sourceFrom(form.counter), col: form.counter.col } : undefined,
    history: form.history.table
      ? { source: sourceFrom(form.history), cols: chosen(form.history.cols) }
      : undefined,
  }
}

function problemWith(form) {
  if (form.filterCol && form.filterVal === '') return 'Choose the filter value.'
  const { counter, history } = form
  if (history.table) {
    if (!history.tsCol) return 'Choose the history date-and-time column.'
    if (history.filterCol && history.filterVal === '') return 'Choose the history filter value.'
  }
  if (counter.table) {
    if (!counter.tsCol) return 'Choose the counter date-and-time column.'
    if (!counter.col) return 'Choose the counter column.'
    if (counter.filterCol && counter.filterVal === '') return 'Choose the counter filter value.'
  }
  return setupProblem(settingsFrom(form))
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

/** One read: connection, table, time column and the row filter. */
function SourceFields({ listId, choice, catalogue, noTable, onTable, onChange }) {
  const t = useTranslation()
  const { datasourcesQuery, tablesQuery, columnsQuery, valuesQuery } = catalogue
  const tables = tablesQuery.data ?? []
  const missing = choice.filterCol && columnsQuery.data && !allColumns(columnsQuery.data).includes(choice.filterCol)
  return (
    <>
      <label className={styles.field}>
        <span>{t('Connection')}</span>
        <select value={choice.datasourceId} onChange={(e) => onTable(e.target.value, '')}>
          <option value="">{t('Follow header selection')}</option>
          {(datasourcesQuery.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <label className={styles.field}>
        <span>{t('Table')}</span>
        <select value={choice.table} onChange={(e) => onTable(choice.datasourceId, e.target.value)}>
          <option value="">{noTable}</option>
          {choice.table && !tables.some((x) => x.table === choice.table) && (
            <option value={choice.table}>{choice.table}</option>
          )}
          {tables.map((x) => <option key={x.table} value={x.table}>{x.label ?? x.table}</option>)}
        </select>
      </label>
      {tablesQuery.isError && <Alert severity="error">{apiErrorMessage(tablesQuery.error, t('Could not list tables.'))}</Alert>}
      {columnsQuery.isError && <Alert severity="error">{apiErrorMessage(columnsQuery.error, t('Could not list columns.'))}</Alert>}
      {choice.table && (
        <>
          <Columns label={t('Date-and-time column (required)')} value={choice.tsCol}
            names={columnsQuery.data?.datetime_columns ?? []} empty="—" onChange={(tsCol) => onChange({ tsCol })} />
          <Columns label={t('Filter column')} value={choice.filterCol} names={columnsQuery.data?.filter_columns ?? []}
            empty={t('None')} onChange={(filterCol) => onChange({ filterCol, filterVal: '' })} />
          {/* Typed or picked: a machine can be set up before its first row is written. */}
          {choice.filterCol && (
            <label className={styles.field}>
              <span>{t('Filter value')}</span>
              <input type="text" list={listId} value={choice.filterVal}
                onChange={(e) => onChange({ filterVal: e.target.value })} />
              <datalist id={listId}>
                {(valuesQuery.data ?? []).map((v) => <option key={v} value={v} />)}
              </datalist>
            </label>
          )}
          {missing && (
            <Alert severity="warning">{t('This table has no {column} column, so it cannot be filtered.', { column: choice.filterCol })}</Alert>
          )}
        </>
      )}
    </>
  )
}

/** Which tables a machine card reads, and which column fills each line of it. */
export default function MachineCardDialog({ open, value, onClose, onSave }) {
  const t = useTranslation()
  const [form, setForm] = useState(() => formFrom(value))
  useEffect(() => { if (open) setForm(formFrom(value)) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const setCounter = (patch) => setForm((f) => ({ ...f, counter: { ...f.counter, ...patch } }))
  // The counter and the history are their own reads, so changing the product table leaves them alone.
  const pickTable = (datasourceId, table) => setForm((f) => (
    { ...formFrom(null), counter: f.counter, history: f.history, datasourceId, table, guess: !!table }))
  const pickCounter = (datasourceId, table) => setCounter({ ...choiceFrom(null), datasourceId, table, col: '', guess: !!table })
  const setHistory = (patch) => setForm((f) => ({ ...f, history: { ...f.history, ...patch } }))
  const pickHistory = (datasourceId, table) => setHistory({ ...choiceFrom(null), datasourceId, table, cols: {}, guess: !!table })

  const catalogue = useBindingCatalogue({ open, form })
  const counted = useBindingCatalogue({ open, form: form.counter })
  const past = useBindingCatalogue({ open, form: form.history })
  const cols = catalogue.columnsQuery.data
  const counterCols = counted.columnsQuery.data
  const counterNames = allColumns(counterCols)
  const every = allColumns(cols)
  const times = cols?.datetime_columns ?? []
  const pastCols = past.columnsQuery.data
  const pastNames = allColumns(pastCols)
  // A filter column its own table does not have would make every read fail.
  const filterMissing = [[form, cols], [form.counter, counterCols], [form.history, pastCols]].some(
    ([choice, found]) => choice.table && choice.filterCol && found && !allColumns(found).includes(choice.filterCol))
  const problem = problemWith(form)

  useEffect(() => {
    if (!cols || !form.guess) return
    const { counter: _, ...found } = guessColumns(every)
    set({
      guess: false,
      cols: found,
      tsCol: timeColumn(times),
      filterCol: ['pos', 'station'].find((c) => cols.filter_columns?.includes(c)) ?? '',
    })
  }, [cols, form.guess]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!counterCols || !form.counter.guess) return
    setCounter({
      guess: false,
      tsCol: timeColumn(counterCols.datetime_columns ?? []),
      col: guessColumns(counterNames).counter ?? '',
      ...startingFilter(form, counterCols.filter_columns),
    })
  }, [counterCols, form.counter.guess]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pastCols || !form.history.guess) return
    const found = guessColumns(pastNames)
    setHistory({
      guess: false,
      tsCol: timeColumn(pastCols.datetime_columns ?? []),
      cols: Object.fromEntries(HISTORY_FIELDS.flatMap(([key]) => (found[key] ? [[key, found[key]]] : []))),
      ...startingFilter(form, pastCols.filter_columns),
    })
  }, [pastCols, form.history.guess]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // Keys typed here must not reach the editor's Delete / arrow shortcuts behind it.
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={(e) => e.stopPropagation()}>
      <DialogTitle>{t('Table and columns')}</DialogTitle>
      <DialogContent className={styles.dialogBody}>
        <h4 className={styles.dialogSection}>{t('Product details')}</h4>
        <SourceFields listId="machine-card-values" choice={form} catalogue={catalogue}
          noTable={t('Select a table…')} onTable={pickTable} onChange={set} />
        {DETAIL_FIELDS.map(([key, label]) => (
          <Columns key={key} label={t(label)} value={form.cols[key] ?? ''} names={every} empty={t('None')}
            onChange={(column) => set({ cols: { ...form.cols, [key]: column } })} />
        ))}
        <h4 className={styles.dialogSection}>{t('Counter')}</h4>
        <SourceFields listId="machine-card-counter-values" choice={form.counter} catalogue={counted}
          noTable={t('Not connected')} onTable={pickCounter} onChange={setCounter} />
        <Columns label={t('Counter column')} value={form.counter.col} names={counterNames} empty={t('None')}
          onChange={(col) => setCounter({ col })} />
        <h4 className={styles.dialogSection}>{t('Batch history')}</h4>
        <SourceFields listId="machine-card-history-values" choice={form.history} catalogue={past}
          noTable={t('Same as product details')} onTable={pickHistory} onChange={setHistory} />
        {form.history.table && HISTORY_FIELDS.map(([key, label]) => (
          <Columns key={key} label={t('History: {field}', { field: t(label) })} value={form.history.cols[key] ?? ''}
            names={pastNames} empty={t('None')}
            onChange={(column) => setHistory({ cols: { ...form.history.cols, [key]: column } })} />
        ))}
        {problem && <Alert severity="warning">{t(problem)}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="contained" disabled={!!problem || !!filterMissing} onClick={() => onSave(settingsFrom(form))}>{t('Save')}</Button>
      </DialogActions>
    </Dialog>
  )
}
