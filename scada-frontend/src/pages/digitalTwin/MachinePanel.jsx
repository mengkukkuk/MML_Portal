import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import { batchHistory, cardReadout, counterFeed, historyFeed, readNote } from './machineCard'
import { grouped, when } from './stationFormat'
import useMachineRows, { CARD_ROW_LIMIT } from './useMachineRows'
import useStationImage from './useStationImage'
import styles from './MachinePanel.module.css'

const MAIN = ['product', 'size', 'container']
const NO_FEED = {}

/** The newest picture of the machine; a click opens it over the whole window. */
function Picture({ obj, folder, zoom, onZoom }) {
  const t = useTranslation()
  const { src, status, folderMissing } = useStationImage({ folder })
  const waiting = !folder ? 'No image folder chosen.'
    : folderMissing ? 'The image folder was not found.'
      : status === 'error' ? 'The picture could not be loaded.'
        : status === 'loading' ? 'Loading picture…' : 'No picture in this folder yet.'
  return (
    <>
      <div className={styles.frame}>
        <div className={styles.picture}>
          {src ? (
            <button type="button" className={styles.enlarge} onClick={() => onZoom(true)} aria-label={t('Enlarge picture')}>
              <img src={src} alt={t('Photo of {name}', { name: obj.label })} />
            </button>
          ) : <p className={styles.wait}>{t(waiting)}</p>}
        </div>
      </div>
      {/* Outside the frame, whose cut corners would clip it. */}
      {zoom && src && (
        <div className={styles.zoom} onClick={() => onZoom(false)} role="dialog" aria-label={t('Picture, enlarged')}>
          <img src={src} alt={t('Picture from {name}, enlarged', { name: obj.label })} />
        </div>
      )}
    </>
  )
}

/**
 * The live card of one machine: what it is making now, and the batches before it.
 * Both come from the table set up for it in the editor. `embedded` puts it in the page's own
 * flow (a dialog with its own Close) instead of over the 3D stage.
 */
export default function MachinePanel({ obj, card, onClose, embedded = false }) {
  const t = useTranslation()
  const { rows, state } = useMachineRows(card)
  const [history, setHistory] = useState(false)
  const [zoom, setZoom] = useState(false)
  const feed = historyFeed(card)
  const past = useMachineRows(feed, { enabled: history })
  const own = counterFeed(card)
  const counted = useMachineRows(own ?? NO_FEED, { enabled: !!own })

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (zoom) setZoom(false)
      else if (history) setHistory(false)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom, history, onClose])

  const batches = history && past.state === 'ready' ? batchHistory(past.rows, feed) : []
  const { fields, updated, notes } = cardReadout(card, { rows, state }, counted)
  const pastNote = readNote(past)

  const line = ({ key, label, connected, value }) => (
    <div key={key}>
      <dt>{t(label)}</dt>
      <dd className={connected && value != null ? undefined : styles.absent}>
        {connected ? (key === 'counter' ? grouped(value) : value) ?? '–' : t('Not connected')}
      </dd>
    </div>
  )

  return (
    <aside className={embedded ? styles.embedded : styles.panel} role="region" aria-label={t('Machine card for {name}', { name: obj.label })}>
      <header className={styles.head}>
        <h3>{obj.label}</h3>
        {!embedded && <button type="button" className={styles.close} onClick={onClose} aria-label={t('Close')}>×</button>}
      </header>

      <div className={styles.body}>
        {history ? (
          <>
            {batches.length > 0 && (
              <ul className={styles.history} aria-label={t('Batch history')}>
                {batches.map((b) => (
                  <li key={b.key}>
                    <span className={styles.batch}>{t('Batch ID')} {b.batch ?? '–'}</span>
                    <span className={styles.count}>{grouped(b.counter) ?? '–'}</span>
                    <span className={styles.sub}>{feed.cols.product ? b.product ?? '–' : ''}</span>
                    <span className={styles.when}>{when(b.at) ?? '–'}</span>
                  </li>
                ))}
              </ul>
            )}
            {pastNote && <p className={styles.note}>{t(pastNote)}</p>}
            {past.rows.length >= CARD_ROW_LIMIT && (
              <p className={styles.note}>{t('From the newest {count} rows.', { count: CARD_ROW_LIMIT })}</p>
            )}
          </>
        ) : (
          <>
            <Picture obj={obj} folder={card.imageFolder ?? ''} zoom={zoom} onZoom={setZoom} />
            <div className={styles.details}>
              <dl className={styles.main}>
                {fields.filter((f) => MAIN.includes(f.key)).map(line)}
              </dl>
              <dl className={styles.more}>
                {fields.filter((f) => !MAIN.includes(f.key)).map(line)}
                <div className={styles.updated}>
                  <dt>{t('Last updated at')}</dt>
                  <dd>{when(updated) ?? '–'}</dd>
                </div>
              </dl>
            </div>
            {notes.map((n) => <p key={n} className={styles.note}>{t(n)}</p>)}
          </>
        )}
        <button type="button" className={styles.bevel} onClick={() => setHistory((v) => !v)}>
          {history ? t('Back to machine') : t('Batch history')}
        </button>
      </div>
    </aside>
  )
}
