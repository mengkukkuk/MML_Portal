import { useTranslation } from '@/i18n'
import { useRef } from 'react'
import { fetchSharedFrame } from '@/api/digitalTwin'
import { fetchSharedRows } from '@/api/schema'
import { cardReadout, counterFeed } from './machineCard'
import { grouped, when } from './stationFormat'
import useMachineRows from './useMachineRows'
import useOnScreen from './useOnScreen'
import useStationImage from './useStationImage'
import { onTick } from './useStationLive'
import styles from './StationWall.module.css'

const NO_FEED = {}

/** One machine card on the Live stations page: what the machine makes now. A click opens it with its history. */
export default function MachineTile({ machine, onOpen }) {
  const t = useTranslation()
  const ref = useRef(null)
  const onScreen = useOnScreen(ref)
  const { card, label } = machine
  const folder = card.imageFolder ?? ''
  const { src, status, folderMissing } = useStationImage({
    folder, enabled: onScreen, intervalMs: onTick, read: fetchSharedFrame, thumbWidth: 512,
  })
  const newest = { limit: 1, intervalMs: onTick, read: fetchSharedRows }
  const own = counterFeed(card)
  const product = useMachineRows(card, { ...newest, enabled: onScreen })
  const counted = useMachineRows(own ?? NO_FEED, { ...newest, enabled: onScreen && !!own })
  const { fields, updated, notes } = cardReadout(card, product, counted)
  const waiting = !folder ? 'No image folder chosen.'
    : folderMissing ? 'The image folder was not found.'
      : status === 'error' ? 'The picture could not be loaded.'
        : status === 'loading' ? 'Loading picture…' : 'No picture in this folder yet.'

  return (
    <article ref={ref} className={`${styles.tile} ${styles.machine}`}>
      <div className={styles.photo}>
        {src ? <img src={src} alt={t('Photo of {name}', { name: label })} /> : <p>{t(waiting)}</p>}
      </div>
      <div className={styles.text}>
        <h4><button type="button" onClick={() => onOpen(machine.key)}>{label}</button></h4>
        <p className={styles.about}>{[machine.scene, updated && t('Updated {time}', { time: when(updated) })].filter(Boolean).join(' · ')}</p>
        <dl className={styles.making}>
          {fields.map(({ key, label: name, connected, value }) => (
            <div key={key} className={styles[key]}>
              <dt>{t(name)}</dt>
              <dd className={connected && value != null ? undefined : styles.absent}>
                {connected ? (key === 'counter' ? grouped(value) : value) ?? '–' : t('Not connected')}
              </dd>
            </div>
          ))}
        </dl>
        {notes.map((n) => <p key={n} className={styles.about}>{t(n)}</p>)}
      </div>
    </article>
  )
}
