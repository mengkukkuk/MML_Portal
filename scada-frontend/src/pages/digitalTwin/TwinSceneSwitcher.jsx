import { useTranslation } from '@/i18n'
import { useState } from 'react'
import AddOutlined from '@mui/icons-material/AddOutlined'
import SettingsOutlined from '@mui/icons-material/SettingsOutlined'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import { apiErrorMessage } from '@/api/client'
import { sceneNameProblem } from './sceneName'
import styles from './DigitalTwin.module.css'

/**
 * The scene picker of a production line: choose a scene, and (admins) add, rename
 * or delete scenes. The same idea as the Monitor's drawing switcher.
 *
 * The caller owns what each action does and returns a promise; a rejection is shown
 * in the dialog that asked. `disabled` freezes the control while a scene is being
 * edited, so a scene cannot be switched away from, renamed or deleted under an open draft.
 */
export default function TwinSceneSwitcher({
  layouts, activeId, canManage, disabled, onSelect, onCreate, onRename, onDelete,
}) {
  const t = useTranslation()
  const [adding, setAdding] = useState(false)
  const [managing, setManaging] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState('empty')
  const [renaming, setRenaming] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (fn, done) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      done()
    } catch (e) {
      setError(apiErrorMessage(e, t('That did not work. Try again.')))
    } finally {
      setBusy(false)
    }
  }

  const openAdd = () => { setName(''); setKind('empty'); setError(''); setAdding(true) }
  const problem = (exceptId) => (name.trim() === '' ? '' : sceneNameProblem(name, layouts, exceptId, t))
  const submitAdd = () => {
    const p = sceneNameProblem(name, layouts, null, t)
    if (p) { setError(p); return }
    run(() => onCreate(name.trim(), kind), () => setAdding(false))
  }
  const submitRename = () => {
    const p = sceneNameProblem(name, layouts, renaming.id, t)
    if (p) { setError(p); return }
    run(() => onRename(renaming, name.trim()), () => setRenaming(null))
  }

  return (
    <div className={styles.sceneSwitcher}>
      {layouts.length > 0 && (
        <label className={styles.field}>
          <span className={styles.srOnly}>{t('Scene')}</span>
          <select
            className={styles.select}
            aria-label={t('Scene')}
            value={activeId ?? ''}
            disabled={disabled}
            onChange={(e) => onSelect(Number(e.target.value))}
          >
            {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {canManage && (
        <>
          <button type="button" className={styles.iconButton} disabled={disabled} onClick={openAdd} title={t('Add a scene')} aria-label={t('Add a scene')}>
            <AddOutlined fontSize="small" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            disabled={disabled}
            onClick={() => { setError(''); setManaging(true) }}
            title={t('Rename or delete scenes')}
            aria-label={t('Manage scenes')}
          >
            <SettingsOutlined fontSize="small" />
          </button>
        </>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('Add a scene')}</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label={t('Scene name')}
            value={name}
            onChange={(e) => { setName(e.target.value); setError('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitAdd() }}
            error={!!problem(null)}
            helperText={problem(null) || ' '}
          />
          <div className={styles.radioStack} role="radiogroup" aria-label={t('Start from')}>
            <label><input type="radio" name="scene-kind" checked={kind === 'empty'} onChange={() => setKind('empty')} /> {t('Start empty and place my own')}</label>
            <label><input type="radio" name="scene-kind" checked={kind === 'sample'} onChange={() => setKind('sample')} /> {t('Start from the sample line')}</label>
          </div>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdding(false)}>{t('Cancel')}</Button>
          <Button variant="contained" disabled={busy} onClick={submitAdd}>{t('Add scene')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={managing} onClose={() => setManaging(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('Scenes')}</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <ul className={styles.sceneRows}>
            {layouts.map((l) => (
              <li key={l.id}>
                <span>{l.name}</span>
                <span>
                  <Button size="small" onClick={() => { setName(l.name); setError(''); setRenaming(l) }}>{t('Rename')}</Button>
                  <Button
                    size="small"
                    color="error"
                    disabled={layouts.length <= 1}
                    onClick={() => { setError(''); setDeleting(l) }}
                  >
                    {t('Delete')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {layouts.length <= 1 && <p className={styles.dialogNote}>{t('A line keeps at least one scene.')}</p>}
        </DialogContent>
        <DialogActions><Button onClick={() => setManaging(false)}>{t('Close')}</Button></DialogActions>
      </Dialog>

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('Rename scene')}</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label={t('New name')}
            value={name}
            onChange={(e) => { setName(e.target.value); setError('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitRename() }}
            error={!!problem(renaming?.id)}
            helperText={problem(renaming?.id) || ' '}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenaming(null)}>{t('Cancel')}</Button>
          <Button variant="contained" disabled={busy} onClick={submitRename}>{t('Rename')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('Delete scene')}</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <p className={styles.dialogNote}>
            {t('Delete “{name}” with all its objects and data connections? This cannot be undone.', { name: deleting?.name })}
          </p>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>{t('Cancel')}</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => run(() => onDelete(deleting), () => setDeleting(null))}>
            {t('Delete scene')}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}
