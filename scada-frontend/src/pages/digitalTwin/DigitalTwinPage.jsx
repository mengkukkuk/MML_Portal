import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import { Link, useBlocker, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Snackbar from '@mui/material/Snackbar'
import { apiErrorMessage } from '@/api/client'
import {
  createTwinLayout, createTwinLine, deleteTwinLayout, fetchTwinLayout, fetchTwinLayouts, fetchTwinLines, fetchTwinOverview, saveTwinLayout,
} from '@/api/digitalTwin'
import { useAuthStore } from '@/stores/auth'
import useNotify from '../monitor/hooks/useNotify'
import { UnsavedChangesDialog } from '../monitor/EditorDialogs'
import ModelLibraryProvider from './ModelLibraryProvider'
import TwinEditor from './TwinEditor'
import TwinViewer from './TwinViewer'
import useTwinDocument from './useTwinDocument'
import useTwinLive from './useTwinLive'
import TwinSceneSwitcher from './TwinSceneSwitcher'
import TwinSetup from './TwinSetup'
import { emptyScene, starterScene } from './twinDoc'
import { parseLayoutParam, parseLineParam, twinPath } from './twinLinks'
import styles from './DigitalTwin.module.css'

const POLL_MS = 2000

/**
 * DigitalTwinPage — the live 3D production line (route: /digital-twin).
 *
 * Devices POST their results to the twin's ingest API; this page only reads. The
 * scene is a revision-checked document in the `digi_twin` schema, and what moves in
 * it moves from the data columns an admin bound to each belt, product and machine.
 */
export default function DigitalTwinPage() {
  const t = useTranslation()
  const canEdit = useAuthStore((s) => s.user?.role ?? null) === 'admin'
  const queryClient = useQueryClient()
  const { snackbar, notify, closeSnackbar } = useNotify()
  const [searchParams, setSearchParams] = useSearchParams()
  // The open line and scene ride in the URL (?line=&layout=): the sub-pages read them back.
  const [lineCode, setLineCode] = useState(() => parseLineParam(searchParams.toString()))
  const [layoutId, setLayoutId] = useState(() => parseLayoutParam(searchParams.toString()))
  const [selectedId, setSelectedId] = useState(null)
  const [editing, setEditing] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)

  const linesQuery = useQuery({ queryKey: ['twin-lines'], queryFn: fetchTwinLines, retry: false })
  const lines = linesQuery.data ?? []
  const line = lines.find((l) => l.code === lineCode) ?? lines[0] ?? null

  const layoutsQuery = useQuery({
    queryKey: ['twin-layouts', line?.code],
    queryFn: () => fetchTwinLayouts(line.code),
    enabled: !!line,
  })
  const layouts = layoutsQuery.data ?? []
  const activeLayoutId = layouts.some((l) => l.id === layoutId) ? layoutId : (layouts[0]?.id ?? null)

  const overviewQuery = useQuery({
    queryKey: ['twin-overview', line?.code],
    queryFn: () => fetchTwinOverview(line.code),
    enabled: !!line,
    refetchInterval: 5000,
  })

  useEffect(() => {
    if (!line || !activeLayoutId) return
    const next = new URLSearchParams(searchParams)
    next.set('layout', String(activeLayoutId))
    if (lines.length > 1) next.set('line', line.code)
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true })
  }, [line, lines.length, activeLayoutId, searchParams, setSearchParams])

  const doc = useTwinDocument({
    layoutId: activeLayoutId, notify, onConflict: () => setConflictOpen(true),
  })
  const live = useTwinLive({
    scene: doc.scene,
    devices: overviewQuery.data?.devices ?? [],
    intervalMs: POLL_MS,
    enabled: !!doc.scene,
  })

  // Leaving the page with unsaved edits asks first (in-app navigation; tab close is
  // handled by the editor's beforeunload).
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (
    editing && doc.dirty && currentLocation.pathname !== nextLocation.pathname
  ))
  useEffect(() => { if (!editing) setConflictOpen(false) }, [editing])

  const [setupBusy, setSetupBusy] = useState(false)
  const [setupError, setSetupError] = useState('')

  const createLine = async ({ code, name }) => {
    setSetupBusy(true)
    setSetupError('')
    try {
      const row = await createTwinLine({ code, name })
      await queryClient.invalidateQueries({ queryKey: ['twin-lines'] })
      setLineCode(row.code)
    } catch (e) {
      setSetupError(apiErrorMessage(e, t('Could not create the line.')))
    } finally {
      setSetupBusy(false)
    }
  }

  // One scene made: becomes the open one. An empty scene has nothing to look at, so it
  // opens ready to place the first symbol.
  const makeScene = async (name, kind) => {
    const row = await createTwinLayout(line.code, {
      name, doc: kind === 'sample' ? starterScene() : emptyScene(),
    })
    await queryClient.invalidateQueries({ queryKey: ['twin-layouts', line.code] })
    setLayoutId(row.id)
    setSelectedId(null)
    if (kind === 'empty') setEditing(true)
  }

  const createScene = async (kind) => {
    setSetupBusy(true)
    setSetupError('')
    try {
      await makeScene('Main', kind)
    } catch (e) {
      setSetupError(apiErrorMessage(e, t('Could not create the scene.')))
    } finally {
      setSetupBusy(false)
    }
  }

  const renameScene = async (layout, name) => {
    // A rename is a save, so it carries the scene back with the revision it was read at.
    const current = await fetchTwinLayout(layout.id)
    await saveTwinLayout(layout.id, { revision: current.revision, doc: current.doc, name })
    await queryClient.invalidateQueries({ queryKey: ['twin-layouts', line.code] })
    // The open draft now holds an older revision: take the server's.
    if (layout.id === activeLayoutId) {
      await queryClient.invalidateQueries({ queryKey: ['twin-layout', layout.id] })
      doc.reload()
    }
  }

  const deleteScene = async (layout) => {
    await deleteTwinLayout(layout.id)
    queryClient.removeQueries({ queryKey: ['twin-layout', layout.id] })
    await queryClient.invalidateQueries({ queryKey: ['twin-layouts', line.code] })
    if (layout.id === activeLayoutId) { setLayoutId(null); setSelectedId(null) }
  }

  let body
  if (linesQuery.isError) {
    body = <Alert severity="warning">{apiErrorMessage(linesQuery.error, t('The digital twin service is not available.'))}</Alert>
  } else if (linesQuery.isPending) {
    body = <p className={styles.empty}>{t('Loading the production line…')}</p>
  } else if (!line) {
    body = (
      <TwinSetup
        stage="line" canEdit={canEdit} busy={setupBusy} error={setupError} onCreateLine={createLine}
      />
    )
  } else if (layoutsQuery.isSuccess && layouts.length === 0) {
    body = (
      <TwinSetup
        stage="scene" lineName={line.name} canEdit={canEdit} busy={setupBusy} error={setupError}
        onCreateScene={createScene}
      />
    )
  } else if (doc.scene && editing && canEdit) {
    body = (
      <div className={styles.editorHost}>
      <TwinEditor
        doc={doc}
        devices={overviewQuery.data?.devices ?? []}
        selectedId={selectedId}
        onSelect={setSelectedId}
        speeds={live.speeds}
        tones={live.tones}
        signals={live.signals}
        readings={live.readings}
        conflictOpen={conflictOpen}
        onConflictClose={() => setConflictOpen(false)}
        onExit={() => { setEditing(false); setSelectedId(null) }}
        notify={notify}
      />
      </div>
    )
  } else if (doc.scene) {
    body = <TwinViewer key={activeLayoutId} scene={doc.scene} live={live} selectedId={selectedId} onSelect={setSelectedId} canEdit={canEdit} layoutId={activeLayoutId} />
  } else if (doc.error) {
    body = <Alert severity="error">{apiErrorMessage(doc.error, t('The scene could not be loaded.'))}</Alert>
  } else {
    body = <p className={styles.empty}>{t('Loading the scene…')}</p>
  }

  const dataOk = !live.error
  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        {/* The scene picker is the heading once there is a line; until then say where we are. */}
        {!line && <span className={styles.title}>{t('Digital Twin')}</span>}
        {lines.length > 1 && (
          <label className={styles.field}>{t('Line')}
            <select className={styles.select} value={line?.code ?? ''} onChange={(e) => { setLineCode(e.target.value); setLayoutId(null); setSelectedId(null) }}>
              {lines.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </label>
        )}
        {line && (
          <TwinSceneSwitcher
            layouts={layouts}
            activeId={activeLayoutId}
            canManage={canEdit}
            disabled={editing}
            onSelect={(id) => { setLayoutId(id); setSelectedId(null) }}
            onCreate={makeScene}
            onRename={renameScene}
            onDelete={deleteScene}
          />
        )}
        {line && !editing && (
          <nav className={styles.pageLinks} aria-label={t('Digital twin pages')}>
            <Link className={styles.button} to={twinPath('stations', activeLayoutId, lines.length > 1 ? line.code : null)}>{t('Live Stations')}</Link>
            <Link className={styles.button} to={twinPath('alerts', activeLayoutId, lines.length > 1 ? line.code : null)}>{t('Alerts')}</Link>
            {canEdit
              ? <Link className={styles.button} to={twinPath('setup', activeLayoutId, lines.length > 1 ? line.code : null)}>{t('Config & setup')}</Link>
              : <button type="button" className={styles.button} disabled title={t('Admins only')}>{t('Config & setup')}</button>}
          </nav>
        )}
        <span className={styles.spacer} />
        {doc.scene && <>
          <span className={`${styles.hint} ${styles.mouseHint}`}>{t('Drag to orbit · right-drag to pan · scroll to zoom · click an object for details')}</span>
          <span className={`${styles.hint} ${styles.touchHint}`}>{t('One finger turns · two fingers move and zoom · tap an object for details')}</span>
        </>}
        {doc.scene && !editing && (
          <button type="button" className={styles.button} disabled={!canEdit} title={canEdit ? undefined : t('Admins only')} onClick={() => setEditing(true)}>{t('Edit scene')}</button>
        )}
        {editing && <span className={`${styles.chip} ${styles.chipWarn}`}>{t('Editing')}</span>}
        {doc.scene && (
          <span className={`${styles.chip} ${dataOk ? styles.chipOk : styles.chipWarn}`}>
            <span className={styles.dot} />{dataOk ? t('Live') : t('Data error')}
          </span>
        )}
      </div>
      <ModelLibraryProvider>{body}</ModelLibraryProvider>
      <UnsavedChangesDialog
        open={blocker.state === 'blocked'}
        onStay={() => blocker.reset?.()}
        onDiscard={() => { doc.cancel(); setEditing(false); blocker.proceed?.() }}
      />
      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={closeSnackbar}
      >
        <Alert severity={snackbar.severity} onClose={closeSnackbar}>{snackbar.message}</Alert>
      </Snackbar>
    </div>
  )
}
