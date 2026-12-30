import { useTranslation } from '@/i18n'
import { useRef } from 'react'
import { fetchSharedFrame } from '@/api/digitalTwin'
import { STATE_TEXT } from './StationCard'
import { liveFigures, offlineText, verdictFor, withDevice } from './stationBoard'
import { ageLabel, panelEmptyText } from './stationFigures'
import { count, ms, percent } from './stationFormat'
import useOnScreen from './useOnScreen'
import useStationImage from './useStationImage'
import useStationLive, { onTick } from './useStationLive'
import styles from './StationWall.module.css'

/** One camera on the Live stations page: newest picture, verdict and counts. A click opens it in full. */
export default function CameraTile({ camera, byCode, canEdit, onOpen }) {
  const t = useTranslation()
  const ref = useRef(null)
  const onScreen = useOnScreen(ref)
  const { folder, label } = camera
  const { frame, src, status, folderMissing } = useStationImage({
    folder, enabled: onScreen, intervalMs: onTick, read: fetchSharedFrame, thumbWidth: 512,
  })
  const live = useStationLive(camera.obj, onScreen)
  const card = withDevice(camera, byCode)
  const figures = liveFigures(card, live)
  const verdict = verdictFor(card, figures)
  const word = { pass: 'PASS', fail: 'FAIL', none: card.state === 'live' ? 'No result yet' : STATE_TEXT[card.state] }[verdict.kind]
  const about = [
    camera.scene,
    card.state === 'offline' ? offlineText(card, live.now, t) : null,
    frame ? t('Picture {age}', { age: ageLabel(Date.parse(frame.taken_at), live.now, t) }) : null,
  ].filter(Boolean).join(' · ')

  return (
    <article ref={ref} className={styles.tile}>
      <div className={styles.photo}>
        {src ? <img src={src} alt={t('Latest picture from {name}', { name: label })} /> : (
          <p>{status === 'loading' ? t('Loading picture…') : status === 'error' ? t('The picture could not be loaded.')
            : panelEmptyText({ folder, canEdit, folderMissing }, t)}</p>
        )}
      </div>
      <p className={`${styles.verdict} ${styles[verdict.kind]}`}>
        <strong>{t(word)}</strong>
        {verdict.defect && <span className={styles.defect}>{verdict.defect}</span>}
        <span className={styles.yield} title={t('Yield')} aria-label={`${t('Yield')} ${percent(figures.yieldPct)}`}>{percent(figures.yieldPct)}</span>
      </p>
      <div className={styles.text}>
        <h4><button type="button" onClick={() => onOpen(camera.key)}>{label}</button></h4>
        <p className={styles.about}>{camera.code && <span className={styles.code}>{camera.code}</span>}{about}</p>
        <dl className={styles.figures}>
          <div><dt>{t('Pass')}</dt><dd>{count(figures.pass)}</dd></div>
          <div><dt>{t('Fail')}</dt><dd className={figures.fail ? styles.bad : undefined}>{count(figures.fail)}</dd></div>
          <div><dt>{t('Cycle')}</dt><dd>{ms(figures.cycleMs)}</dd></div>
        </dl>
      </div>
    </article>
  )
}
