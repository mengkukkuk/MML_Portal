import { useTranslation } from '@/i18n'
import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { groupColumns, pickableColumns } from '@/utils/columnKinds'
import { useBindingCatalogue, useBindingPreview } from '../monitor/useBindingCatalogue'
import {
  bindingFromForm, bindingProblem, emptyForm, formFromBinding,
} from './bindingForm'
import styles from './TwinEditor.module.css'

const VALUE_KINDS = ['value_columns', 'bool_columns']
const TEXT_KINDS = [...VALUE_KINDS, 'text_columns']

/**
 * TwinBindingDialog - points one thing in the scene (a belt's speed, a run flag, a
 * beacon's status) at one column of one saved connection.
 *
 * The same connection -> table -> column -> filter cascade the Monitor uses (it shares
 * its catalogue hooks), producing the same binding shape, so an existing connection and
 * its tables are used as they are. `requireTs` is set for a speed: the scene needs the
 * reading's timestamp to tell a live speed from a stale one.
 */
export default function TwinBindingDialog({
  open, binding, title, requireTs = false, allowText = false, onClose, onSave,
}) {
  const t = useTranslation()
  const [form, setForm] = useState(() => formFromBinding(binding))
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  useEffect(() => { if (open) setForm(formFromBinding(binding)) }, [open, binding])

  const {
    dsId, selectionKey, datasourcesQuery, tablesQuery, columnsQuery, valuesQuery,
  } = useBindingCatalogue({ open, form })
  const cols = columnsQuery.data
  const tables = tablesQuery.data || []
  const kinds = allowText ? TEXT_KINDS : VALUE_KINDS
  const groups = useMemo(() => groupColumns(cols, kinds), [cols, kinds])

  // A table switch must not leave the previous table's columns selected.
  useEffect(() => {
    if (!cols) return
    const pickable = pickableColumns(cols, kinds)
    setForm((f) => {
      const next = { ...f }
      if (f.valueCol && !pickable.includes(f.valueCol)) next.valueCol = ''
      if (!next.valueCol) next.valueCol = pickable.includes('value_num') ? 'value_num' : (pickable[0] ?? '')
      if (f.tsCol && !cols.ts_columns.includes(f.tsCol)) next.tsCol = ''
      if (!next.tsCol && requireTs) next.tsCol = cols.ts_columns.includes('ts') ? 'ts' : (cols.ts_columns[0] ?? '')
      if (f.filterCol && !cols.filter_columns.includes(f.filterCol)) { next.filterCol = ''; next.filterVal = '' }
      return next
    })
  }, [cols, requireTs, kinds])

  const problem = bindingProblem(form, { requireTs })
  const valid = !!form.table && !problem
  const preview = useBindingPreview({
    open, form, dsId, selectionKey, valid, previewKey: ['twin-binding-preview'],
  })
  const values = valuesQuery.data || []
  const raw = preview.data
  const stale = raw?.ts ? Date.now() - new Date(raw.ts).getTime() : null

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{title ?? t('Connect data column')}</DialogTitle>
      <DialogContent className={styles.dialogBody}>
        <label className={styles.field}>
          <span>{t('Connection')}</span>
          <select
            value={form.datasourceId}
            onChange={(e) => set({ ...emptyForm(), datasourceId: e.target.value })}
          >
            <option value="">{t('Follow header selection')}</option>
            {(datasourcesQuery.data || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('Table')}</span>
          <select
            value={form.table}
            onChange={(e) => set({
              table: e.target.value, valueCol: '', tsCol: '', filterCol: '', filterVal: '',
            })}
          >
            <option value="">{t('Select a table…')}</option>
            {tables.map((t) => <option key={t.table} value={t.table}>{t.label ?? t.table}</option>)}
          </select>
        </label>
        {tablesQuery.isError && <Alert severity="error">{apiErrorMessage(tablesQuery.error, t('Could not list tables.'))}</Alert>}
        <label className={styles.field}>
          <span>{t('Value column')}</span>
          <select value={form.valueCol} disabled={!cols} onChange={(e) => set({ valueCol: e.target.value })}>
            <option value="">—</option>
            {groups.map((g) => (
              <optgroup key={g.key} label={g.label}>
                {g.options.map((o) => <option key={o.name} value={o.name}>{o.name} · {o.badge}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('Filter column')}</span>
          <select
            value={form.filterCol}
            disabled={!cols}
            onChange={(e) => set({ filterCol: e.target.value, filterVal: '' })}
          >
            <option value="">{t('None')}</option>
            {(cols?.filter_columns || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {form.filterCol && (
          <label className={styles.field}>
            <span>{t('Device / reading')}</span>
            <select value={form.filterVal} onChange={(e) => set({ filterVal: e.target.value })}>
              <option value="">{t('Select…')}</option>
              {form.filterVal && !values.includes(form.filterVal) && <option value={form.filterVal}>{form.filterVal}</option>}
              {values.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        )}
        <label className={styles.field}>
          <span>{t('Timestamp column')}{requireTs ? t(' (required)') : ''}</span>
          <select value={form.tsCol} disabled={!cols} onChange={(e) => set({ tsCol: e.target.value })}>
            <option value="">{t('None')}</option>
            {(cols?.ts_columns || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>

        {problem && <Alert severity="warning">{problem}</Alert>}
        {valid && (
          <div className={styles.preview} aria-live="polite">
            <span>{t('Latest value')}</span>
            <strong>
              {preview.isPending && 'reading…'}
              {preview.isError && 'could not read'}
              {preview.isSuccess && (raw?.value == null ? 'no reading' : String(raw.value))}
            </strong>
            {stale != null && <small>{Math.round(stale / 1000)} {t('s old')}</small>}
          </div>
        )}
      </DialogContent>
      <DialogActions>
        {binding && (
          <Button color="error" onClick={() => onSave(null)}>{t('Disconnect')}</Button>
        )}
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button
          variant="contained"
          disabled={!valid}
          onClick={() => onSave(bindingFromForm(form))}
        >
          {t('Connect')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
