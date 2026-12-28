import { useTranslation } from '@/i18n'
import { useState } from 'react'
import MachinePanel from './MachinePanel'
import { machineCard } from './machineCard'
import { signalFor } from './signals'
import StationPanel from './StationPanel'
import TwinBlocks from './TwinBlocks'
import TwinScene from './TwinScene'
import useFullscreen from '../monitor/hooks/useFullscreen'
import useWorkflow from './useWorkflow'
import { resultStripe } from './workflow'
import styles from './DigitalTwin.module.css'

const STATE_TEXT = { nodata: 'No data', stopped: 'Stopped', live: 'Live', retained: 'Last known', fixed: 'Fixed' }

/** The selected object's live facts, floated over the scene. */
function ObjectPanel({ obj, device, speed, signal, onClose }) {
  const t = useTranslation()
  return (
    <aside className={styles.panel} aria-label={t('Selected object')}>
      <h3>{obj.label} <button type="button" className={styles.button} aria-label={t('Close')} onClick={onClose} style={{ float: 'right', padding: '0 8px' }}>×</button></h3>
      <dl>
        <dt>{t('Type')}</dt><dd>{t(signalFor(obj)?.label ?? obj.type)}</dd>
        {signal && <>
          <dt>{t('Reading')}</dt><dd>{signal.unavailable ? t('NO DATA') : signal.value ?? signal.text}</dd>
          {signal.state && <><dt>{t('State')}</dt><dd>{signal.state}{signal.unmapped ? t(' (default)') : ''}</dd></>}
        </>}
        {obj.device_code && (
          <>
            <dt>{t('Device')}</dt><dd>{obj.device_code}{device ? (device.online ? t(' · online') : t(' · offline')) : t(' · not found')}</dd>
          </>
        )}
        {device?.last_ok != null && <><dt>{t('Last result')}</dt><dd>{device.last_ok ? 'OK' : 'NG'}</dd></>}
        {device?.yield_pct != null && <><dt>{t('Yield')}</dt><dd>{device.yield_pct}%</dd></>}
        {speed && (
          <>
            <dt>{t('Speed')}</dt>
            <dd className={speed.state === 'nodata' ? styles.warn : undefined}>
              {speed.state === 'nodata' ? t('No data') : `${speed.mps.toFixed(2)} m/s`} · {t(STATE_TEXT[speed.state])}
            </dd>
          </>
        )}
      </dl>
    </aside>
  )
}

/** The values a released product carries, kept readable after it leaves the belt. */
function ReleasedPanel({ item, onClose }) {
  const t = useTranslation()
  const stripe = resultStripe(item.result, item.numberedResult)
  // A typed product is named by its type; one from a template by the template's own label.
  const title = item.productType === undefined
    ? item.template.label : `${item.productType || '–'} · ${t(item.template.label)}`
  return (
    <aside className={styles.panel} aria-label={t('Selected product')}>
      <h3>{title} <button type="button" className={styles.button} aria-label={t('Close')} onClick={onClose} style={{ float: 'right', padding: '0 8px' }}>×</button></h3>
      <dl>
        {item.mapped === false && <><dt>{t('Product name')}</dt><dd>{t('Not mapped')}</dd></>}
        {item.tags.map((t, i) => [
          <dt key={`l${i}`}>{t.label}</dt>,
          <dd key={`v${i}`}>{t.value == null || t.value === '' ? '–' : String(t.value)}</dd>,
        ])}
        {stripe && <><dt>{t('Result')}</dt><dd>{stripe.kind === 'other' ? String(item.result) : stripe.text}</dd></>}
        {!item.tags.length && !stripe && <><dt>{t('Tag')}</dt><dd>{t('No values set up')}</dd></>}
      </dl>
    </aside>
  )
}

/** Read-only live view of a scene. */
export default function TwinViewer({ scene, live, selectedId, onSelect, canEdit = false, layoutId }) {
  const selected = scene.objects.find((o) => o.id === selectedId) ?? null
  const card = machineCard(selected)
  const workflow = useWorkflow({ scene, now: live.now, diverts: live.diverts })
  const [released, setReleased] = useState(null)
  const fullscreen = useFullscreen()
  const [hand, setHand] = useState(false)
  const select = (id) => {
    setReleased(workflow.run.items.find((item) => `run:${item.uid}` === id) ?? null)
    onSelect(id)
  }
  return (
    <div ref={fullscreen.stageRef} className={`${styles.stage} ${styles.stageDocked}`}>
      {/* The scene and its floating panels; the block strip sits below, not over them. */}
      <div className={styles.sceneArea}>
        <TwinScene
          scene={scene}
          speeds={live.speeds}
          diverts={live.diverts}
          tones={live.tones}
          signals={live.signals}
          readings={live.readings}
          selectedId={selectedId}
          onSelect={select}
          workflow={workflow}
          fullscreen={fullscreen}
          hand={hand}
          onHand={setHand}
          animate
        />
        {released && selectedId === `run:${released.uid}` && (
          <ReleasedPanel item={released} onClose={() => select(null)} />
        )}
        {selected?.type === 'camera' && (
          <StationPanel
            key={selected.id}
            obj={selected}
            device={live.byCode.get(selected.device_code)}
            live={live}
            canEdit={canEdit}
            layoutId={layoutId}
            onClose={() => onSelect(null)}
          />
        )}
        {card && <MachinePanel key={selected.id} obj={selected} card={card} onClose={() => onSelect(null)} />}
        {selected && !card && selected.type !== 'camera' && (
          <ObjectPanel
            obj={selected}
            device={live.byCode.get(selected.device_code)}
            speed={live.speeds.get(selected.id)}
            signal={live.signals.get(selected.id)}
            onClose={() => onSelect(null)}
          />
        )}
      </div>
      <TwinBlocks list={scene.kpis} />
    </div>
  )
}
