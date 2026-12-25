import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { fetchDatasources } from '@/api/datasources'
import { fetchPlantColumns, fetchPlantTables, probeCameraParams } from '@/api/digitalTwin'
import { useTranslation } from '@/i18n'
import { configPayload, defaultRules, displayText, pickerProblem, ruleList } from './cameraParams'
import styles from './CameraParams.module.css'

/** `value` once it has stopped changing: the rule is typed, the database is asked afterwards. */
function useSettled(value, ms = 400) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

const startForm = (config) => (config
  ? { datasourceId: String(config.datasource_id), table: config.table, rows: config.rows.map((r) => ({ ...r })), columns: [...config.columns] }
  : { datasourceId: '', table: '', rows: [], columns: [] })

/**
 * Choose what one camera is configured from: data source, table, the rule that picks its row,
 * and the columns to show on its panel. Columns are read from the real database each time, so
 * a table whose structure has changed lists what it has now.
 */
export default function CameraParamsDialog({ camera, lineName, onClose, onSave }) {
  const t = useTranslation()
  const [form, setForm] = useState(() => startForm(camera.options?.cameraParams))
  const [search, setSearch] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setError(null) }

  const dsId = form.datasourceId ? Number(form.datasourceId) : null
  const sources = useQuery({ queryKey: ['datasources'], queryFn: fetchDatasources })
  const tables = useQuery({
    queryKey: ['twin-plant-tables', dsId], queryFn: () => fetchPlantTables(dsId), enabled: !!dsId, retry: false,
  })
  const schema = useQuery({
    queryKey: ['twin-plant-columns', dsId, form.table], queryFn: () => fetchPlantColumns(dsId, form.table),
    enabled: !!dsId && !!form.table, retry: false,
  })
  const names = (schema.data ?? []).map((c) => c.name)
  const rows = form.rows.length || !schema.data ? form.rows : defaultRules(names, lineName)

  const rules = JSON.stringify(ruleList(rows))
  const settled = useSettled(rules)
  const complete = rows.length > 0 && rows.every((r) => r.column && String(r.value).trim())
    && new Set(rows.map((r) => r.column)).size === rows.length
  const probe = useQuery({
    queryKey: ['twin-camera-probe', dsId, form.table, settled],
    queryFn: () => probeCameraParams({ datasource_id: dsId, table: form.table, rows: JSON.parse(settled) }),
    enabled: !!dsId && !!form.table && complete && settled === rules,
    retry: false,
  })
  const checked = complete && settled === rules ? probe.data : undefined
  const matched = checked?.matched ?? null

  const now = new Map((checked?.columns ?? []).map((c) => [c.name, c]))
  const gone = schema.data ? form.columns.filter((c) => !names.includes(c)) : []
  const all = [...(schema.data ?? []), ...gone.map((name) => ({ name, gone: true }))]
  const needle = search.trim().toLowerCase()
  const shown = all.filter((c) => !needle || `${c.name} ${c.data_type ?? ''}`.toLowerCase().includes(needle))
  const chosen = new Set(form.columns)
  const toggle = (name) => set({ columns: chosen.has(name) ? form.columns.filter((c) => c !== name) : [...form.columns, name] })
  const problem = pickerProblem({ ...form, rows, matched })

  const setRule = (i, patch) => set({ rows: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      // Table order, not click order.
      const columns = all.map((c) => c.name).filter((n) => chosen.has(n))
      await onSave(configPayload({ ...form, rows, columns }))
    } catch (e) {
      setError(e?.response?.status === 409
        ? t('Someone else saved this scene just now. Press Save again.')
        : apiErrorMessage(e, e?.message ?? t('The parameters could not be saved.')))
      setSaving(false)
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="camera-params-dialog">
      <DialogTitle id="camera-params-dialog">{t('Parameters for {name}', { name: camera.label })}</DialogTitle>
      <DialogContent>
        <div className={styles.dialogBody}>
          <div className={styles.pair}>
            <label className={styles.field}>
              <span>{t('Data source')}</span>
              <select value={form.datasourceId}
                onChange={(e) => set({ datasourceId: e.target.value, table: '', rows: [], columns: [] })}>
                <option value="">{t('Choose…')}</option>
                {(sources.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span>{t('Table')}</span>
              <select value={form.table} disabled={!dsId || tables.isPending}
                onChange={(e) => set({ table: e.target.value, rows: [], columns: [] })}>
                <option value="">{dsId && tables.isPending ? t('Loading…') : t('Choose…')}</option>
                {(tables.data ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          {tables.isError && <Alert severity="warning">{apiErrorMessage(tables.error, t('The tables could not be listed.'))}</Alert>}
          {schema.isError && <Alert severity="warning">{apiErrorMessage(schema.error, t('The columns could not be listed.'))}</Alert>}

          {schema.data && (
            <>
              <p className={styles.legend}>{t('Which row belongs to this camera')}</p>
              {rows.map((rule, i) => (
                <div key={i} className={styles.rule}>
                  <label className={styles.field}>
                    <select aria-label={t('Rule column {number}', { number: i + 1 })} value={rule.column}
                      onChange={(e) => setRule(i, { column: e.target.value })}>
                      <option value="">{t('Choose…')}</option>
                      {names.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <span aria-hidden="true">=</span>
                  <label className={styles.field}>
                    <input aria-label={t('Rule value {number}', { number: i + 1 })} value={rule.value} maxLength={200}
                      onChange={(e) => setRule(i, { value: e.target.value })} />
                  </label>
                  <button type="button" className={styles.button} disabled={rows.length === 1}
                    aria-label={t('Remove condition {number}', { number: i + 1 })}
                    onClick={() => set({ rows: rows.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              <div className={styles.listHead}>
                <button type="button" className={styles.button} disabled={rows.length >= 4}
                  onClick={() => set({ rows: [...rows, { column: '', value: '' }] })}>{t('Add condition')}</button>
                <span className={styles.note} role="status">
                  {!complete ? t('Finish the row rule.')
                    : probe.isError ? ''
                      : matched == null ? t('Checking the rule…')
                        : matched === 1 ? (checked.sku != null ? t('Matches 1 row now (SKU {sku}).', { sku: checked.sku }) : t('Matches 1 row now.'))
                          : matched === 0 ? t('Matches no row now. Values show once a row matches.')
                            : t('Matches {count} rows. Make the rule narrower.', { count: matched })}
                </span>
              </div>
              {probe.isError && <Alert severity="warning">{apiErrorMessage(probe.error, t('The rule could not be checked.'))}</Alert>}

              <p className={styles.legend}>{t('Columns to show on the camera panel')}</p>
              <div className={styles.listHead}>
                <label className={`${styles.field} ${styles.search}`}>
                  <input type="search" aria-label={t('Search columns')} placeholder={t('Search columns')} value={search}
                    onChange={(e) => setSearch(e.target.value)} />
                </label>
                <span className={styles.note}>{t('{count} of {total} selected', { count: form.columns.length, total: all.length })}</span>
              </div>
              <ul className={styles.choices}>
                {shown.map((c) => {
                  const row = now.get(c.name)
                  return (
                    <li key={c.name}>
                      <label className={`${styles.choice} ${chosen.has(c.name) ? styles.choiceOn : ''}`}>
                        <input type="checkbox" checked={chosen.has(c.name)} onChange={() => toggle(c.name)} />
                        <span className={`${styles.mono} ${styles.name}`}>
                          {c.name} {row?.locked && <span className={styles.tag}>{t('read only')}</span>}
                        </span>
                        <span className={styles.chip}>{c.gone ? t('missing') : c.data_type}</span>
                        <span className={`${styles.mono} ${styles.current}`} title={displayText(row?.value)}>
                          {row && matched === 1 ? displayText(row.value) || '—' : ''}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {!error && schema.data && problem && <p className={styles.note}>{t(problem)}</p>}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !!problem}>{t('Save and view panel')}</Button>
      </DialogActions>
    </Dialog>
  )
}
