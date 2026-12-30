import { useTranslation } from '@/i18n'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchParameters, fetchRecipes } from '@/api/digitalTwin'
import CameraParamsPanel from './CameraParamsPanel'
import StationHistory from './StationHistory'
import { liveFigures, offlineText, verdictFor } from './stationBoard'
import { ageLabel, panelEmptyText } from './stationFigures'
import { count, ms, percent } from './stationFormat'
import useBlobUrl from './useBlobUrl'
import useStationImage from './useStationImage'
import styles from './StationBoard.module.css'

const VERDICT_TEXT = { pass: 'OK · PASS', fail: 'NG · REJECT' }
export const STATE_TEXT = { live: 'Running', offline: 'Offline', unlinked: 'Not linked', unknown: 'Status unknown' }

/** One camera in full: its newest picture, the verdict, the counts, its parameters and earlier pictures. */
export default function StationCard({ card, live, canEdit, layoutId }) {
  const t = useTranslation()
  const { obj, device, code, folder, state } = card
  const { frame, src, status, folderMissing } = useStationImage({ folder })
  const figures = liveFigures(card, live)
  const verdict = verdictFor(card, figures)
  const [showHistory, setShowHistory] = useState(false)
  const [picked, setPicked] = useState(null)
  const [zoom, setZoom] = useState(false)
  const pickedSrc = useBlobUrl(picked?.url)

  // Recipe line: the active SKU's recipe for this camera (cached; shared with the setup tab).
  const params = useQuery({ queryKey: ['twin-params', code], queryFn: () => fetchParameters(code), enabled: !!code, staleTime: 30_000 })
  const recipes = useQuery({ queryKey: ['twin-recipes', code], queryFn: () => fetchRecipes(code), enabled: !!code, staleTime: 30_000 })
  const sku = params.data?.sku ?? null
  const recipe = (recipes.data ?? []).find((r) => r.sku === sku)

  useEffect(() => {
    if (!zoom) return undefined
    // Caught before the dialog around the card sees it: Escape closes the picture, not both.
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setZoom(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [zoom])

  const shown = picked ?? frame
  const shownSrc = picked ? pickedSrc : src
  const taken = shown ? Date.parse(shown.taken_at) : NaN
  const caption = shown && Number.isFinite(taken)
    ? [shown.name, picked ? new Date(taken).toLocaleString() : new Date(taken).toLocaleTimeString(),
      picked ? null : ageLabel(taken, live.now, t)].filter(Boolean).join(' · ')
    : ''
  const address = device?.ip_address ? `${device.ip_address}${device.port ? `:${device.port}` : ''}` : null
  // A fresh bound result is live data even when there is no device behind the camera.
  const dimmed = state !== 'live' && verdict.kind === 'none'

  return (
    <article className={`${styles.card} ${dimmed ? styles.dimmed : ''}`} aria-label={t('Station {name}', { name: card.label })}>
      <header className={styles.head}>
        <span className={styles.code}>{code ?? '—'}</span>
        <h3>{card.label}</h3>
        {address && <span className={styles.addr}>{address}</span>}
        <span className={`${styles.state} ${state === 'live' ? styles.stateOk : ''}`}>
          {t(STATE_TEXT[state])}
        </span>
      </header>
      <p className={styles.line}>
        {state === 'live'
          ? [recipe ? `Recipe #${recipe.recipe_id}${recipe.recipe_label ? ` (${recipe.recipe_label})` : ''}` : (sku ? `SKU ${sku}` : null),
            device?.last_measured_at ? t('last result {age}', { age: ageLabel(Date.parse(device.last_measured_at), live.now, t) }) : null]
            .filter(Boolean).join(' · ') || '—'
          : offlineText(card, live.now, t)}
      </p>

      <div className={styles.body}>
        <div className={styles.frame}>
          {shownSrc ? (
            <button type="button" className={styles.imageButton} onClick={() => setZoom(true)} aria-label={t('Enlarge picture')}>
              <img src={shownSrc} alt={t('Latest picture from {name}', { name: card.label })} />
            </button>
          ) : (
            <p className={styles.empty}>
              {status === 'loading' ? t('Loading picture…') : status === 'error'
                ? t('The picture could not be loaded.')
                : panelEmptyText({ folder, canEdit, folderMissing }, t)}
            </p>
          )}
          {picked && <span className={`${styles.tag} ${styles.tagPast}`}>{t('EARLIER')}</span>}
        </div>

        <div className={styles.side}>
          {verdict.kind !== 'none' && !picked ? (
            <div className={`${styles.verdict} ${verdict.kind === 'pass' ? styles.verdictPass : styles.verdictFail}`}>
              <span className={styles.verdictLabel}>{t('Inspection verdict')}{verdict.serial ? ` · ${verdict.serial}` : ''}</span>
              <strong>{t(VERDICT_TEXT[verdict.kind])}</strong>
              {verdict.defect && <span className={styles.defect}>{t('Defect:')} {verdict.defect}</span>}
            </div>
          ) : (
            <div className={`${styles.verdict} ${styles.verdictNone}`}>
              <span className={styles.verdictLabel}>{t('Inspection verdict')}</span>
              <strong>{picked ? t('Earlier picture') : state === 'live' ? t('No result yet') : t('No live verdict')}</strong>
            </div>
          )}
          <dl className={styles.tiles}>
            <div><dt>{t('Pass count')}</dt><dd>{count(figures.pass)}</dd></div>
            <div><dt>{t('Fail count')}</dt><dd className={figures.fail ? styles.failText : undefined}>{count(figures.fail)}</dd></div>
            <div><dt>{t('First-pass yield')}</dt><dd>{percent(figures.yieldPct)}</dd></div>
            <div><dt>{t('Cycle time')}</dt><dd>{ms(figures.cycleMs)}</dd></div>
          </dl>
        </div>
      </div>
      {caption && <p className={styles.caption}>{caption}</p>}
      {picked && <button type="button" className={styles.link} onClick={() => setPicked(null)}>{t('Back to live')}</button>}

      {obj.options?.cameraParams && (
        <CameraParamsPanel key={`${layoutId}:${obj.id}`} layoutId={layoutId} obj={obj} canEdit={canEdit} />
      )}

      {folder && (
        <section>
          <button type="button" className={styles.link} aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? t('Hide earlier images') : t('Earlier images')}
          </button>
          {showHistory && (
            <StationHistory folder={folder} pickedKey={picked ? `${picked.day}/${picked.name}` : null} onPick={setPicked} />
          )}
        </section>
      )}

      {zoom && shownSrc && (
        <div className={styles.zoom} onClick={() => setZoom(false)} role="dialog" aria-label={t('Picture, enlarged')}>
          <img src={shownSrc} alt={t('Picture from {name}, enlarged', { name: card.label })} />
        </div>
      )}
    </article>
  )
}
