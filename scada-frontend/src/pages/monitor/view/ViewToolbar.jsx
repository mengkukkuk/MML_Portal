import { useState } from 'react'
import Popover from '@mui/material/Popover'
import PanToolOutlined from '@mui/icons-material/PanToolOutlined'
import ZoomInOutlined from '@mui/icons-material/ZoomInOutlined'
import ZoomOutOutlined from '@mui/icons-material/ZoomOutOutlined'
import CenterFocusStrongOutlined from '@mui/icons-material/CenterFocusStrongOutlined'
import RestartAltOutlined from '@mui/icons-material/RestartAltOutlined'
import FullscreenOutlined from '@mui/icons-material/FullscreenOutlined'
import FullscreenExitOutlined from '@mui/icons-material/FullscreenExitOutlined'
import BarChartOutlined from '@mui/icons-material/BarChartOutlined'
import TuneOutlined from '@mui/icons-material/TuneOutlined'
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined'
import CadenceControl from './CadenceControl'
import styles from '../MonitorPage.module.css'

/** Sub-second rates are the guarded ones; the chip flags them. */
const FAST_BELOW_MS = 1000

function rateLabel(ms) {
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${ms / 1000}s`
  return `${ms / 60_000}m`
}

/**
 * The view-mode control cluster.
 *
 * Rendered in one of two places, never over the sheet: in the overview bar when
 * windowed (`variant="menu"`), inside the banner when full screen
 * (`variant="banner"`). A floating cluster always covered some part of the
 * drawing, which is the one thing on this page nobody wants covered. One
 * component because two copies would be two sets of controls to keep in step,
 * and because only one may exist in the tree at a time: they carry
 * `aria-controls` and keyboard hints that must not be duplicated. The caller
 * decides where it goes.
 *
 * Windowed, the bar keeps what is reached for constantly — LOG and full screen —
 * and folds hand, zoom, fit, reset and the poll rate into one View popover whose
 * face reads out the two numbers that matter (zoom and rate). Full screen keeps
 * the inline row: a popover portals to <body>, which a fullscreened element
 * covers, and the banner has the room anyway.
 */
export default function ViewToolbar({
  variant = 'menu',
  fullscreen, onToggleFullscreen,
  productionLogOpen, onToggleLog,
  viewPan, onTogglePan,
  viewZoom, canvasRef,
  cadence,
}) {
  const [anchor, setAnchor] = useState(null)
  const banner = variant === 'banner'
  const menuOpen = Boolean(anchor)

  const logButton = (
    <button
      type="button"
      className={`${styles.viewTool} ${productionLogOpen ? styles.viewToolOn : ''}`}
      aria-expanded={productionLogOpen}
      aria-controls="mimic-production-log"
      title="Production log / บันทึกผลผลิต"
      onClick={onToggleLog}
    >
      <BarChartOutlined fontSize="small" />
      <span className={styles.viewLogLabel}>LOG</span>
    </button>
  )

  const fullscreenButton = (
    <button
      type="button"
      className={`${styles.viewTool} ${fullscreen ? styles.viewToolOn : ''}`}
      aria-pressed={fullscreen}
      aria-keyshortcuts="f"
      title={fullscreen ? 'Leave full screen (F or Esc)' : 'Show this mimic full screen (F)'}
      onClick={onToggleFullscreen}
    >
      {fullscreen ? <FullscreenExitOutlined fontSize="small" /> : <FullscreenOutlined fontSize="small" />}
      <kbd className={styles.viewKey}>F</kbd>
    </button>
  )

  const panButton = (
    <button
      type="button"
      className={`${styles.viewTool} ${viewPan ? styles.viewToolOn : ''}`}
      aria-pressed={viewPan}
      aria-keyshortcuts="h"
      title="Hand tool — drag to move the drawing inside the panel (H)"
      onClick={onTogglePan}
    >
      <PanToolOutlined fontSize="small" />
      {!banner && <span>Hand</span>}
      <kbd className={styles.viewKey}>H</kbd>
    </button>
  )

  const zoomControls = (
    <>
      <button
        type="button"
        className={styles.viewTool}
        title="Zoom out"
        aria-label="Zoom out"
        disabled={viewZoom <= 25}
        onClick={() => canvasRef.current?.zoomOut()}
      >
        <ZoomOutOutlined fontSize="small" />
      </button>
      <output className={styles.viewZoom} aria-label="Drawing zoom">{viewZoom}%</output>
      <button
        type="button"
        className={styles.viewTool}
        title="Zoom in"
        aria-label="Zoom in"
        disabled={viewZoom >= 400}
        onClick={() => canvasRef.current?.zoomIn()}
      >
        <ZoomInOutlined fontSize="small" />
      </button>
    </>
  )

  const frameControls = (
    <>
      <button
        type="button"
        className={styles.viewTool}
        title="Fit the drawn area to the panel"
        aria-label="Fit contents"
        onClick={() => canvasRef.current?.fitContents()}
      >
        <CenterFocusStrongOutlined fontSize="small" />
        {!banner && <span>Fit</span>}
      </button>
      <button
        type="button"
        className={styles.viewTool}
        title="Reset view"
        aria-label="Reset view"
        onClick={() => canvasRef.current?.resetView()}
      >
        <RestartAltOutlined fontSize="small" />
        {!banner && <span>Reset</span>}
      </button>
    </>
  )

  if (banner) {
    return (
      <div
        className={`${styles.viewTools} ${styles.viewToolsInBanner}`}
        role="group"
        aria-label="View controls"
      >
        {logButton}
        <span className={styles.viewDivider} />
        {panButton}
        <span className={styles.viewDivider} />
        {zoomControls}
        <span className={styles.viewDivider} />
        {frameControls}
        <span className={styles.viewDivider} />
        {fullscreenButton}
      </div>
    )
  }

  const fastRate = cadence && cadence.intervalMs < FAST_BELOW_MS
  const chipClass = [
    styles.viewChip,
    viewPan ? styles.viewChipPan : '',
    fastRate ? styles.viewChipFast : '',
    menuOpen ? styles.viewToolOn : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={styles.viewTools} role="group" aria-label="View controls">
      {logButton}
      {fullscreenButton}

      <button
        type="button"
        className={chipClass}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-controls="mimic-view-menu"
        title="View — hand, zoom, fit and poll rate"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <TuneOutlined fontSize="small" />
        <span className={styles.viewChipLabel}>View</span>
        <span className={styles.viewChipReadout}>
          {viewZoom}%{cadence ? ` · ${rateLabel(cadence.intervalMs)}` : ''}
        </span>
        <ExpandMoreOutlined fontSize="small" className={styles.viewChipCaret} />
      </button>

      <Popover
        open={menuOpen}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { id: 'mimic-view-menu', className: styles.viewPop, role: 'dialog', 'aria-label': 'View settings' } }}
      >
        <div className={styles.viewPopRow}>
          <span className={styles.viewPopLabel}>Tool</span>
          <div className={styles.viewPopCtl}>{panButton}</div>
        </div>
        <div className={styles.viewPopRow}>
          <span className={styles.viewPopLabel}>Zoom</span>
          <div className={styles.viewPopCtl}>{zoomControls}</div>
        </div>
        <div className={styles.viewPopRow}>
          <span className={styles.viewPopLabel}>Frame</span>
          <div className={styles.viewPopCtl}>{frameControls}</div>
        </div>
        {cadence && (
          <div className={styles.viewPopRow}>
            <span className={styles.viewPopLabel}>Poll</span>
            <div className={styles.viewPopCtl}><CadenceControl {...cadence} /></div>
          </div>
        )}
      </Popover>
    </div>
  )
}
