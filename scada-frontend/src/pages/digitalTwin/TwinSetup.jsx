import { useTranslation } from '@/i18n'
import { useState } from 'react'
import { isLineCode, lineCodeFromName } from './lineCode'
import styles from './DigitalTwin.module.css'

/** A belt in perspective: the one drawing on an otherwise plain screen. */
function BeltMark() {
  return (
    <svg className={styles.setupMark} viewBox="0 0 120 64" aria-hidden="true">
      <path d="M8 44 L78 14 L112 28 L42 58 Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M8 44 L8 50 L42 64 L42 58 M42 64 L112 34 L112 28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      {[0.2, 0.4, 0.6, 0.8].map((t) => (
        <path
          key={t}
          d={`M${8 + 34 * t} ${44 + 14 * t} L${78 + 34 * t} ${14 + 14 * t}`}
          stroke="currentColor"
          strokeWidth="1"
          opacity="0.45"
        />
      ))}
      <rect x="46" y="22" width="12" height="8" rx="1.5" fill="var(--accent)" transform="skewY(-24) translate(0 22)" />
    </svg>
  )
}

function LineForm({ busy, error, onCreate }) {
  const t = useTranslation()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [codeTouched, setCodeTouched] = useState(false)
  const shownCode = codeTouched ? code : lineCodeFromName(name)
  const ready = name.trim() !== '' && isLineCode(shownCode)
  const submit = (e) => {
    e.preventDefault()
    if (ready && !busy) onCreate({ name: name.trim(), code: shownCode })
  }
  return (
    <form className={styles.setupForm} onSubmit={submit}>
      <label className={styles.setupField}>
        <span>{t('Line name')}</span>
        <input
          type="text"
          value={name}
          placeholder={t('Production Line A')}
          maxLength={128}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className={styles.setupField}>
        <span>{t('Code')}</span>
        <input
          type="text"
          value={shownCode}
          maxLength={64}
          aria-invalid={shownCode !== '' && !isLineCode(shownCode)}
          onChange={(e) => { setCodeTouched(true); setCode(e.target.value) }}
        />
        <small>{t('What devices and the API call this line. Letters, digits, - _ and . only.')}</small>
      </label>
      {error && <p className={styles.setupError} role="alert">{error}</p>}
      <button type="submit" className={styles.setupPrimary} disabled={!ready || busy}>
        {busy ? t('Creating…') : t('Create line')}
      </button>
    </form>
  )
}

/**
 * What the Digital Twin page shows before there is anything to draw: no production
 * line yet (`stage` "line") or a line with no 3D scene (`stage` "scene").
 *
 * An administrator is given the next step to take; everyone else is told what is
 * missing and who can fix it, so the page is never a dead end.
 */
export default function TwinSetup({
  stage, lineName, canEdit, busy, error, onCreateLine, onCreateScene,
}) {
  const t = useTranslation()
  let title
  let body
  if (stage === 'line') {
    title = canEdit ? t('Set up your production line') : t('No production line yet')
    body = canEdit
      ? t('The digital twin shows one production line in 3D, moving with the data your devices report. Name the line to begin.')
      : t('An administrator needs to create a production line before the 3D view has anything to show.')
  } else {
    title = canEdit ? t('Add a 3D scene to {lineName}', { lineName }) : t('This line has no 3D scene yet')
    body = canEdit
      ? t('Start from a sample line to see how belts, cameras and products follow data, or start empty and place your own.')
      : t('An administrator needs to create the 3D scene for this line.')
  }
  return (
    <section className={styles.setup} aria-labelledby="twin-setup-title">
      <BeltMark />
      <div className={styles.setupBody}>
        <h2 id="twin-setup-title">{title}</h2>
        <p>{body}</p>
        {canEdit && stage === 'line' && <LineForm busy={busy} error={error} onCreate={onCreateLine} />}
        {canEdit && stage === 'scene' && (
          <div className={styles.setupChoices}>
            <button type="button" className={styles.setupPrimary} disabled={busy} onClick={() => onCreateScene('sample')}>
              {t('Start with a sample line')}
            </button>
            <button type="button" className={styles.setupSecondary} disabled={busy} onClick={() => onCreateScene('empty')}>
              {t('Start empty')}
            </button>
            {error && <p className={styles.setupError} role="alert">{error}</p>}
          </div>
        )}
      </div>
    </section>
  )
}
