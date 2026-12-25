import { useTranslation } from '@/i18n'
import { useState } from 'react'
import { NumberField } from './fields'
import WorkflowSourceDialog from './WorkflowSourceDialog'
import ProductMapDialog from './ProductMapDialog'
import { useModelLibrary } from './ModelLibraryProvider'
import { longestProduct, productModels } from './productTypes'
import { cardNameSource, machineCard } from './machineCard'
import { lengthAlongBelt } from './twinDoc'
import { canWorkflow, isTemplate, machineWorkflow, nearBeltEnd, workflowProblem } from './workflow'
import styles from './TwinEditor.module.css'

const RULE_SUMMARY = { count: 'count goes up', row: 'each new row', trigger: 'turns on' }

/** What a workflow machine releases, onto which belt, and from which table. */
function MachineSettings({ obj, scene, set }) {
  const t = useTranslation()
  const [dialog, setDialog] = useState(false)
  const [mapping, setMapping] = useState(false)
  const { categories } = useModelLibrary()
  const wf = machineWorkflow(obj)
  const templates = scene.objects.filter(isTemplate)
  const belts = scene.objects.filter((o) => o.type === 'conveyor')
  const chosen = templates.find((o) => o.id === wf.productId)
  const product = wf.multi ? longestProduct(wf, productModels(categories)) : chosen
  const problem = workflowProblem(wf, scene)
  const atEnd = product && nearBeltEnd(
    scene, wf.conveyorId, [obj.position[0], obj.position[2]], lengthAlongBelt(product), product.size[1],
  )
  return (
    <>
      <div className={styles.radios}>
        <label>
          <input type="checkbox" checked={wf.multi === true} onChange={(e) => set({ multi: e.target.checked })} />
          {t('> 1 product')}
        </label>
      </div>
      {wf.multi ? (
        <>
          <div className={styles.bound}>
            {wf.typeSource && wf.typeCol
              ? [`${wf.typeSource.table}.${wf.typeCol}`, wf.typeSource.filter_val].filter(Boolean).join(' · ')
              : t('No product name column')}
            {' · '}{t('Mapped')} {wf.types?.length ?? 0}
          </div>
          <button type="button" className={styles.smallButton} onClick={() => setMapping(true)}>
            {t('Map products')}
          </button>
        </>
      ) : (
        <>
          <label className={styles.field}>
            <span>{t('Product')}</span>
            <select value={chosen?.id ?? ''} onChange={(e) => set({ productId: e.target.value || undefined })}>
              <option value="">{t('Select…')}</option>
              {templates.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          {templates.length === 0 && <p className={styles.note}>{t('Switch Workflow on for a product first.')}</p>}
        </>
      )}
      <label className={styles.field}>
        <span>{t('Conveyor')}</span>
        <select value={belts.some((o) => o.id === wf.conveyorId) ? wf.conveyorId : ''}
          onChange={(e) => set({ conveyorId: e.target.value || undefined })}>
          <option value="">{t('Select…')}</option>
          {belts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      {wf.multi ? (
        wf.source && (
          <div className={styles.bound}>
            {t('Counts on the Machine card counter')}: {[wf.source.table, wf.source.filter_val, wf.valueCol].filter(Boolean).join(' · ')}
          </div>
        )
      ) : (
        <>
          {wf.source && <div className={styles.bound}>{wf.source.table} · {t(RULE_SUMMARY[wf.rule])}</div>}
          <button type="button" className={styles.smallButton} onClick={() => setDialog(true)}>
            {wf.source ? t('Change table and columns') : t('Choose table and columns')}
          </button>
        </>
      )}
      <NumberField label={t('Show STALE after (seconds)')} value={wf.staleSeconds} min={1} step={1}
        onCommit={(staleSeconds) => set({ staleSeconds })} />
      {problem && <p className={styles.problem}>{t(problem)}</p>}
      {atEnd && (
        <p className={styles.problem}>
          {t('This machine is at the end of the belt, so products leave at once. Move it toward the start, or rotate the belt 180°.')}
        </p>
      )}
      <WorkflowSourceDialog open={dialog} value={wf} onClose={() => setDialog(false)}
        onSave={(settings) => { set(settings); setDialog(false) }} />
      <ProductMapDialog open={mapping} value={wf} suggest={cardNameSource(machineCard(obj))} onClose={() => setMapping(false)}
        onSave={(settings) => { set(settings); setMapping(false) }} />
    </>
  )
}

export default function WorkflowSettings({ obj, scene, onPatch }) {
  const t = useTranslation()
  if (!canWorkflow(obj)) return null
  const current = obj.options?.workflow ?? {}
  const set = (change) => onPatch({ options: { workflow: { ...current, ...change } } })
  return (
    <section className={styles.group} aria-label={t('Workflow')}>
      <h4>{t('Workflow')}</h4>
      <div className={styles.radios}>
        <label>
          <input type="checkbox" checked={current.enabled === true} onChange={(e) => set({ enabled: e.target.checked })} />
          {t('Workflow')}
        </label>
      </div>
      {current.enabled && (obj.type === 'product'
        ? <p className={styles.note}>{t('Template: machines can release it. It is hidden in the live view.')}</p>
        : <MachineSettings obj={obj} scene={scene} set={set} />)}
    </section>
  )
}
