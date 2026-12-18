import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import { createSku, deleteSku, patchSku, setActiveSku } from '@/api/digitalTwin'
import styles from './ConfigSetup.module.css'

function Confirm({ label, question, confirmLabel, onConfirm, disabled, tone }) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return <button type="button" className={`${styles.button} ${tone === 'warn' ? styles.warn : ''}`} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>
  }
  return (
    <span className={styles.confirm} role="group" aria-label={question}>
      <span>{question}</span>
      <button type="button" className={styles.button} onClick={() => { setAsking(false); onConfirm() }}>{confirmLabel}</button>
      <button type="button" className={styles.button} onClick={() => setAsking(false)}>Cancel</button>
    </span>
  )
}

/** Choose the SKU being edited, create/rename/delete SKUs, and set the one the line runs. */
export default function SkuBar({ skus, selected, onSelect, line, activeCode, canEdit, notify }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(null) // { mode: 'new' | 'edit', code, name, description }
  const sku = skus.find((s) => s.code === selected)

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['twin-skus'] }),
    queryClient.invalidateQueries({ queryKey: ['twin-lines'] }),
    queryClient.invalidateQueries({ queryKey: ['twin-devices'] }),
    queryClient.invalidateQueries({ queryKey: ['twin-params'] }),
  ])
  const run = useMutation({
    mutationFn: (fn) => fn(),
    onSuccess: async (_r, _v, ctx) => { await refresh(); setForm(null); notify('success', ctx?.done ?? 'Saved') },
    onError: (e) => notify('error', apiErrorMessage(e, 'That did not work.')),
  })
  const go = (fn, done) => run.mutate(() => fn(), { onSuccess: async () => { await refresh(); setForm(null); notify('success', done) } })

  const submit = (e) => {
    e.preventDefault()
    if (!form.name.trim() || (form.mode === 'new' && !form.code.trim())) { notify('error', 'A SKU needs a code and a name.'); return }
    if (form.mode === 'new') {
      go(async () => { await createSku({ code: form.code.trim(), name: form.name.trim(), description: form.description.trim() }); onSelect(form.code.trim()) }, `SKU ${form.code.trim()} created`)
    } else {
      go(() => patchSku(sku.code, { name: form.name.trim(), description: form.description.trim() || null }), `SKU ${sku.code} updated`)
    }
  }

  return (
    <section className={styles.skuBar} aria-label="SKU">
      <label className={styles.field}>
        <span>SKU being edited</span>
        <select value={selected ?? ''} onChange={(e) => onSelect(e.target.value || null)} aria-label="SKU being edited">
          {skus.length === 0 && <option value="">No SKU yet</option>}
          {skus.map((s) => <option key={s.code} value={s.code}>{s.code} — {s.name}{s.code === activeCode ? ' (active)' : ''}</option>)}
        </select>
      </label>
      <span className={styles.activeNote}>
        {activeCode ? <>Line runs <strong>{activeCode}</strong>{selected && selected !== activeCode ? ' — you are editing another SKU' : ''}</> : 'No active SKU on this line'}
      </span>
      {canEdit && (
        <div className={styles.skuActions}>
          <button type="button" className={styles.button} onClick={() => setForm({ mode: 'new', code: '', name: '', description: '' })}>New SKU</button>
          {sku && <button type="button" className={styles.button} onClick={() => setForm({ mode: 'edit', code: sku.code, name: sku.name, description: sku.description ?? '' })}>Edit</button>}
          {sku && sku.code !== activeCode && (
            <Confirm label="Set as active SKU" question={`Make ${sku.code} the SKU of every camera on ${line}?`} confirmLabel="Set active"
              onConfirm={() => go(() => setActiveSku(line, sku.code), `${sku.code} is now the active SKU`)} />
          )}
          {sku && (
            <Confirm label="Delete" tone="warn" question={`Delete ${sku.code} and its recipes and values?`} confirmLabel="Delete"
              onConfirm={() => go(async () => { await deleteSku(sku.code); onSelect(null) }, `SKU ${sku.code} deleted`)} />
          )}
        </div>
      )}
      {form && (
        <form className={styles.skuForm} onSubmit={submit}>
          {form.mode === 'new' && (
            <label className={styles.field}><span>Code</span>
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={64} required /></label>
          )}
          <label className={styles.field}><span>Name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={128} required /></label>
          <label className={`${styles.field} ${styles.fieldWide}`}><span>Description</span>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} /></label>
          <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={run.isPending}>{form.mode === 'new' ? 'Create SKU' : 'Save SKU'}</button>
          <button type="button" className={styles.button} onClick={() => setForm(null)}>Cancel</button>
        </form>
      )}
    </section>
  )
}
