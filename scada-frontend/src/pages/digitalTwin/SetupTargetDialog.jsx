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
import { fetchPlantColumns, fetchPlantTables, saveSetupTarget } from '@/api/digitalTwin'
import { emptyTarget, formFromTarget, targetPayload, validateTarget } from './targetForm'
import styles from './ConfigSetup.module.css'

function Select({ label, value, onChange, children, disabled, id }) {
  return (
    <label className={`${styles.field} ${styles.fieldWide}`}>
      <span>{label}</span>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  )
}

/**
 * Where a camera's parameter values go: data source -> table -> key column and key value ->
 * a column for each parameter (and optionally the SKU and the recipe). Tables and columns are
 * listed from the real database; nothing is written until "Save & write" is confirmed.
 */
export default function SetupTargetDialog({ open, code, params, initial, onClose, onSaved }) {
  const [form, setForm] = useState(emptyTarget)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { setForm(formFromTarget(initial)); setError(null) } }, [open, initial])
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const dsId = form.datasource_id ? Number(form.datasource_id) : null
  const sources = useQuery({ queryKey: ['datasources'], queryFn: fetchDatasources, enabled: open })
  const tables = useQuery({
    queryKey: ['twin-plant-tables', dsId], queryFn: () => fetchPlantTables(dsId), enabled: open && !!dsId, retry: false,
  })
  const columns = useQuery({
    queryKey: ['twin-plant-columns', dsId, form.table_name], queryFn: () => fetchPlantColumns(dsId, form.table_name),
    enabled: open && !!dsId && !!form.table_name, retry: false,
  })
  const cols = columns.data ?? null
  // The key column identifies the row; it is never offered as somewhere to write a value.
  const writable = (cols ?? []).filter((c) => c.name !== form.key_col)
  const numeric = writable.filter((c) => c.numeric)
  const text = writable.filter((c) => !c.numeric)
  const { errors } = validateTarget(form, cols)

  const opt = (c) => <option key={c.name} value={c.name}>{c.name} ({c.data_type})</option>
  const none = <option value="">— not written —</option>

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      await saveSetupTarget(code, targetPayload(form))
      await onSaved()
    } catch (e) {
      setError(apiErrorMessage(e, 'The mapping could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="target-title">
      <DialogTitle id="target-title">Write {code} to a data source</DialogTitle>
      <DialogContent>
        <div className={styles.dialogBody}>
          <p className={styles.hint}>
            Choose the one row that holds this camera&apos;s settings. Saving only stores this mapping; values
            are written when you press <strong>Save &amp; write</strong> and confirm the preview.
          </p>
          <Select label="Data source" value={form.datasource_id} id="target-source"
            onChange={(v) => set({ datasource_id: v, table_name: '', key_col: '', param_columns: {}, sku_col: '', recipe_id_col: '', recipe_label_col: '' })}>
            <option value="">Choose…</option>
            {(sources.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          {tables.isError && <Alert severity="warning">{apiErrorMessage(tables.error, 'The tables could not be listed.')}</Alert>}
          <Select label="Table" value={form.table_name} disabled={!dsId || tables.isPending} id="target-table"
            onChange={(v) => set({ table_name: v, key_col: '', param_columns: {}, sku_col: '', recipe_id_col: '', recipe_label_col: '' })}>
            <option value="">{dsId && tables.isPending ? 'Loading…' : 'Choose…'}</option>
            {(tables.data ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
          {columns.isError && <Alert severity="warning">{apiErrorMessage(columns.error, 'The columns could not be listed.')}</Alert>}
          {cols && (
            <>
              <div className={styles.fields}>
                <Select label="Key column" value={form.key_col} onChange={(v) => set({ key_col: v })} id="target-key">
                  <option value="">Choose…</option>
                  {cols.map(opt)}
                </Select>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span>Key value (the row to update)</span>
                  <input value={form.key_val} onChange={(e) => set({ key_val: e.target.value })} maxLength={200} />
                </label>
              </div>
              <h4 className={styles.subHead}>Parameter → column</h4>
              {params.length === 0 && <p className={styles.hint}>This camera has no parameters yet. Define them on the card first.</p>}
              {params.map((p) => (
                <Select key={p.key} label={`${p.label} (${p.key})`} value={form.param_columns[p.key] ?? ''}
                  onChange={(v) => set({ param_columns: { ...form.param_columns, [p.key]: v } })}>
                  {none}
                  {numeric.map(opt)}
                </Select>
              ))}
              <h4 className={styles.subHead}>Also write (optional)</h4>
              <Select label="SKU code → column" value={form.sku_col} onChange={(v) => set({ sku_col: v })}>{none}{text.map(opt)}</Select>
              <Select label="Recipe id → column" value={form.recipe_id_col} onChange={(v) => set({ recipe_id_col: v })}>{none}{[...numeric, ...text].map(opt)}</Select>
              <Select label="Recipe label → column" value={form.recipe_label_col} onChange={(v) => set({ recipe_label_col: v })}>{none}{text.map(opt)}</Select>
            </>
          )}
          {cols && errors.length > 0 && (
            <ul className={styles.problems} aria-label="Things to fix">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !cols || errors.length > 0}>Save mapping</Button>
      </DialogActions>
    </Dialog>
  )
}
