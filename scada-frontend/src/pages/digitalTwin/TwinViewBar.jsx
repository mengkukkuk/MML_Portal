import { useTranslation } from '@/i18n'
import { useEffect, useId, useState } from 'react'
import PanToolOutlined from '@mui/icons-material/PanToolOutlined'
import ZoomInOutlined from '@mui/icons-material/ZoomInOutlined'
import ZoomOutOutlined from '@mui/icons-material/ZoomOutOutlined'
import CenterFocusStrongOutlined from '@mui/icons-material/CenterFocusStrongOutlined'
import RestartAltOutlined from '@mui/icons-material/RestartAltOutlined'
import FullscreenOutlined from '@mui/icons-material/FullscreenOutlined'
import FullscreenExitOutlined from '@mui/icons-material/FullscreenExitOutlined'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined'
import KeyboardArrowUp from '@mui/icons-material/KeyboardArrowUp'
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown'
import RotateLeft from '@mui/icons-material/RotateLeft'
import RotateRight from '@mui/icons-material/RotateRight'
import monitor from '../monitor/MonitorPage.module.css'
import {
  HOME, MAX_DISTANCE, MIN_DISTANCE, PRESETS, TILT_STEP, TURN_STEP, ZOOM_STEP, fitPose, presetAt, readPose, tilted, turned,
  zoomPercent, zoomed,
} from './viewCamera'
import styles from './TwinViewBar.module.css'

const FACES = {
  top: 'M12 3 21 8 12 13 3 8Z',
  front: 'M3 8 12 13V22L3 17Z',
  side: 'M21 8 12 13V22L21 17Z',
}

/** A cube with the side being looked at filled in. */
function Cube({ face }) {
  return (
    <svg viewBox="0 0 24 25" width="30" height="30" aria-hidden="true">
      {Object.entries(FACES).map(([key, d]) => (
        <path key={key} d={d} fill="currentColor" fillOpacity={face === key ? 0.85 : face === 'iso' ? 0.3 : 0}
          stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      ))}
    </svg>
  )
}

/** What the camera is doing now, re-rendered only when a shown figure changes. */
function useReadout(controls) {
  const [readout, setReadout] = useState({ percent: 100, preset: 'iso', near: false, far: false })
  useEffect(() => {
    if (!controls) return undefined
    const sync = () => {
      const pose = readPose(controls)
      const next = {
        percent: zoomPercent(pose.distance), preset: presetAt(pose),
        near: pose.distance <= MIN_DISTANCE * 1.001, far: pose.distance >= MAX_DISTANCE * 0.999,
      }
      setReadout((old) => (Object.keys(next).every((k) => old[k] === next[k]) ? old : next))
    }
    sync()
    controls.addEventListener('change', sync)
    return () => controls.removeEventListener('change', sync)
  }, [controls])
  return readout
}

const typing = (el) => el instanceof Element && !!el.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')

/**
 * The view controls in the scene's top-right corner: the Monitor's hand, zoom, fit and full
 * screen, plus the turns only a 3D scene has. Every control is finger-sized on a touch screen.
 *
 * `planLocked` (a belt is being drawn, seen from above) leaves only what keeps that view.
 * `fullscreen` is useTwinFullscreen's result, or absent where full screen is not offered.
 */
export default function TwinViewBar({ controls, fly, scene, white, hand, onHand, planLocked, selectedId, fullscreen }) {
  const t = useTranslation()
  const [open, setOpen] = useState(false)
  const cardId = useId()
  const { percent, preset, near, far } = useReadout(controls)
  const toggleFullscreen = document.fullscreenEnabled ? fullscreen?.toggleFullscreen : null
  const isFull = !!fullscreen?.fullscreen

  // The selected object's panel opens where the card is.
  useEffect(() => { if (selectedId) setOpen(false) }, [selectedId])

  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'h' && !planLocked) onHand((on) => !on)
      else if (key === 'f' && toggleFullscreen) toggleFullscreen()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onHand, planLocked, toggleFullscreen])

  const frame = (direction) => fly((pose) => {
    const { fov, aspect } = controls.object
    return fitPose(scene, direction ?? pose, fov, aspect)
  })

  const tool = (label, icon, onClick, { on, text, className = '', ...rest } = {}) => (
    <button type="button" title={label} aria-label={label} onClick={onClick} disabled={!controls} aria-pressed={on}
      className={`${monitor.viewTool} ${on ? monitor.viewToolOn : ''} ${className}`} {...rest}>
      {icon}{text && <span>{text}</span>}
    </button>
  )
  const handTool = (className, text) => tool(
    t('Hand tool: drag with one finger or the mouse to move the view (H)'), <PanToolOutlined fontSize="small" />,
    () => onHand((on) => !on), { on: hand, className, text, disabled: !controls || planLocked, 'aria-keyshortcuts': 'h' },
  )
  const fitTool = (className, text) => tool(
    t('Fit the whole line'), <CenterFocusStrongOutlined fontSize="small" />, () => frame(), { className, text },
  )
  const current = PRESETS.find((p) => p.key === preset)

  return (
    <div className={styles.layer}>
    <div className={styles.corner} data-white={white}>
      <div className={`${monitor.viewTools} ${styles.bar}`} role="group" aria-label={t('View controls')}>
        {handTool(styles.wideOnly)}
        <span className={`${monitor.viewDivider} ${styles.wideOnly}`} />
        {tool(t('Zoom out'), <ZoomOutOutlined fontSize="small" />, () => fly((p) => zoomed(p, 1 / ZOOM_STEP)), { disabled: !controls || far })}
        <output className={`${monitor.viewZoom} ${styles.wideOnly}`} aria-label={t('Zoom')} aria-live="off">{percent}%</output>
        {tool(t('Zoom in'), <ZoomInOutlined fontSize="small" />, () => fly((p) => zoomed(p, ZOOM_STEP)), { disabled: !controls || near })}
        <span className={`${monitor.viewDivider} ${styles.wideOnly}`} />
        {fitTool(styles.wideOnly)}
        <button type="button" disabled={!controls} title={t('Viewing angle')} aria-expanded={open} aria-controls={cardId}
          className={`${monitor.viewTool} ${open ? monitor.viewToolOn : ''}`} onClick={() => setOpen((o) => !o)}>
          <ViewInArOutlined fontSize="small" />
          <span className={styles.wideOnly}>{current ? t(current.label) : t('View')}</span>
          <ExpandMoreOutlined fontSize="small" className={open ? styles.caretOpen : undefined} />
        </button>
        {toggleFullscreen && tool(
          isFull ? t('Leave full screen (F or Esc)') : t('Full screen (F)'),
          isFull ? <FullscreenExitOutlined fontSize="small" /> : <FullscreenOutlined fontSize="small" />,
          toggleFullscreen, { on: isFull, 'aria-keyshortcuts': 'f' },
        )}
      </div>

      <div id={cardId} className={styles.card} role="group" aria-label={t('Viewing angle')} hidden={!open}>
        <div className={styles.presets}>
          {PRESETS.map((p) => (
            <button key={p.key} type="button" disabled={!controls || planLocked} aria-pressed={preset === p.key}
              className={`${styles.preset} ${preset === p.key ? monitor.viewToolOn : ''}`} onClick={() => frame(p)}>
              <Cube face={p.key} />{t(p.label)}
            </button>
          ))}
        </div>
        <div className={styles.steps}>
          {tool(t('Rotate the scene counter-clockwise'), <RotateLeft />, () => fly((p) => turned(p, -TURN_STEP)), { disabled: !controls || planLocked })}
          {tool(t('Rotate the scene clockwise'), <RotateRight />, () => fly((p) => turned(p, TURN_STEP)), { disabled: !controls || planLocked })}
          {tool(t('Look from higher'), <KeyboardArrowUp />, () => fly((p) => tilted(p, -TILT_STEP)), { disabled: !controls || planLocked })}
          {tool(t('Look from lower'), <KeyboardArrowDown />, () => fly((p) => tilted(p, TILT_STEP)), { disabled: !controls || planLocked })}
        </div>
        <div className={styles.rest}>
          {handTool(styles.narrowOnly, t('Hand'))}
          {fitTool(styles.narrowOnly, t('Fit'))}
          {tool(t('Back to the opening view'), <RestartAltOutlined fontSize="small" />, () => fly(() => HOME),
            { text: t('Reset view'), disabled: !controls || planLocked })}
        </div>
      </div>
    </div>
    </div>
  )
}
