import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { useQuery } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import { fetchPrimaryRows } from '@/api/schema'
import { useTranslation } from '@/i18n'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { useBindingCatalogue } from '../monitor/useBindingCatalogue'
import { useModelLibrary } from './ModelLibraryProvider'
import {
  MAX_TYPES, MAX_TYPE_CHARS, STANDARD_MODEL, productModels, readRunningName, typeRows, typesForColumn, typesFrom,
} from './productTypes'
import styles from './TwinEditor.module.css'

const VALUE_LIMIT = 500 // what useBindingCatalogue asks for

/** `suggest` is where the Machine card reads the product name: the start of an empty mapping. */
function formFrom(wf, suggest) {
  const { typeSource: source, typeCol } = wf?.typeSource ? wf : suggest ?? {}
  return {
    datasourceId: source?.datasource_id ?? '',
    table: source?.table ?? '',
    tsCol: source?.ts_col ?? '',
    filterCol: source?.filter_col ?? '',
    filterVal: source?.filter_val ?? '',
    typeCol: typeCol ?? '',
    types: wf?.types ?? [],
    otherModel: wf?.otherModel ?? STANDARD_MODEL,
    otherColor: wf?.otherColor,
    added: [],
    draft: '',
  }
}

/** Every product design, under its production line or category. */
function ModelSelect({ label, value, models, empty, onChange }) {
  const t = useTranslation()
  const lines = new Map()
  for (const model of models.values()) lines.set(model.line, [...(lines.get(model.line) ?? []), model])
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {empty && <option value="">{empty}</option>}
      {value && !models.has(value) && <option value={value}>{t('Model unavailable')}</option>}
      {[...lines].map(([line, list]) => (
        <optgroup key={line} label={t(line)}>
          {list.map((model) => <option key={model.key} value={model.key}>{t(model.label)}</option>)}
        </optgroup>
      ))}
    </select>
  )
}

const uploaded = (key) => key.startsWith('glb:') // keeps its own materials, so takes no colour

/** A row's model and, for a design that takes one, the colour it comes out in. */
function ModelPick({ name, model, color, models, empty, onModel, onColor }) {
  const t = useTranslation()
  const base = models.get(model)?.color
  return (
    <div className={styles.mapPick}>
      <ModelSelect label={name} value={model} models={models} empty={empty} onChange={onModel} />
      <input type="color" aria-label={`${t('Colour')} · ${name}`} disabled={!base}
        value={(base && color) || base || '#808080'}
        title={t(base ? 'Colour' : uploaded(model) ? 'Uploaded models keep their own colours.' : 'Choose a model first.')}
        onChange={(e) => onColor(e.target.value)} />
      <button type="button" aria-label={`${t('Use the model’s colour')} · ${name}`} title={t('Use the model’s colour')}
        disabled={!base || !color} onClick={() => onColor(undefined)}>×</button>
    </div>
  )
}

/** Columns that can hold a product name: anything but dates. */
function plainColumns(cols) {
  const dates = new Set([...(cols?.ts_columns ?? []), ...(cols?.datetime_columns ?? [])])
  return [...new Set([...(cols?.filter_columns ?? []), ...(cols?.value_columns ?? [])])].filter((n) => !dates.has(n))
}

const timeColumn = (times = []) => ['update_at', 'updated_at', 'ts'].find((c) => times.includes(c)) ?? times[0] ?? ''

function ColumnSelect({ value, names, empty, onChange }) {
  const t = useTranslation()
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty ?? t('Select…')}</option>
      {value && !names.includes(value) && <option value={value}>{value}</option>}
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  )
}

/** The name the machine would release right now, so a wrong table or filter shows before anything rides the belt. */
function RunningName({ open, typeSource, typeCol, types }) {
  const t = useTranslation()
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const { data: name, error } = useQuery({
    queryKey: ['twin-running-name', typeSource, typeCol, selectionKey],
    enabled: open,
    retry: false,
    refetchInterval: 5000,
    queryFn: () => readRunningName(fetchPrimaryRows, typeSource, typeCol),
  })
  if (error) return <Alert severity="error">{apiErrorMessage(error, t('Could not read the product name.'))}</Alert>
  if (name === null) return <Alert severity="error">{t('Could not read the product name.')}</Alert>
  if (name === undefined) return null
  if (!name) return <Alert severity="warning">{t('No product name in the newest row.')}</Alert>
  const mapped = types.some((x) => x.value === name)
  return (
    <Alert severity={mapped ? 'success' : 'info'}>
      {t('Running now')}: <strong>{name}</strong>{!mapped && ` · ${t('Not mapped')}`}
    </Alert>
  )
}

/** Which table says what is running, and the model and colour each product name comes out as. */
export default function ProductMapDialog({ open, value, suggest, onClose, onSave }) {
  const t = useTranslation()
  const { categories } = useModelLibrary()
  const models = productModels(categories)
  const [form, setForm] = useState(() => formFrom(value, suggest))
  useEffect(() => { if (open) setForm(formFrom(value, suggest)) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  // The catalogue lists the distinct values of its "filter column": once for the names, once for the row filter.
  const { datasourcesQuery, tablesQuery, columnsQuery, valuesQuery } = useBindingCatalogue({
    open,
    form: { datasourceId: form.datasourceId, table: form.table, filterCol: form.typeCol },
  })
  const filterValues = useBindingCatalogue({
    open,
    form: { datasourceId: form.datasourceId, table: form.table, filterCol: form.filterCol },
  }).valuesQuery.data ?? []
  const cols = columnsQuery.data
  const names = plainColumns(cols)
  const tsCol = form.tsCol || timeColumn(cols?.datetime_columns)
  const typeSource = {
    datasource_id: form.datasourceId === '' ? null : Number(form.datasourceId),
    table: form.table,
    ts_col: tsCol,
    filter_col: form.filterCol || null,
    filter_val: form.filterCol ? String(form.filterVal) : null,
  }
  const complete = !!(form.table && tsCol && form.typeCol && (!form.filterCol || form.filterVal !== ''))
  // A new table starts over: its columns, its filter, and what was mapped under them.
  const pickTable = (patch) => set({ ...patch, tsCol: '', filterCol: '', filterVal: '', typeCol: '', types: [], added: [] })

  const values = valuesQuery.data ?? []
  const rows = typeRows([...values, ...form.added], form.types)
  const mapped = typesFrom(rows)
  // Changed in place: a row must not move while its colour is being picked.
  const pick = (row, patch) => set({
    types: form.types.some((x) => x.value === row.value)
      ? form.types.map((x) => (x.value === row.value ? { ...x, ...patch } : x))
      : [...form.types, { ...row, ...patch }],
  })
  const add = () => {
    const name = form.draft.trim()
    if (name) set({ added: [...form.added, name], draft: '' })
  }

  let problem = ''
  if (!form.table || !tsCol) problem = 'Choose a table and timestamp column.'
  else if (form.filterCol && form.filterVal === '') problem = 'Choose the filter value.'
  else if (!form.typeCol) problem = 'Choose the product name column.'
  else if (mapped.length > MAX_TYPES) problem = `Map at most ${MAX_TYPES} values.`

  return (
    // Keys typed here must not reach the editor's Delete / arrow shortcuts behind it.
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={(e) => e.stopPropagation()}>
      <DialogTitle>{t('Products by type')}</DialogTitle>
      <DialogContent className={styles.dialogBody}>
        <label className={styles.field}>
          <span>{t('Connection')}</span>
          <select value={form.datasourceId} onChange={(e) => pickTable({ datasourceId: e.target.value, table: '' })}>
            <option value="">{t('Follow header selection')}</option>
            {(datasourcesQuery.data ?? []).map((ds) => <option key={ds.id} value={ds.id}>{ds.name}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('Table')}</span>
          <select value={form.table} onChange={(e) => pickTable({ table: e.target.value })}>
            <option value="">{t('Select a table…')}</option>
            {form.table && !(tablesQuery.data ?? []).some((x) => x.table === form.table) && (
              <option value={form.table}>{form.table}</option>
            )}
            {(tablesQuery.data ?? []).map((x) => <option key={x.table} value={x.table}>{x.label ?? x.table}</option>)}
          </select>
        </label>
        {tablesQuery.isError && <Alert severity="error">{apiErrorMessage(tablesQuery.error, t('Could not list tables.'))}</Alert>}
        {columnsQuery.isError && <Alert severity="error">{apiErrorMessage(columnsQuery.error, t('Could not list columns.'))}</Alert>}
        {form.table && (
          <>
            <label className={styles.field}>
              <span>{t('Product name column')}</span>
              <ColumnSelect value={form.typeCol} names={names}
                onChange={(typeCol) => set({ typeCol, types: typesForColumn(value, typeCol), added: [] })} />
            </label>
            <label className={styles.field}>
              <span>{t('Date-and-time column (required)')}</span>
              <ColumnSelect value={tsCol} names={cols?.datetime_columns ?? []} empty="—" onChange={(v) => set({ tsCol: v })} />
            </label>
            <label className={styles.field}>
              <span>{t('Filter column')}</span>
              <ColumnSelect value={form.filterCol} names={cols?.filter_columns ?? []} empty={t('None')}
                onChange={(filterCol) => set({ filterCol, filterVal: '' })} />
            </label>
            {/* Typed or picked: a line can be set up before its first row is written. */}
            {form.filterCol && (
              <label className={styles.field}>
                <span>{t('Filter value')}</span>
                <input type="text" list="product-map-filter" value={form.filterVal}
                  onChange={(e) => set({ filterVal: e.target.value })} />
                <datalist id="product-map-filter">
                  {filterValues.map((v) => <option key={v} value={v} />)}
                </datalist>
              </label>
            )}
            <p className={styles.note}>{t('The newest row of this table says what is running. Filter it to this machine’s rows.')}</p>
          </>
        )}
        {complete && <RunningName open={open} typeSource={typeSource} typeCol={form.typeCol} types={mapped} />}

        {form.typeCol && (
          <>
            {valuesQuery.isError && <Alert severity="error">{apiErrorMessage(valuesQuery.error, t('Could not list values.'))}</Alert>}
            {values.length >= VALUE_LIMIT && (
              <Alert severity="info">{t('Only the first 500 values are listed. Add any others by hand.')}</Alert>
            )}
            {form.filterCol && (
              <p className={styles.note}>{t('The list is not narrowed by the filter, so names from other lines may appear.')}</p>
            )}
            <div className={styles.mapHead}>
              <span>{t('Product name')}</span>
              <span>{t('Product model')} · {t('Mapped')} {mapped.length}/{rows.length}</span>
            </div>
            {!rows.length && !valuesQuery.isFetching && (
              <p className={styles.note}>{t('No values in this column yet. Add one by hand.')}</p>
            )}
            {rows.map((row) => (
              <div key={row.value} className={styles.mapRow}>
                <span>{row.value}</span>
                <ModelPick name={row.value} model={row.model} color={row.color} models={models} empty={t('Not mapped')}
                  onModel={(model) => pick(row, { model, ...(uploaded(model) && { color: undefined }) })}
                  onColor={(color) => pick(row, { color })} />
              </div>
            ))}
            <div className={styles.mapRow}>
              <span>{t('Any other value')}</span>
              <ModelPick name={t('Any other value')} model={form.otherModel} color={form.otherColor} models={models}
                onModel={(otherModel) => set({ otherModel, ...(uploaded(otherModel) && { otherColor: undefined }) })}
                onColor={(otherColor) => set({ otherColor })} />
            </div>
            <div className={styles.mapRow}>
              <input type="text" aria-label={t('Add a value')} placeholder={t('Add a value')} value={form.draft}
                maxLength={MAX_TYPE_CHARS} onChange={(e) => set({ draft: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
              <button type="button" className={styles.smallButton} disabled={!form.draft.trim()} onClick={add}>{t('Add')}</button>
            </div>
          </>
        )}

        {form.typeCol && [form.otherModel, ...rows.map((r) => r.model)].some(uploaded) && (
          <p className={styles.note}>{t('Uploaded models keep their own colours.')}</p>
        )}

        {problem && <Alert severity="warning">{t(problem)}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="contained" disabled={!!problem}
          onClick={() => onSave({
            typeSource, typeCol: form.typeCol, types: mapped,
            otherModel: form.otherModel, otherColor: form.otherColor,
          })}>
          {t('Save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
