import { useTranslation } from '@/i18n'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { apiErrorMessage } from '@/api/client'
import { deleteTwinDevice, fetchDevices } from '@/api/digitalTwin'
import styles from './PlantGroups.module.css'

/**
 * Admin: the devices registered to one line, each with a Delete. Deleting takes everything the
 * device ever sent, so it is always confirmed by name. `onChanged` refreshes the plant tree.
 */
export default function LineDevices({ line, onChanged }) {
  const t = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['twin-devices', line.code], queryFn: () => fetchDevices(line.code) })
  const [doomed, setDoomed] = useState([]) // the devices the open dialog is about
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const devices = query.data ?? []

  const ask = (list) => { setError(''); setDoomed(list); setAsking(true) }
  const remove = async () => {
    setBusy(true)
    setError('')
    let left = doomed
    try {
      for (const d of doomed) {
        await deleteTwinDevice(d.code)
        left = left.filter((x) => x !== d)
      }
      setAsking(false)
    } catch (e) {
      setDoomed(left) // those already gone are not asked about again
      setError(apiErrorMessage(e, t('That did not work. Try again.')))
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['twin-devices'] }),
        queryClient.invalidateQueries({ queryKey: ['twin-overview'] }),
        onChanged(),
      ])
      setBusy(false)
    }
  }
  const lastSeen = (d) => {
    if (d.online) return t('Sending data now')
    return d.last_seen_at ? t('Last seen {time}', { time: new Date(d.last_seen_at).toLocaleString() }) : t('Never sent data')
  }

  return (
    <div className={styles.devices}>
      {query.isPending && <p className={styles.none}>{t('Loading…')}</p>}
      {query.isError && <Alert severity="warning">{apiErrorMessage(query.error, t('The devices could not be loaded.'))}</Alert>}
      {query.isSuccess && !devices.length && <p className={styles.none}>{t('This line has no devices.')}</p>}
      <ul>
        {devices.map((d) => (
          <li key={d.code} className={styles.editRow}>
            <span className={styles.name}>{d.code} <small>{d.name} · {lastSeen(d)}</small></span>
            <Button size="small" color="error" aria-label={t('Delete {name}', { name: d.code })} onClick={() => ask([d])}>{t('Delete')}</Button>
          </li>
        ))}
      </ul>
      {devices.length > 1 && <Button size="small" color="error" onClick={() => ask(devices)}>{t('Delete all {count} devices', { count: devices.length })}</Button>}

      <Dialog open={asking} onClose={busy ? undefined : () => setAsking(false)} fullWidth maxWidth="xs" aria-labelledby="delete-devices">
        <DialogTitle id="delete-devices">{t('Delete devices from {name}?', { name: line.name })}</DialogTitle>
        <DialogContent className={styles.editor}>
          <ul className={styles.doomed}>
            {doomed.map((d) => <li key={d.code}><strong>{d.code}</strong> {d.name}</li>)}
          </ul>
          <p className={styles.note}>{t('Their inspection results, readings, alerts and settings are deleted too. This cannot be undone.')}</p>
          <p className={styles.note}>{t('Scenes that use these devices will show them as not found.')}</p>
          {doomed.some((d) => d.online) && <Alert severity="warning">{t('Still sending data: {names}. The portal will refuse it from now on.', { names: doomed.filter((d) => d.online).map((d) => d.code).join(', ') })}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setAsking(false)}>{t('Cancel')}</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={remove}>{t('Delete devices')}</Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}
