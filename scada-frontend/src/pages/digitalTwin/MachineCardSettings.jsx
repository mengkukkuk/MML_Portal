import { useTranslation } from '@/i18n'
import { useState } from 'react'
import MachineCardDialog from './MachineCardDialog'
import { historySetup, setupProblem } from './machineCard'
import styles from './TwinEditor.module.css'

/** Whether a machine has a live card, and what fills it. */
export default function MachineCardSettings({ obj, imageFolders, imageFoldersStatus, onPatch }) {
  const t = useTranslation()
  const [dialog, setDialog] = useState(false)
  const card = obj.options?.machineCard ?? {}
  const set = (change) => onPatch({ options: { machineCard: { ...card, ...change } } })
  const chosen = card.imageFolder ?? ''
  const problem = setupProblem(card)
  const past = historySetup(card)
  return (
    <section className={styles.group} aria-label={t('Machine card')}>
      <h4>{t('Machine card')}</h4>
      <div className={styles.radios}>
        <label>
          <input type="checkbox" checked={card.enabled === true} onChange={(e) => set({ enabled: e.target.checked })} />
          {t('Show a machine card')}
        </label>
      </div>
      {card.enabled && (
        <>
          <label className={styles.field}>
            <span>{t('Image folder')}</span>
            <select value={chosen} onChange={(e) => set({ imageFolder: e.target.value || undefined })}>
              <option value="">{t('None')}</option>
              {chosen && !imageFolders.includes(chosen) && <option value={chosen}>{chosen} {t('(not found)')}</option>}
              {imageFolders.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          {imageFoldersStatus === 'error' && <p className={styles.note}>{t('The image folders could not be listed.')}</p>}
          <p className={styles.note}>{t('The card shows the newest picture in this folder.')}</p>
          {card.source && (
            <div className={styles.bound}>
              {[card.source.table, card.source.filter_val].filter(Boolean).join(' · ')}
            </div>
          )}
          {card.counter && (
            <div className={styles.bound}>
              {t('Counter')}: {[card.counter.source.table, card.counter.source.filter_val].filter(Boolean).join(' · ')}
            </div>
          )}
          {past && (
            <div className={styles.bound}>
              {t('Batch history')}: {[past.source.table, past.source.filter_val].filter(Boolean).join(' · ')}
            </div>
          )}
          <button type="button" className={styles.smallButton} onClick={() => setDialog(true)}>
            {card.source || card.counter || card.history ? t('Change table and columns') : t('Choose table and columns')}
          </button>
          {problem && <p className={styles.problem}>{t(problem)}</p>}
          <MachineCardDialog open={dialog} value={card} onClose={() => setDialog(false)}
            onSave={(settings) => { set(settings); setDialog(false) }} />
        </>
      )}
    </section>
  )
}
