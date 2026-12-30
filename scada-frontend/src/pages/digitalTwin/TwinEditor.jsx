import { useTranslation } from '@/i18n'
import { useModelLibrary } from './ModelLibraryProvider'
import { useCallback, useEffect, useRef, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import MimicCommandBar from '../monitor/MimicCommandBar'
import EditorShell from '../monitor/view/EditorShell'
import useEditorChrome from '../monitor/hooks/useEditorChrome'
import { UnsavedChangesDialog } from '../monitor/EditorDialogs'
import { nudgeObject } from './editing'
import TwinBindingDialog from './TwinBindingDialog'
import TwinBlocks from './TwinBlocks'
import TwinInspector from './TwinInspector'
import useImageFolders from './useImageFolders'
import TwinPalette, { DRAG_TYPE } from './TwinPalette'
import SceneGizmo from './SceneGizmo'
import SceneResize, { SIZE_NAMES } from './SceneResize'
import DrawBeltLayer from './DrawBeltLayer'
import { drawnBelt, snapDrawPoint } from './drawBelt'
import { settleBelt } from './beltLinks'
import { shapeOf } from './beltPath'
import TwinScene from './TwinScene'
import {
  MAX_OBJECTS, TYPES, VARIANTS, addObject, duplicateObject, moveObject, newObject, patchObject, removeObject, rotateObject, snapPoint,
} from './twinDoc'
import styles from './TwinEditor.module.css'

const ARROWS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

function withBinding(obj, field, binding) {
  if (typeof field === 'number') {
    const animations = obj.options.animations.map((a, i) => i === field ? { ...a, binding: binding ?? undefined } : a)
    return { options: { animations } }
  }
  if (field === 'speed') {
    return { options: { speed: { ...obj.options.speed, binding: binding ?? undefined } } }
  }
  if (field === 'split') {
    return { options: { split: { ...obj.options.split, binding: binding ?? undefined } } }
  }
  return { options: { [field]: binding ?? undefined } }
}

/**
 * Edit mode of the 3D line: the Monitor's editor workspace (rails, command bar,
 * undo/redo, save with revision) around a 3D scene. Objects drag on the floor, symbols
 * drop in from the palette, everything else is set in the inspector.
 *
 * `doc` is useTwinDocument's result. A save that loses the revision race (409) opens a
 * dialog and keeps the draft; leaving with unsaved changes asks first.
 */
export default function TwinEditor({
  doc, devices, selectedId, onSelect, speeds, tones, signals, readings, head, conflictOpen, onConflictClose, onExit, notify, fullscreen,
}) {
  const t = useTranslation()
  const { models } = useModelLibrary()
  const chrome = useEditorChrome()
  const { folders: imageFolders, status: imageFoldersStatus } = useImageFolders()
  const stageRef = useRef(null)
  const probeRef = useRef(null)
  const dragRef = useRef(null)
  const [transforming, setTransforming] = useState(false)
  const [resizing, setResizing] = useState(false) // model transformation is on
  const [pulledDim, setPulledDim] = useState(null) // the size a pull is changing
  const [hand, setHand] = useState(false)
  const [gizmoVersion, setGizmoVersion] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [binding, setBinding] = useState(null) // { id, field, binding }
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const dragEndedAt = useRef(0)
  const transformRef = useRef(null)
  const [draw, setDraw] = useState(null) // { clicks, hover } while drawing a belt
  const pressRef = useRef(null)
  const {
    scene, saving, dirty, preview, beginGesture, endGesture, abortGesture,
  } = doc
  const selected = scene.objects.find((o) => o.id === selectedId) ?? null
  const [catalog, setCatalog] = useState(null)
  const [panel, setPanel] = useState({})
  const modelKey = JSON.stringify([selectedId, selected?.options?.variant])
  useEffect(() => { setPanel({}) }, [modelKey])
  const current = panel.key === modelKey && chrome.inspectorOpen ? panel : {}
  const inspection = {
    ...current, modelKey, setCatalog, readings,
    catalog: catalog?.modelKey === modelKey ? catalog : null,
    update: (patch) => setPanel(prev => ({ ...(prev.key === modelKey ? prev : {}), key: modelKey, ...patch })),
  }
  const busy = saving || !!binding

  // The click that ends a drag can land beside the object once it snaps; it must not deselect it.
  const select = useCallback((id) => {
    if (id === null && Date.now() - dragEndedAt.current < 150) return
    onSelect(id)
    if (id) chrome.revealInspector()
  }, [onSelect, chrome])

  const edit = useCallback((fn) => doc.commit((s) => fn(s)), [doc])

  const duplicate = () => {
    const next = duplicateObject(scene, selectedId)
    if (next === scene) return
    edit(() => next)
    select(next.objects.at(-1).id)
  }

  const addAt = useCallback((type, point) => {
    const [x, z] = snapPoint(point)
    const obj = newObject(type, [x, z], scene, models)
    setDraw(null)
    edit((s) => addObject(s, obj))
    onSelect(obj.id)
    chrome.revealInspector()
  }, [scene, edit, onSelect, chrome, models])

  const drawing = !!draw
  const startDraw = () => { onSelect(null); setResizing(false); setDraw((d) => (d ? null : { clicks: [], hover: null })) }
  const floorClick = (e) => {
    const at = probeRef.current?.(e.clientX, e.clientY)
    return at ? snapDrawPoint(scene, at) : null
  }
  const finishDraw = useCallback(() => {
    if (!draw) return
    const belt = drawnBelt(scene, draw.clicks)
    if (!belt) return
    edit((s) => addObject(s, belt))
    setDraw(null)
    onSelect(belt.id)
    chrome.revealInspector()
  }, [draw, scene, edit, onSelect, chrome])

  useEffect(() => {
    if (!drawing) return undefined
    const onKey = (e) => {
      const el = e.target
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))) return
      if (e.key === 'Escape') setDraw(null)
      // A focused button answers Enter itself.
      else if (e.key === 'Enter' && el?.tagName !== 'BUTTON') finishDraw()
      else if (e.key === 'Backspace') setDraw((d) => d && { ...d, clicks: d.clicks.slice(0, -1) })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawing, finishDraw])

  const centre = () => {
    const r = stageRef.current?.querySelector('canvas')?.getBoundingClientRect()
    return r ? probeRef.current?.(r.left + r.width / 2, r.top + r.height / 2) : null
  }

  const finishTransform = useCallback((abort) => {
    if (abort) {
      abortGesture()
      // Clear the handle's pointer capture and its in-progress axis calculation.
      setGizmoVersion(v => v + 1)
    } else {
      const t = transformRef.current
      if (t) preview((s) => settleBelt(t.before, s, t.id))
      endGesture()
    }
    setTransforming(false)
    dragEndedAt.current = Date.now()
  }, [abortGesture, endGesture, preview])

  useEffect(() => {
    if (!transforming) return
    const cancel = () => finishTransform(true)
    const key = e => { if (e.key === 'Escape') cancel() }
    window.addEventListener('keydown', key)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [transforming, finishTransform])

  // Esc leaves model transformation; during a pull the listener above takes it instead.
  useEffect(() => {
    if (!resizing || transforming) return undefined
    const key = (e) => {
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [role="dialog"], [role="listbox"]')) return
      setResizing(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [resizing, transforming])

  // --- dragging an object on the floor ---------------------------------------
  const onObjectDown = useCallback((obj, e) => {
    e.stopPropagation()
    if (busy) return
    const start = probeRef.current?.(e.nativeEvent.clientX, e.nativeEvent.clientY)
    if (!start) return
    select(obj.id)
    beginGesture()
    dragRef.current = { id: obj.id, dx: obj.position[0] - start[0], dz: obj.position[2] - start[1], before: scene }
    setDragging(true)
  }, [busy, beginGesture, select, scene])

  useEffect(() => {
    if (!dragging) return undefined
    const move = (e) => {
      const d = dragRef.current
      const p = probeRef.current?.(e.clientX, e.clientY)
      if (!d || !p) return
      preview((s) => moveObject(s, d.id, [p[0] + d.dx, p[1] + d.dz]))
    }
    const stop = (abort) => {
      const d = dragRef.current
      dragRef.current = null
      // Only once it is dropped does a belt take the width of the end it was put on.
      if (!abort && d) preview((s) => settleBelt(d.before, s, d.id))
      if (abort) abortGesture(); else endGesture()
      dragEndedAt.current = Date.now()
      setDragging(false)
    }
    const up = () => stop(false)
    const key = (e) => { if (e.key === 'Escape') stop(true) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', key)
    }
  }, [dragging, preview, endGesture, abortGesture])

  // --- keyboard ---------------------------------------------------------------
  useEffect(() => {
    const onKey = (e) => {
      const el = e.target
      if (busy || dragging || transforming || e.ctrlKey || e.metaKey || e.altKey) return
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))) return
      if (e.key.toLowerCase() === 't' && !e.repeat && !drawing) {
        e.preventDefault(); setResizing((on) => !on)
        return
      }
      if (!selected) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault(); edit((s) => removeObject(s, selected.id)); onSelect(null)
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault(); edit((s) => rotateObject(s, selected.id))
      } else if (ARROWS[e.key]) {
        e.preventDefault()
        const [dx, dz] = ARROWS[e.key]
        edit((s) => nudgeObject(s, selected.id, dx, dz))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, dragging, transforming, drawing, selected, edit, onSelect])

  // --- leaving and saving -----------------------------------------------------
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const requestCancel = () => (dirty ? setLeaveOpen(true) : onExit())
  const discard = () => { setLeaveOpen(false); doc.cancel(); onExit(); doc.reload() }

  const patch = (p) => selected && edit((s) => patchObject(s, selected.id, p))
  const saveBinding = (b) => {
    const obj = scene.objects.find((o) => o.id === binding.id)
    if (obj) edit((s) => patchObject(s, obj.id, withBinding(obj, binding.field, b)))
    setBinding(null)
  }
  const bindingObj = binding && scene.objects.find((o) => o.id === binding.id)
  const motionRule = typeof binding?.field === 'number' && bindingObj?.options.animations?.[binding.field]
  const bindingName = motionRule ? motionRule.target.split(':').slice(1).join(':') : bindingObj?.label

  // Hidden in the same cases as the gizmo it stands in for.
  const showResize = resizing && !!selected && !busy && !inspection.mode && (!hand || transforming)

  return (
    <>
      <EditorShell
        stageRef={stageRef}
        saving={saving}
        chrome={chrome}
        paletteTitle={t('Symbols')}
        inspectorTitle={t('Inspector')}
        head={head}
        palette={(
          <TwinPalette
            disabled={busy}
            drawing={drawing}
            onDraw={startDraw}
            onAddAtCentre={(type) => addAt(type, centre() ?? [0, 0])}
          />
        )}
        canvas={(
          <div className={styles.canvasColumn}>
            <div
              className={`${styles.editCanvas} ${dropActive ? styles.dropActive : ''} ${drawing ? styles.drawing : ''}`}
              onPointerDown={(e) => { pressRef.current = { x: e.clientX, y: e.clientY } }}
              onPointerMove={(e) => {
                if (!drawing || e.target.tagName !== 'CANVAS') return
                const hover = floorClick(e)
                setDraw((d) => d && { ...d, hover })
              }}
              onPointerUp={(e) => {
                const press = pressRef.current
                pressRef.current = null
                // A press that travelled was moving the view, not placing a corner.
                if (!drawing || e.button !== 0 || e.target.tagName !== 'CANVAS') return
                if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) return
                const click = floorClick(e)
                if (click) setDraw((d) => d && { hover: click, clicks: [...d.clicks, click] })
              }}
              onDoubleClick={(e) => { if (drawing && e.target.tagName === 'CANVAS') finishDraw() }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
                e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropActive(true)
              }}
              onDragLeave={() => setDropActive(false)}
              onDrop={(e) => {
                setDropActive(false)
                const type = e.dataTransfer.getData(DRAG_TYPE)
                if (busy || !(models.has(type) || TYPES.includes(type) || VARIANTS.some((v) => v.key === type))) return
                e.preventDefault()
                addAt(type, probeRef.current?.(e.clientX, e.clientY) ?? [0, 0])
              }}
            >
              <TwinScene
                scene={scene}
                speeds={speeds}
                tones={tones}
                signals={signals}
                readings={readings}
                inspection={inspection}
                selectedId={selectedId}
                onSelect={drawing ? undefined : select}
                onObjectDown={drawing || resizing ? undefined : onObjectDown}
                outline={!showResize}
                animate={false}
                controlsEnabled={!dragging && !transforming}
                planLocked={drawing}
                fullscreen={fullscreen}
                hand={hand}
                onHand={setHand}
                probeRef={probeRef}
              >
                {draw && <DrawBeltLayer scene={scene} clicks={draw.clicks} hover={draw.hover} />}
                {/* The hand only moves the view, so nothing is offered to grab; a move under way finishes first. */}
                {selected && !busy && !dragging && !inspection.mode && (!hand || transforming) && !resizing && (
                  <SceneGizmo key={`${selected.id}-${gizmoVersion}`} scene={scene} obj={selected}
                    preview={preview} onStart={() => {
                      transformRef.current = { id: selected.id, before: scene }
                      beginGesture(); setTransforming(true)
                    }}
                    onFinish={finishTransform} />
                )}
                {showResize && (
                  <SceneResize key={selected.id} scene={scene} obj={selected} active={transforming}
                    preview={preview} onDim={setPulledDim} onFinish={finishTransform}
                    onStart={() => {
                      // A resized belt keeps the width it was given, so it is not settled afterwards.
                      transformRef.current = null
                      beginGesture(); setTransforming(true)
                    }} />
                )}
              </TwinScene>
              {draw && (
                <div className={styles.drawBar} role="status">
                  <span>
                    {draw.clicks.length === 0 ? t('Click the floor where the belt starts.')
                      : t('Click each corner. Enter or double-click finishes, Backspace removes one.')}
                  </span>
                  <button type="button" className={styles.smallButton} disabled={draw.clicks.length < 2} onClick={finishDraw}>
                    {t('Finish belt')}
                  </button>
                  <button type="button" className={styles.smallButton} onClick={() => setDraw(null)}>{t('Cancel')}</button>
                </div>
              )}
              {resizing && !drawing && !inspection.mode && (!hand || transforming) && (
                <div className={styles.gizmoHint}>
                  {selected && SIZE_NAMES.map((name, i) => (i === 0 && selected.type === 'conveyor' && shapeOf(selected) === 'path' ? null : (
                    <span key={name} className={styles.sizeReadout} data-on={pulledDim === i}>
                      {t(name)} <b>{selected.size[i].toFixed(2)}</b> m
                    </span>
                  )))}
                  {transforming ? t('Esc to cancel') : selected ? t('Hold an edge and pull to resize') : t('Select a model to resize it')}
                </div>
              )}
              {selected && !resizing && !inspection.mode && (!hand || transforming) && (
                <div className={styles.gizmoHint}>
                  <strong>X</strong> <strong>Y</strong> <strong>Z</strong>
                  {transforming ? t('Esc to cancel') : t('Drag arrows to move · arcs to rotate')}
                </div>
              )}
            </div>
            <TwinBlocks list={scene.kpis} editing commit={doc.commit} notify={notify} />
          </div>
        )}
        commandBar={(
          <MimicCommandBar
            canUndo={doc.session.past.length > 0}
            canRedo={doc.session.future.length > 0}
            hasSelection={!!selected}
            canRotate={!!selected}
            canDuplicate={!!selected && !busy && !dragging && !transforming && scene.objects.length < MAX_OBJECTS}
            onDuplicate={duplicate}
            transformOn={resizing}
            canTransform={!drawing && !transforming}
            onTransform={() => setResizing((on) => !on)}
            dirty={dirty}
            saving={saving}
            onUndo={doc.undo}
            onRedo={doc.redo}
            onRotate={() => selected && edit((s) => rotateObject(s, selected.id))}
            onDelete={() => { if (selected) { edit((s) => removeObject(s, selected.id)); onSelect(null) } }}
            onReset={() => (dirty ? setResetOpen(true) : null)}
            onCancel={requestCancel}
            onSave={doc.save}
          />
        )}
        inspector={(
          <TwinInspector
            inspection={inspection}
            obj={selected}
            scene={scene}
            devices={devices}
            readings={readings}
            onPatch={patch}
            imageFolders={imageFolders}
            imageFoldersStatus={imageFoldersStatus}
            onConnect={(field, current) => selected && setBinding({ id: selected.id, field, binding: current ?? null })}
          />
        )}
      />

      <TwinBindingDialog
        open={!!binding && !!bindingObj}
        binding={binding?.binding ?? null}
        title={binding?.field === 'speed' ? t('Speed of {name}', { name: bindingObj?.label ?? '' }) : t('Data column for {name}', { name: bindingName ?? '' })}
        allowText={binding?.field === 'split' || (binding?.field === 'liveBinding' && bindingObj?.options.variant === 'message')}
        requireTs={motionRule?.timeout > 0 || binding?.field === 'speed' || binding?.field === 'split' || (binding?.field === 'liveBinding' && bindingObj?.options.timeoutSeconds > 0)}
        onClose={() => setBinding(null)}
        onSave={saveBinding}
      />

      <UnsavedChangesDialog
        open={resetOpen}
        onStay={() => setResetOpen(false)}
        onDiscard={() => { setResetOpen(false); doc.cancel(); onSelect(null) }}
      />
      <UnsavedChangesDialog open={leaveOpen} onStay={() => setLeaveOpen(false)} onDiscard={discard} />

      <Dialog open={conflictOpen} onClose={onConflictClose}>
        <DialogTitle>{t('Scene changed on the server')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('Another administrator saved a newer version of this scene. Your draft is intact and has not been overwritten.')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={onConflictClose}>{t('Keep editing')}</Button>
          <Button variant="contained" onClick={() => { onConflictClose(); doc.reload() }}>{t('Reload server version')}</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
