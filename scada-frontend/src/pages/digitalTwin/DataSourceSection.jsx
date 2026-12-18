import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import { fetchDatasources } from '@/api/datasources'
import {
  deleteSetupTarget, fetchSetupTarget, previewSetupWrite, runSetupWrite,
} from '@/api/digitalTwin'
import SetupTargetDialog from './SetupTargetDialog'
import WritePreviewDialog from './WritePreviewDialog'
import styles from './ConfigSetup.module.css'

const when = (iso) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * "Write to data source" on a camera card: where its values are mirrored, a read-only
 * preview, and Save & write. A write only ever happens after the person confirms the preview;
 * Apply and saving values never write by themselves.
 */
export default function DataSourceSection({ code, sku, params, canEdit, notify, hasUnsavedValues, saveValues }) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState(null) // 'setup' | { preview, confirm }
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(null) // { text } after "saved here, not written"

  const info = useQuery({ queryKey: ['twin-target', code], queryFn: () => fetchSetupTarget(code), refetchInterval: 15000 })
  const sources = useQuery({ queryKey: ['datasources'], queryFn: fetchDatasources })
  const target = info.data?.target ?? null
  const writes = info.data?.writes ?? []
  const sourceName = target ? (sources.data ?? []).find((s) => s.id === target.datasource_id)?.name ?? `data source ${target.datasource_id}` : null
  const missing = !!info.data?.source_missing
  const last = writes[0]
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['twin-target', code] })

  const preview = async (confirm) => {
    setBusy(true); setFailure(null)
    try {
      setDialog({ preview: await previewSetupWrite(code, sku), confirm })
    } catch (e) {
      notify('error', apiErrorMessage(e, 'The preview could not be made.'))
    } finally { setBusy(false) }
  }

  const write = async () => {
    setBusy(true)
    try {
      await runSetupWrite(code, sku)
      setDialog(null); setFailure(null)
      notify('success', `${code} written to ${sourceName}`)
    } catch (e) {
      setDialog(null)
      setFailure({ text: `Saved here, not written to ${sourceName}: ${apiErrorMessage(e, 'the write failed.')}` })
    } finally { setBusy(false); refresh() }
  }

  const saveAndWrite = async () => {
    setFailure(null)
    if (hasUnsavedValues) {
      setBusy(true)
      try { await saveValues() } catch (e) {
        setBusy(false)
        notify('error', e?.response?.status === 409
          ? "Someone else changed this camera's values. Reload them and try again." : apiErrorMessage(e, 'Could not save the values.'))
        return
      }
      setBusy(false)
    }
    await preview(true)
  }

  const canWrite = canEdit && !!target && !missing && !!sku && params.length > 0

  return (
    <section className={styles.part} aria-label={`${code} data source`}>
      <h4>Write to data source</h4>
      {info.isPending ? <p className={styles.hint}>Loading…</p> : !target ? (
        <p className={styles.hint}>Not set. Choose a table and row where this camera&apos;s settings are kept.</p>
      ) : missing ? (
        <p className={styles.error} role="alert">Source missing — the data source this camera wrote to was deleted. Set it up again.</p>
      ) : (
        <p className={styles.hint}>
          {sourceName} · {target.table_name} · where {target.key_col} = {target.key_val} · {Object.keys(target.param_columns).length} column(s)
        </p>
      )}
      {last && (
        <p className={last.ok ? styles.hint : styles.error}>
          Last write {when(last.created_at)} by {last.username}: {last.ok ? 'written' : `failed — ${last.message}`}
        </p>
      )}
      {failure && !missing && (
        <p className={styles.error} role="alert">
          {failure.text}{' '}
          <button type="button" className={styles.button} disabled={busy} onClick={() => preview(true)}>Retry</button>
        </p>
      )}
      {canEdit && (
        <div className={styles.actionsRow}>
          <button type="button" className={styles.button} disabled={busy} onClick={() => setDialog('setup')}>{target ? 'Change…' : 'Set up…'}</button>
          {target && (
            <>
              <button type="button" className={styles.button} disabled={!canWrite || busy} onClick={() => preview(false)}>Preview</button>
              <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!canWrite || busy} onClick={saveAndWrite}>
                Save &amp; write to data source
              </button>
              <button type="button" className={`${styles.button} ${styles.warn}`} disabled={busy}
                onClick={async () => { try { await deleteSetupTarget(code); await refresh(); notify('success', 'Mapping removed') } catch (e) { notify('error', apiErrorMessage(e, 'Could not remove the mapping.')) } }}>
                Remove
              </button>
            </>
          )}
        </div>
      )}
      {canEdit && !sku && target && <p className={styles.hint}>Choose a SKU to write its values.</p>}

      <SetupTargetDialog open={dialog === 'setup'} code={code} params={params} initial={target}
        onClose={() => setDialog(null)} onSaved={async () => { setDialog(null); await refresh(); notify('success', 'Mapping saved') }} />
      <WritePreviewDialog open={!!dialog && dialog !== 'setup'} preview={dialog?.preview} sourceName={sourceName} busy={busy}
        onClose={() => setDialog(null)} onConfirm={dialog?.confirm ? write : null} />
    </section>
  )
}
