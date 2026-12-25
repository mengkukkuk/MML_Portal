import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import StationHistory from './StationHistory'
import StationSetup from './StationSetup'
import { ageLabel, panelEmptyText, stationFigures } from './stationFigures'
import { count, ms, percent } from './stationFormat'
import useBlobUrl from './useBlobUrl'
import useStationImage from './useStationImage'
import styles from './StationPanel.module.css'

/**
 * What a camera sees: its newest picture, the verdict, the counts, and earlier pictures.
 * The picture always comes from the camera's image folder; the numbers from the data
 * columns bound in the editor (or the linked device's own counters).
 */
export default function StationPanel({ obj, device, live, canEdit, layoutId, onClose }) {
  const t = useTranslation()
  const folder = obj.options?.imageFolder ?? ''
  const { frame, src, status, folderMissing } = useStationImage({ folder })
  const figures = stationFigures(obj, {
    device, readings: live.readings, now: live.now, staleMs: live.staleMs,
  })
  const [tab, setTab] = useState('live')
  const [showHistory, setShowHistory] = useState(false)
  const [picked, setPicked] = useState(null)
  const [zoom, setZoom] = useState(false)
  const pickedSrc = useBlobUrl(picked?.url)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (zoom) setZoom(false)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom, onClose])

  const shown = picked ?? frame
  const shownSrc = picked ? pickedSrc : src
  const taken = shown ? Date.parse(shown.taken_at) : NaN
  const caption = shown && Number.isFinite(taken)
    ? [shown.name, picked ? new Date(taken).toLocaleString() : new Date(taken).toLocaleTimeString(),
      picked ? null : ageLabel(taken, live.now, t)].filter(Boolean).join(' · ')
    : ''

  return (
    <aside className={`${styles.panel} ${tab === 'setup' ? styles.wide : ''}`} role="region" aria-label={t('Station {name}', { name: obj.label })}>
      <header className={styles.head}>
        <div>
          <h3>{obj.label}</h3>
          {obj.device_code && <span className={styles.code}>{obj.device_code}</span>}
        </div>
        {device && (
          <span className={`${styles.chip} ${device.online ? styles.chipOk : styles.chipOff}`}>
            {device.online ? t('Running') : t('Offline')}
          </span>
        )}
        <button type="button" className={styles.close} onClick={onClose} aria-label={t('Close station panel')}>×</button>
      </header>

      <div className={styles.tabs} role="tablist" aria-label={t('Station views')}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') setTab((t) => (t === 'live' ? 'setup' : 'live'))
        }}>
        {[['live', t('Live inspection')], ['setup', t('Engineering setup')]].map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`station-tab-${id}`} aria-selected={tab === id}
            aria-controls="station-tabpanel" tabIndex={tab === id ? 0 : -1}
            className={`${styles.tab} ${tab === id ? styles.tabOn : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      <div id="station-tabpanel" role="tabpanel" aria-labelledby={`station-tab-${tab}`} className={styles.tabBody}>
      {tab === 'setup' ? (
        <StationSetup obj={obj} device={device} canEdit={canEdit} now={live.now} layoutId={layoutId} />
      ) : (
      <>
      <div className={styles.frame}>
        {shownSrc ? (
          <button type="button" className={styles.imageButton} onClick={() => setZoom(true)} aria-label={t('Enlarge picture')}>
            <img src={shownSrc} alt={t('Latest picture from {name}', { name: obj.label })} />
          </button>
        ) : (
          <p className={styles.empty}>
            {status === 'loading' ? t('Loading picture…') : status === 'error'
              ? t('The picture could not be loaded.')
              : panelEmptyText({ folder, canEdit, folderMissing }, t)}
          </p>
        )}
        {shownSrc && !picked && figures.verdict && (
          <span className={`${styles.badge} ${figures.verdict === 'pass' ? styles.pass : styles.fail}`}>
            {figures.verdict === 'pass' ? t('PASS') : t('FAIL')}
          </span>
        )}
        {picked && <span className={`${styles.badge} ${styles.past}`}>{t('EARLIER')}</span>}
      </div>
      {caption && <p className={styles.caption}>{caption}</p>}
      {picked && (
        <button type="button" className={styles.link} onClick={() => setPicked(null)}>{t('Back to live')}</button>
      )}

      <dl className={styles.tiles}>
        <div><dt>{t('Pass')}</dt><dd>{count(figures.pass)}</dd></div>
        <div><dt>{t('Fail')}</dt><dd className={figures.fail ? styles.failText : undefined}>{count(figures.fail)}</dd></div>
        <div><dt>{t('Yield')}</dt><dd>{percent(figures.yieldPct)}</dd></div>
        <div><dt>{t('Cycle')}</dt><dd>{ms(figures.cycleMs)}</dd></div>
      </dl>

      {folder && (
        <section>
          <button
            type="button"
            className={styles.link}
            aria-expanded={showHistory}
            onClick={() => setShowHistory((v) => !v)}
          >
            {showHistory ? t('Hide earlier images') : t('Earlier images')}
          </button>
          {showHistory && (
            <StationHistory
              folder={folder}
              pickedKey={picked ? `${picked.day}/${picked.name}` : null}
              onPick={setPicked}
            />
          )}
        </section>
      )}

      </>
      )}
      </div>

      {zoom && shownSrc && (
        <div className={styles.zoom} onClick={() => setZoom(false)} role="dialog" aria-label={t('Picture, enlarged')}>
          <img src={shownSrc} alt={t('Picture from {name}, enlarged', { name: obj.label })} />
        </div>
      )}
    </aside>
  )
}
