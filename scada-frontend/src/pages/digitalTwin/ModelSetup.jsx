import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, Alert } from '@mui/material'
import { Box3, Vector3 } from 'three'
import { apiErrorMessage } from '@/api/client'
import { saveLightModel, saveTwinModel } from '@/api/digitalTwin'
import { useTranslation } from '@/i18n'
import { libraryKey, useModelLibrary } from './ModelLibraryProvider'
import { modelLibrary } from './modelLibrary'
import { LocalLoader } from './localLoader'
import { NO_LIGHT, fileSize, shrinkModel } from './shrinkModel'
import { TYPES } from './twinDoc'
import UploadedModels, { uploadedKey } from './UploadedModels'
import styles from './ConfigSetup.module.css'

async function dimensions(file) {
  const { scene } = await new LocalLoader().parse(await file.arrayBuffer())
  try {
    const size = new Box3().setFromObject(scene, true).getSize(new Vector3()).toArray()
    if (!size.every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid dimensions')
    return size.map(n => String(Number(n.toPrecision(5))))
  } finally {
    scene.traverse(node => {
      node.geometry?.dispose()
      for (const mat of [node.material].flat().filter(Boolean)) {
        for (const value of Object.values(mat)) {
          if (value?.isTexture) {
            value.image?.close?.()
            value.dispose()
          }
        }
        mat.dispose()
      }
    })
  }
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The id of the model just added, from the library the server returned. */
const addedId = (library, category, name) => library.categories
  .find(c => same(c.name, category))?.models.find(m => same(m.name, name))?.id

function ModelDialog({ start, close, notify }) {
  const t = useTranslation()
  const { categories } = useModelLibrary()
  const client = useQueryClient()
  const [creating, setCreating] = useState(start === 'category')
  const [category, setCategory] = useState('Machine')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('machine')
  const [file, setFile] = useState(null)
  const [name, setName] = useState('')
  const [size, setSize] = useState(['', '', ''])
  const [shrunk, setShrunk] = useState(null) // shrinkGlb's result for `file`
  const [useLight, setUseLight] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const selected = categories.find(c => c.title === category)

  async function chooseFile(event) {
    const next = event.target.files[0]
    setFile(null)
    setShrunk(null)
    setUseLight(true)
    setError('')
    setSize(['', '', ''])
    if (!next) return
    if (!/\.glb$/i.test(next.name) || next.size > 80 * 1024 * 1024) {
      setError('Choose a GLB file up to 80 MiB.')
      return
    }
    setBusy('Reading model…')
    try {
      setSize(await dimensions(next))
      setName(next.name.replace(/\.glb$/i, '').slice(0, 100))
      setBusy(t('Making a light version…'))
      setShrunk(await shrinkModel(next))
      setFile(next)
    } catch {
      setError('Cannot read this model. Export a 3D GLB with embedded textures and uncompressed geometry.')
    } finally {
      setBusy('')
    }
  }

  async function save(event) {
    event.preventDefault()
    if (busy) return
    setBusy(creating ? 'Creating…' : 'Uploading…')
    setError('')
    try {
      const result = await saveTwinModel(creating
        ? { category: title.trim(), kind }
        : { category, kind: selected.type, file, name: name.trim(), size })
      let library = result
      let lightFailed = false
      if (!creating && shrunk?.data && useLight) {
        // The model is in the library already, so a failure here only leaves it heavy.
        setBusy(t('Saving the light version…'))
        try {
          library = await saveLightModel(addedId(result, category, name), new Blob([shrunk.data]))
        } catch {
          lightFailed = true
        }
      }
      await client.cancelQueries({ queryKey: libraryKey })
      client.setQueryData(libraryKey, modelLibrary(library))
      client.invalidateQueries({ queryKey: uploadedKey })
      if (creating) {
        setCategory(title.trim())
        setTitle('')
        setCreating(false)
      } else {
        if (lightFailed) {
          notify('warning', t('{name} was added, but the light version could not be saved. Use Make lighter to try again.', { name: name.trim() }))
        } else {
          notify('success', `${name.trim()} added to Symbols / ${category}.`)
        }
        close()
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save the library. Check the API and try again.'))
    } finally {
      setBusy('')
    }
  }

  const ready = creating ? title.trim() : selected && file && name.trim() && size.every(n => Number(n) > 0)
  return (
    <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : close}>
      <form onSubmit={save}>
        <DialogTitle>{creating ? 'New model category' : 'Upload GLB model'}</DialogTitle>
        <DialogContent>
          <div className={styles.dialogBody}>
            {error && <Alert severity="error">{error}</Alert>}
            {creating ? <>
              <label className={styles.field}>Category name
                <input autoFocus required maxLength={80} value={title} placeholder="Packaging" disabled={!!busy}
                  onChange={e => setTitle(e.target.value)} />
              </label>
              <label className={styles.field}>Behaviour
                <select value={kind} disabled={!!busy} onChange={e => setKind(e.target.value)}>
                  {TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <p className={styles.hint}>Choose machine for general equipment, camera for inspection, product for items riding a belt, or conveyor for a moving belt.</p>
            </> : <>
              <div className={styles.actionsRow}>
                <label className={`${styles.field} ${styles.fieldWide}`}>Category
                  <select value={category} disabled={!!busy} onChange={e => setCategory(e.target.value)}>
                    {categories.map(c => <option key={c.title} value={c.title}>{c.title} ({c.type})</option>)}
                  </select>
                </label>
                <Button disabled={!!busy} onClick={() => { setCreating(true); setError('') }}>New category</Button>
              </div>
              <label className={styles.field}>GLB file (up to 80 MiB)
                <input type="file" accept=".glb" disabled={!!busy} onChange={chooseFile} />
              </label>
              {file && <>
                <p className={styles.hint}>{file.name}</p>
                {shrunk?.data ? <>
                  <table className={styles.sizes}>
                    <tbody>
                      {[['Original', shrunk.before], ['Light', shrunk.after]].map(([label, v]) => (
                        <tr key={label}>
                          <th scope="row">{t(label)}</th>
                          <td>{fileSize(v.bytes)}</td>
                          <td>{t('{count} triangles', { count: v.triangles.toLocaleString('en-US') })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <label className={styles.check}>
                    <input type="checkbox" checked={useLight} disabled={!!busy} onChange={e => setUseLight(e.target.checked)} />
                    {t('Use the light version')}
                  </label>
                </> : shrunk && <p className={styles.hint}>{t(NO_LIGHT[shrunk.reason])}</p>}
                <label className={styles.field}>Model name
                  <input required maxLength={100} disabled={!!busy} value={name} onChange={e => setName(e.target.value)} />
                </label>
                <div className={styles.fields}>
                  {['Length', 'Height', 'Width'].map((axis, i) => (
                    <label key={axis} className={`${styles.field} ${styles.fieldWide}`}>{axis} (m)
                      <input type="number" min="0" step="any" required disabled={!!busy} value={size[i]}
                        onChange={e => setSize(size.map((v, j) => j === i ? e.target.value : v))} />
                    </label>
                  ))}
                </div>
              </>}
              <p className={styles.hint}>Models are shared across all lines and served as public site files. Upload only files intended for that audience.</p>
            </>}
          </div>
        </DialogContent>
        <DialogActions>
          <Button disabled={!!busy} onClick={close}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={!!busy || !ready}>
            {busy || (creating ? 'Create category' : 'Upload model')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

export default function ModelSetup({ notify }) {
  const [mode, setMode] = useState(null)
  const { categories, models, warnings } = useModelLibrary()
  return (
    <section className={styles.card} style={{ marginBottom: 'var(--space-3)' }}>
      <div className={styles.cardHead}>
        <h3>3D model library</h3>
        <span className={styles.hint}>{categories.length} categories · {models.size} GLB models</span>
        <button className={styles.button} onClick={() => setMode('category')}>New category</button>
        <button className={`${styles.button} ${styles.primary}`} onClick={() => setMode('upload')}>Upload GLB</button>
      </div>
      {warnings.map((warning, i) => <p key={i} role="alert" className={styles.error}>{warning}</p>)}
      <UploadedModels />
      {mode && <ModelDialog start={mode} close={() => setMode(null)} notify={notify} />}
    </section>
  )
}
