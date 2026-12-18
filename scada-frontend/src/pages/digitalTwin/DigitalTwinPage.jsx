import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Snackbar from '@mui/material/Snackbar'
import { apiErrorMessage } from '@/api/client'
import {
  createTwinLayout, fetchTwinLayouts, fetchTwinLines, fetchTwinOverview,
} from '@/api/digitalTwin'
import { useAuthStore } from '@/stores/auth'
import useNotify from '../monitor/hooks/useNotify'
import { UnsavedChangesDialog } from '../monitor/EditorDialogs'
import TwinEditor from './TwinEditor'
import TwinViewer from './TwinViewer'
import useTwinDocument from './useTwinDocument'
import useTwinLive from './useTwinLive'
import { starterScene } from './twinDoc'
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
  const canEdit = useAuthStore((s) => s.user?.role ?? null) === 'admin'
  const queryClient = useQueryClient()
  const { snackbar, notify, closeSnackbar } = useNotify()
  const [lineCode, setLineCode] = useState(null)
  const [layoutId, setLayoutId] = useState(null)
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

  const createMain = async () => {
    try {
      const row = await createTwinLayout(line.code, { name: 'Main', doc: starterScene() })
      await queryClient.invalidateQueries({ queryKey: ['twin-layouts', line.code] })
      setLayoutId(row.id)
    } catch (e) {
      notify(apiErrorMessage(e, 'Could not create the layout.'), 'error')
    }
  }

  let body
  if (linesQuery.isError) {
    body = <Alert severity="warning">{apiErrorMessage(linesQuery.error, 'The digital twin service is not available.')}</Alert>
  } else if (linesQuery.isPending) {
    body = <p className={styles.empty}>Loading the production line…</p>
  } else if (!line) {
    body = <p className={styles.empty}>No production line yet. A line appears here once it is created for the digital twin.</p>
  } else if (layoutsQuery.isSuccess && layouts.length === 0) {
    body = (
      <p className={styles.empty}>
        This line has no 3D scene yet.{' '}
        {canEdit
          ? <button type="button" className={styles.button} onClick={createMain}>Create the main scene</button>
          : 'Ask an administrator to create one.'}
      </p>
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
        conflictOpen={conflictOpen}
        onConflictClose={() => setConflictOpen(false)}
        onExit={() => { setEditing(false); setSelectedId(null) }}
      />
      </div>
    )
  } else if (doc.scene) {
    body = <TwinViewer scene={doc.scene} live={live} selectedId={selectedId} onSelect={setSelectedId} />
  } else if (doc.error) {
    body = <Alert severity="error">{apiErrorMessage(doc.error, 'The scene could not be loaded.')}</Alert>
  } else {
    body = <p className={styles.empty}>Loading the scene…</p>
  }

  const dataOk = !live.error
  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <span className={styles.title}>Digital Twin{line ? ` · ${line.name}` : ''}</span>
        {lines.length > 1 && (
          <label className={styles.field}>Line
            <select className={styles.select} value={line?.code ?? ''} onChange={(e) => { setLineCode(e.target.value); setLayoutId(null); setSelectedId(null) }}>
              {lines.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </label>
        )}
        {layouts.length > 1 && (
          <label className={styles.field}>Scene
            <select className={styles.select} value={activeLayoutId ?? ''} onChange={(e) => { setLayoutId(Number(e.target.value)); setSelectedId(null) }}>
              {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
        <span className={styles.spacer} />
        <span className={styles.hint}>Drag to orbit · right-drag to pan · scroll to zoom · click an object for details</span>
        {doc.scene && canEdit && !editing && (
          <button type="button" className={styles.button} onClick={() => setEditing(true)}>Edit scene</button>
        )}
        {editing && <span className={`${styles.chip} ${styles.chipWarn}`}>Editing</span>}
        {doc.scene && (
          <span className={`${styles.chip} ${dataOk ? styles.chipOk : styles.chipWarn}`}>
            <span className={styles.dot} />{dataOk ? 'Live' : 'Data error'}
          </span>
        )}
      </div>
      {body}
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
