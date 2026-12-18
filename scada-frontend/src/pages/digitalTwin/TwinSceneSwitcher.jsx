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
      setError(apiErrorMessage(e, 'That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const openAdd = () => { setName(''); setKind('empty'); setError(''); setAdding(true) }
  const problem = (exceptId) => (name.trim() === '' ? '' : sceneNameProblem(name, layouts, exceptId))
  const submitAdd = () => {
    const p = sceneNameProblem(name, layouts)
    if (p) { setError(p); return }
    run(() => onCreate(name.trim(), kind), () => setAdding(false))
  }
  const submitRename = () => {
    const p = sceneNameProblem(name, layouts, renaming.id)
    if (p) { setError(p); return }
    run(() => onRename(renaming, name.trim()), () => setRenaming(null))
  }

  return (
    <div className={styles.sceneSwitcher}>
      {layouts.length > 0 && (
        <label className={styles.field}>
          <span className={styles.srOnly}>Scene</span>
          <select
            className={styles.select}
            aria-label="Scene"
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
          <button type="button" className={styles.iconButton} disabled={disabled} onClick={openAdd} title="Add a scene" aria-label="Add a scene">
            <AddOutlined fontSize="small" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            disabled={disabled}
            onClick={() => { setError(''); setManaging(true) }}
            title="Rename or delete scenes"
            aria-label="Manage scenes"
          >
            <SettingsOutlined fontSize="small" />
          </button>
        </>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} fullWidth maxWidth="xs">
        <DialogTitle>Add a scene</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="Scene name"
            value={name}
            onChange={(e) => { setName(e.target.value); setError('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitAdd() }}
            error={!!problem(null)}
            helperText={problem(null) || ' '}
          />
          <div className={styles.radioStack} role="radiogroup" aria-label="Start from">
            <label><input type="radio" name="scene-kind" checked={kind === 'empty'} onChange={() => setKind('empty')} /> Start empty and place my own</label>
            <label><input type="radio" name="scene-kind" checked={kind === 'sample'} onChange={() => setKind('sample')} /> Start from the sample line</label>
          </div>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdding(false)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={submitAdd}>Add scene</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={managing} onClose={() => setManaging(false)} fullWidth maxWidth="xs">
        <DialogTitle>Scenes</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <ul className={styles.sceneRows}>
            {layouts.map((l) => (
              <li key={l.id}>
                <span>{l.name}</span>
                <span>
                  <Button size="small" onClick={() => { setName(l.name); setError(''); setRenaming(l) }}>Rename</Button>
                  <Button
                    size="small"
                    color="error"
                    disabled={layouts.length <= 1}
                    onClick={() => { setError(''); setDeleting(l) }}
                  >
                    Delete
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {layouts.length <= 1 && <p className={styles.dialogNote}>A line keeps at least one scene.</p>}
        </DialogContent>
        <DialogActions><Button onClick={() => setManaging(false)}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} fullWidth maxWidth="xs">
        <DialogTitle>Rename scene</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="New name"
            value={name}
            onChange={(e) => { setName(e.target.value); setError('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitRename() }}
            error={!!problem(renaming?.id)}
            helperText={problem(renaming?.id) || ' '}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenaming(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={submitRename}>Rename</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete scene</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <p className={styles.dialogNote}>
            Delete “{deleting?.name}” with all its objects and data connections? This cannot be undone.
          </p>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => run(() => onDelete(deleting), () => setDeleting(null))}>
            Delete scene
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}
