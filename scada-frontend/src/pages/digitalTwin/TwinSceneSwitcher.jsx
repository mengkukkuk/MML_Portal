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
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import TextField from '@mui/material/TextField'
import { apiErrorMessage } from '@/api/client'
import PlantGroupsEditor from './PlantGroupsEditor'
import TwinScenePicker from './TwinScenePicker'
import { branchLabel } from './plantTree'
import { sceneNameProblem } from './sceneName'
import styles from './DigitalTwin.module.css'

/**
 * The scene picker: choose a scene of any plant, and (admins) add scenes, rename or delete the
 * open line's (`layouts`), and arrange lines by region, factory and branch. `catalog` is every
 * group, line and scene; `groupsError` is set when the server could not send it.
 *
 * The caller owns what each action does and returns a promise; a rejection is shown
 * in the dialog that asked. `disabled` freezes the control while a scene is being
 * edited, so a scene cannot be switched away from, renamed or deleted under an open draft.
 */
export default function TwinSceneSwitcher({
  catalog, groupsError, line, layouts, activeId, canManage, disabled, onOpen, onSelect, onCreate, onRename, onDelete, onGroupsChanged,
}) {
  const t = useTranslation()
  const [adding, setAdding] = useState(false)
  const [managing, setManaging] = useState(false)
  const [tab, setTab] = useState('groups')
  const [addTo, setAddTo] = useState('') // the new scene's line, by code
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

  const openAdd = (code) => { setName(''); setKind('empty'); setAddTo(code); setError(''); setAdding(true) }
  const addLine = catalog.lines.find((l) => l.code === addTo)
  const addSiblings = catalog.scenes.filter((s) => s.line_id === addLine?.id)
  const problem = (exceptId, siblings = layouts) => (name.trim() === '' ? '' : sceneNameProblem(name, siblings, exceptId, t))
  const submitAdd = () => {
    const p = sceneNameProblem(name, addSiblings, null, t)
    if (p) { setError(p); return }
    run(() => onCreate(name.trim(), kind, addTo), () => setAdding(false))
  }
  const submitRename = () => {
    const p = sceneNameProblem(name, layouts, renaming.id, t)
    if (p) { setError(p); return }
    run(() => onRename(renaming, name.trim()), () => setRenaming(null))
  }

  return (
    <div className={styles.sceneSwitcher}>
      <TwinScenePicker catalog={catalog} line={line} activeId={activeId} disabled={disabled} onOpen={onOpen} onSelect={onSelect}
        canManage={canManage && !groupsError} onChanged={onGroupsChanged} onAddScene={openAdd}
        activeName={layouts.find((l) => l.id === activeId)?.name} />
      {canManage && (
        <>
          <button type="button" className={styles.iconButton} disabled={disabled} onClick={() => openAdd(line.code)} title={t('Add a scene')} aria-label={t('Add a scene')}>
            <AddOutlined fontSize="small" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            disabled={disabled}
            onClick={() => { setError(''); onOpen(); setManaging(true) }}
            title={t('Manage plants and scenes')}
            aria-label={t('Manage plants and scenes')}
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
            error={!!problem(null, addSiblings)}
            helperText={problem(null, addSiblings) || ' '}
          />
          <label className={styles.setupField}>
            {t('Production line')}
            <select className={styles.select} value={addTo} onChange={(e) => { setAddTo(e.target.value); setError('') }}>
              {catalog.lines.map((l) => (
                <option key={l.id} value={l.code}>{[branchLabel(catalog.groups, l.branch_id), l.name].filter(Boolean).join(' / ')}</option>
              ))}
            </select>
          </label>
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

      <Dialog open={managing} onClose={() => setManaging(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('Manage plants and scenes')}</DialogTitle>
        <DialogContent className={styles.dialogStack}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)}>
            <Tab value="groups" label={t('Plants')} />
            <Tab value="scenes" label={t('Scenes of {name}', { name: line.name })} />
          </Tabs>
          {tab === 'groups' && (groupsError
            ? <Alert severity="warning">{groupsError}</Alert>
            : <PlantGroupsEditor catalog={catalog} onChanged={onGroupsChanged} />)}
          {tab === 'scenes' && <ul className={styles.sceneRows}>
            {layouts.map((l) => (
              <li key={l.id}>
                <span>{l.name}</span>
                <span>
                  <Button size="small" onClick={() => { setName(l.name); setError(''); setRenaming(l) }}>{t('Rename')}</Button>
                  <Button
                    size="small"
                    color="error"
                    onClick={() => { setError(''); setDeleting(l) }}
                  >
                    {t('Delete')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>}
          {tab === 'scenes' && layouts.length === 0 && <p className={styles.dialogNote}>{t('No scene yet')}</p>}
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
