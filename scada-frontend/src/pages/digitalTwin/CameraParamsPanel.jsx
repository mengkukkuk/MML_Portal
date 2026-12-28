import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { fetchCameraParams, writeCameraParams } from '@/api/digitalTwin'
import { useTranslation } from '@/i18n'
import { displayText, draftState, editDraft, emptyDraft, inputProblem, writePayload } from './cameraParams'
import useWriteLock from './useWriteLock'
import styles from './CameraParams.module.css'

const LOCK_TEXT = {
  key: 'identifies the row', rule: 'picks the row', generated: 'set by the database', type: 'read only', 'no-key': 'read only',
}

const shown = (value) => displayText(value) || '—'

/**
 * The columns bound to one camera, read from the row that matches now. An admin unlocks, types
 * and applies; the confirmation lists every old and new value. A poll never overwrites typed
 * text, and a draft made for one product is never written to the next.
 */
export default function CameraParamsPanel({ layoutId, obj, canEdit }) {
  const t = useTranslation()
  const fieldId = useId()
  const queryClient = useQueryClient()
  const lock = useWriteLock({ canEdit })
  const [draft, setDraft] = useState(emptyDraft)
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState(null) // { ok, text }

  const queryKey = ['twin-camera-params', layoutId, obj.id, JSON.stringify(obj.options.cameraParams)]
  const query = useQuery({ queryKey, queryFn: () => fetchCameraParams(layoutId, obj.id), refetchInterval: 5000 })
  const data = query.data

  const write = useMutation({
    mutationFn: (body) => writeCameraParams(layoutId, obj.id, body),
    onSuccess: async (result) => {
      // A poll already under way would bring the old values back.
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, (d) => d && ({
        ...d, columns: d.columns.map((c) => (c.name in result.new ? { ...c, value: result.new[c.name] } : c)),
      }))
      setDraft(emptyDraft())
      setMessage({ ok: true, text: 'Written to the database.' })
      queryClient.invalidateQueries({ queryKey })
    },
    onError: (e) => {
      setMessage({
        ok: false,
        text: e?.response ? apiErrorMessage(e, 'The values could not be written.')
          : 'No answer from the server. Check the values before trying again.',
      })
      queryClient.invalidateQueries({ queryKey })
    },
  })

  if (!data) {
    return (
      <p className={styles.note} role={query.isError ? 'alert' : 'status'}>
        {query.isError ? apiErrorMessage(query.error, t('The parameters could not be read.')) : t('Loading parameters…')}
      </p>
    )
  }

  const state = draftState(draft, data)
  const changed = Object.keys(draft.values)
  const column = (name) => data.columns.find((c) => c.name === name)
  const invalid = changed.some((name) => column(name) && inputProblem(column(name), draft.values[name].text))
  const canApply = !lock.locked && !write.isPending && state === 'dirty' && !invalid
  const editable = data.matched === 1 && data.columns.some((c) => !c.locked && !c.missing)

  const type = (name, value) => {
    setDraft((d) => editDraft(d, data, name, value))
    setMessage(null)
    lock.touch()
  }
  const discard = () => { setDraft(emptyDraft()); setMessage(null); query.refetch() }
  const apply = () => { setConfirming(false); write.mutate(writePayload(draft, data)) }

  const notices = state === 'product-changed' || state === 'value-changed' || message || query.isError
    || !canEdit || changed.length > 0

  return (
    <div className={`${styles.plate} ${lock.locked ? '' : styles.unlocked}`} role="group" aria-label={t('Camera parameters')}>
      <div className={styles.plateHead}>
        <h4>{t('Camera parameters')}</h4>
        <span className={styles.source}>
          <span className={styles.mono}>{data.table}</span>
          {data.sku != null && <> · SKU <strong>{data.sku}</strong></>}
        </span>
        {canEdit && (lock.locked ? (
          <button type="button" className={styles.button} disabled={!editable} onClick={lock.unlock}>{t('Unlock to edit')}</button>
        ) : (
          <button type="button" className={styles.button} onClick={lock.lock}>{t('Lock')}</button>
        ))}
      </div>

      {data.matched !== 1 && (
        <p className={`${styles.note} ${styles.plateFoot}`} role="status">
          {data.matched === 0 ? t('No row matches now. Values show when one does.')
            : t('Several rows match, so nothing is shown or changed. Narrow the rule in Config & setup.')}
        </p>
      )}

      <ul className={styles.params}>
        {data.columns.map((c) => {
          const edit = draft.values[c.name]
          const id = `${fieldId}-${c.name}`
          const input = !!edit || (!c.locked && !c.missing && data.matched === 1)
          const problem = edit ? inputProblem(c, edit.text) : null
          const props = {
            id,
            className: styles.input,
            value: edit ? edit.text : displayText(c.value),
            disabled: lock.locked || write.isPending || state === 'product-changed'
              || data.matched !== 1 || !!c.locked || c.missing,
            'aria-invalid': problem ? true : undefined,
            onChange: (e) => type(c.name, e.target.value),
          }
          return (
            <li key={c.name} className={`${styles.param} ${edit ? styles.dirty : ''}`}>
              <label htmlFor={input ? id : undefined}>
                <span className={styles.mono}>{c.name}</span>
                <span className={styles.chip}>{c.missing ? t('missing') : c.data_type}</span>
              </label>
              {input ? (
                <span className={styles.entry}>
                  {c.kind === 'bool' ? (
                    <select {...props}>
                      {(c.nullable || c.value == null) && <option value="">—</option>}
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </select>
                  ) : (
                    <input {...props} inputMode={c.kind === 'int' ? 'numeric' : c.kind === 'float' ? 'decimal' : 'text'} />
                  )}
                  {edit && (
                    <span className={styles.was}>
                      {t('was {value}', { value: shown(edit.old) })}
                      {state === 'value-changed' && c.value !== edit.old && ` · ${t('now {value}', { value: shown(c.value) })}`}
                    </span>
                  )}
                  {problem && <span className={styles.bad}>{t(problem, { count: c.max_length })}</span>}
                </span>
              ) : (
                <span className={styles.fixed}>
                  <span className={styles.mono} title={displayText(c.value)}>
                    {c.missing ? t('Column no longer exists') : shown(c.value)}
                  </span>
                  {c.locked && !c.missing && <span className={styles.tag}>{t(LOCK_TEXT[c.locked])}</span>}
                </span>
              )}
            </li>
          )
        })}
      </ul>

      {notices && (
        <div className={styles.plateFoot}>
          {(state === 'product-changed' || state === 'value-changed') && !write.isPending && (
            <p className={styles.alert} role="alert">
              {state === 'product-changed'
                ? t('The line changed product while you were typing. Nothing will be written for the old product.')
                : t('A value changed in the database while you were typing.')}
              <button type="button" className={styles.button} onClick={discard}>{t('Reload values')}</button>
            </p>
          )}
          {message && (
            <p className={message.ok ? styles.ok : styles.alert} role={message.ok ? 'status' : 'alert'}>{t(message.text)}</p>
          )}
          {query.isError && (
            <p className={styles.alert} role="alert">
              {t('Not updating:')} {apiErrorMessage(query.error, t('The parameters could not be read.'))}
            </p>
          )}
          {!canEdit && <p className={styles.note}>{t('Read only — only an administrator can change these values.')}</p>}
          {canEdit && changed.length > 0 && (
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!canApply}
                onClick={() => setConfirming(true)}>{t('Apply changes ({count})', { count: changed.length })}</button>
              <button type="button" className={styles.button} disabled={write.isPending} onClick={discard}>{t('Discard')}</button>
            </div>
          )}
        </div>
      )}

      {/* Full screen paints only the scene, so the question has to open inside it. */}
      <Dialog container={() => document.fullscreenElement ?? document.body} open={confirming} onClose={() => setConfirming(false)} fullWidth maxWidth="xs" aria-labelledby={`${fieldId}-confirm`}>
        <DialogTitle id={`${fieldId}-confirm`}>{t('Write to {table}?', { table: data.table })}</DialogTitle>
        <DialogContent>
          <p className={styles.note}>
            {data.sku != null ? t('This changes the live row for SKU {sku}.', { sku: data.sku }) : t('This changes the live row.')}
          </p>
          <table className={styles.changes}>
            <thead><tr><th>{t('Column')}</th><th>{t('Current')}</th><th>{t('New')}</th></tr></thead>
            <tbody>
              {changed.map((name) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{shown(draft.values[name].old)}</td>
                  <td>{draft.values[name].text || (column(name)?.nullable ? 'NULL' : '""')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>{t('Cancel')}</Button>
          <Button variant="contained" onClick={apply} disabled={!canApply}>{t('Write values')}</Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}
