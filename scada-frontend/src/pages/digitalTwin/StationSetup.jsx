import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import { applyParameters, fetchParameters, fetchRecipes, resetParameters } from '@/api/digitalTwin'
import CameraParamsPanel from './CameraParamsPanel'
import ParameterRow from './ParameterRow'
import { changedValues, pullStatus } from './setupForm'
import { ms } from './stationFormat'
import useWriteLock from './useWriteLock'
import styles from './StationSetup.module.css'

const show = (v) => (v == null || v === '' ? '—' : String(v))

/** The latest result's outputs, named as the device reports them. */
function Outputs({ device }) {
  const has = device?.last_ok != null
  return (
    <dl className={styles.outputs} aria-label="Live outputs">
      <div><dt>Part_OK</dt><dd>{has ? String(device.last_ok) : '—'}</dd></div>
      <div><dt>Serial_Number</dt><dd>{show(device?.last_serial_number)}</dd></div>
      <div><dt>Defect_Class</dt><dd>{has ? (device.last_defect_class || 'None') : '—'}</dd></div>
      <div><dt>Cycle_Time_Ms</dt><dd>{ms(device?.last_cycle_time_ms)}</dd></div>
    </dl>
  )
}

/** Two-step button: the first click asks, the second does it. */
function Confirm({ label, question, confirmLabel, disabled, onConfirm, tone }) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <button type="button" className={`${styles.button} ${tone === 'warn' ? styles.warn : ''}`}
        disabled={disabled} onClick={() => setAsking(true)}>{label}</button>
    )
  }
  return (
    <span className={styles.confirm} role="group" aria-label={question}>
      <span>{question}</span>
      <button type="button" className={styles.button} onClick={() => { setAsking(false); onConfirm() }}>{confirmLabel}</button>
      <button type="button" className={styles.button} onClick={() => setAsking(false)}>Cancel</button>
    </span>
  )
}

/**
 * A camera bound to a plant table shows those columns; any other keeps the SKU's tolerance parameters.
 */
export default function StationSetup({ layoutId, ...props }) {
  const { obj, device, canEdit } = props
  if (!obj.options?.cameraParams || !layoutId) return <ToleranceSetup {...props} />
  return (
    <section className={styles.setup} aria-label="Engineering setup">
      <CameraParamsPanel key={`${layoutId}:${obj.id}`} layoutId={layoutId} obj={obj} canEdit={canEdit} />
      <h4 className={styles.h}>Live outputs</h4>
      <Outputs device={device} />
    </section>
  )
}

/**
 * Engineering setup of one camera, beside its live inspection: tolerance parameters for the
 * line's active SKU, the device's own latest outputs, and whether the device has taken the
 * last Apply. Only an admin with write access unlocked can change anything.
 */
function ToleranceSetup({ obj, device, canEdit, now }) {
  const code = obj.device_code
  const queryClient = useQueryClient()
  const lock = useWriteLock({ canEdit })
  const [edited, setEdited] = useState({})
  const [baseVersion, setBaseVersion] = useState(null)
  const [message, setMessage] = useState(null) // { kind: 'error' | 'ok', text }
  const [conflict, setConflict] = useState(false)

  const params = useQuery({
    queryKey: ['twin-params', code],
    queryFn: () => fetchParameters(code),
    enabled: !!code,
    refetchInterval: 5000,
  })
  const recipes = useQuery({ queryKey: ['twin-recipes', code], queryFn: () => fetchRecipes(code), enabled: !!code })

  const data = params.data
  const list = data?.parameters ?? []
  const merged = Object.fromEntries(list.map((p) => [p.key, p.key in edited ? edited[p.key] : p.value]))
  const changes = changedValues(list, merged)
  const dirty = Object.keys(changes).length > 0
  // Someone else applied while this admin was editing: the version moved under the draft.
  const stale = conflict || (dirty && baseVersion != null && data && data.config_version !== baseVersion)

  const reload = async () => {
    setEdited({}); setBaseVersion(null); setConflict(false); setMessage(null)
    await queryClient.invalidateQueries({ queryKey: ['twin-params', code] })
  }
  const edit = (key, value) => {
    if (baseVersion == null) setBaseVersion(data.config_version)
    setEdited((e) => ({ ...e, [key]: value }))
    lock.touch()
    setMessage(null)
  }

  const done = useMutation({
    mutationFn: (run) => run(),
    onSuccess: async (_r, _v, _c) => {
      setEdited({}); setBaseVersion(null); setConflict(false)
      setMessage({ kind: 'ok', text: 'Saved. The device takes it on its next config pull.' })
      await queryClient.invalidateQueries({ queryKey: ['twin-params', code] })
      await queryClient.invalidateQueries({ queryKey: ['twin-overview'] })
    },
    onError: (e) => {
      if (e?.response?.status === 409) { setConflict(true); setMessage(null) }
      else setMessage({ kind: 'error', text: apiErrorMessage(e, 'Could not save the parameters.') })
    },
  })
  const expectedVersion = baseVersion ?? data?.config_version
  const apply = () => done.mutate(() => applyParameters(code, { sku: data.sku, values: changes, expectedVersion }))
  const reset = () => done.mutate(() => resetParameters(code, { sku: data.sku, expectedVersion: data.config_version }))

  if (!code) return <p className={styles.empty}>This camera is not linked to a device. Link one in Edit scene.</p>
  if (params.isPending) return <p className={styles.empty}>Loading setup…</p>
  if (params.isError) return <p className={styles.empty}>{apiErrorMessage(params.error, 'The setup could not be loaded.')}</p>

  const status = pullStatus(device ?? { config_version: data.config_version }, now)
  const recipe = (recipes.data ?? []).find((r) => r.sku === data.sku)
  const readOnly = lock.locked

  return (
    <section className={styles.setup} aria-label="Engineering setup">
      <div className={styles.statusRow}>
        <span className={`${styles.pull} ${styles[`pull_${status.state}`]}`} role="status">{status.text}</span>
        <span className={styles.version}>v{data.config_version}</span>
      </div>
      <p className={styles.meta}>
        SKU <strong>{data.sku ?? 'none'}</strong>
        {' · '}
        {recipe ? `Recipe #${recipe.recipe_id}${recipe.recipe_label ? ` · ${recipe.recipe_label}` : ''}` : 'No recipe set for this SKU'}
      </p>

      <div className={styles.lockRow}>
        {canEdit ? (
          lock.locked ? (
            <Confirm label="Write access: LOCKED — unlock" question="Allow changes for 5 minutes?"
              confirmLabel="Unlock" onConfirm={lock.unlock} />
          ) : (
            <button type="button" className={styles.button} onClick={lock.lock}>Write access: UNLOCKED — lock</button>
          )
        ) : (
          <span className={styles.meta}>Read only — only an administrator can change these values.</span>
        )}
      </div>

      <h4 className={styles.h}>Tolerance parameters</h4>
      {list.length === 0 ? (
        <p className={styles.empty}>No parameters defined — add them in Config &amp; setup.</p>
      ) : (
        <div className={styles.rows}>
          {list.map((p) => (
            <ParameterRow key={p.key} param={p} value={merged[p.key]} disabled={readOnly}
              onChange={(v) => edit(p.key, v)} />
          ))}
        </div>
      )}

      {stale && (
        <div className={styles.alert} role="alert">
          Someone else changed this camera&apos;s setup. Your typed values are kept until you reload.
          <button type="button" className={styles.button} onClick={reload}>Reload values</button>
        </div>
      )}
      {message && (
        <p className={message.kind === 'error' ? styles.alert : styles.ok} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}

      {canEdit && list.length > 0 && (
        <div className={styles.actions}>
          <button type="button" className={`${styles.button} ${styles.primary}`}
            disabled={readOnly || !dirty || stale || done.isPending} onClick={apply}>
            Apply parameters
          </button>
          <Confirm label="Reset defaults" question="Reset every value to its default?" confirmLabel="Reset"
            tone="warn" disabled={readOnly || stale || done.isPending} onConfirm={reset} />
        </div>
      )}

      <h4 className={styles.h}>Live outputs</h4>
      <Outputs device={device} />
    </section>
  )
}
