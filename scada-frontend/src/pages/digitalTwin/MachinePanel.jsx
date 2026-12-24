import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import { CARD_FIELDS, batchHistory, cardValue, counterFeed, historyFeed, latestRow, laterTime } from './machineCard'
import useMachineRows, { CARD_ROW_LIMIT } from './useMachineRows'
import useStationImage from './useStationImage'
import styles from './MachinePanel.module.css'

const MAIN = ['product', 'size', 'container']
const NO_FEED = {}
const COUNTER_NOTE = { error: 'The counter table could not be read.', empty: 'No counter rows yet.' }
const LABEL = Object.fromEntries(CARD_FIELDS.map(([key, label]) => [key, label]))
const DATA_NOTE = {
  unset: 'Choose a table and columns in Edit scene.',
  loading: 'Loading…',
  error: 'The table could not be read.',
  empty: 'No rows yet.',
}

/** A counter reads better grouped; anything else is shown as it is stored. */
const grouped = (text) => (/^-?\d+$/.test(text ?? '') ? Number(text).toLocaleString('en-US') : text)

function when(text) {
  if (!text) return null
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? text : at.toLocaleString()
}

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
 * Both come from the table set up for it in the editor.
 */
export default function MachinePanel({ obj, card, onClose }) {
  const t = useTranslation()
  const { rows, state } = useMachineRows(card)
  const [history, setHistory] = useState(false)
  const [zoom, setZoom] = useState(false)
  const feed = historyFeed(card)
  const past = useMachineRows(feed, { enabled: history })
  // The counter has its own table; only an older card still takes it from the product row.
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

  const row = state === 'ready' ? latestRow(rows, card) : null
  const batches = history && past.state === 'ready' ? batchHistory(past.rows, feed) : []
  const noteFor = (read) => DATA_NOTE[read.state === 'ready' && !read.rows.length ? 'empty' : read.state]
  const read = noteFor(history ? past : { rows, state })

  const countRow = !own ? row : counted.state === 'ready' ? latestRow(counted.rows, own) : null
  const countColumn = own ? own.cols.counter : card.cols.counter
  const updated = laterTime(cardValue(row, card.source?.ts_col), own ? cardValue(countRow, own.source?.ts_col) : null)
  // With its own counter on screen the product read is only part of the card: a
  // missing one is not a fault, and missing rows are named as the product's.
  let note = read
  if (!history && own && read === DATA_NOTE.unset) note = undefined
  if (!history && own && read === DATA_NOTE.empty) note = 'No product rows yet.'
  const countNote = own && COUNTER_NOTE[counted.state === 'ready' && !counted.rows.length ? 'empty' : counted.state]

  const line = (label, column, value) => (
    <div key={label}>
      <dt>{t(label)}</dt>
      <dd className={column && value != null ? undefined : styles.absent}>
        {column ? value ?? '–' : t('Not connected')}
      </dd>
    </div>
  )

  return (
    <aside className={styles.panel} role="region" aria-label={t('Machine card for {name}', { name: obj.label })}>
      <header className={styles.head}>
        <h3>{obj.label}</h3>
        <button type="button" className={styles.close} onClick={onClose} aria-label={t('Close')}>×</button>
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
            {note && <p className={styles.note}>{t(note)}</p>}
            {past.rows.length >= CARD_ROW_LIMIT && (
              <p className={styles.note}>{t('From the newest {count} rows.', { count: CARD_ROW_LIMIT })}</p>
            )}
          </>
        ) : (
          <>
            <Picture obj={obj} folder={card.imageFolder ?? ''} zoom={zoom} onZoom={setZoom} />
            <div className={styles.details}>
              <dl className={styles.main}>
                {MAIN.map((key) => line(LABEL[key], card.cols[key], cardValue(row, card.cols[key])))}
              </dl>
              <dl className={styles.more}>
                {line(LABEL.batch, card.cols.batch, cardValue(row, card.cols.batch))}
                {line(LABEL.counter, countColumn, grouped(cardValue(countRow, countColumn)))}
                <div className={styles.updated}>
                  <dt>{t('Last updated at')}</dt>
                  <dd>{when(updated) ?? '–'}</dd>
                </div>
              </dl>
            </div>
            {note && <p className={styles.note}>{t(note)}</p>}
            {countNote && <p className={styles.note}>{t(countNote)}</p>}
          </>
        )}
        <button type="button" className={styles.bevel} onClick={() => setHistory((v) => !v)}>
          {history ? t('Back to machine') : t('Batch history')}
        </button>
      </div>
    </aside>
  )
}
