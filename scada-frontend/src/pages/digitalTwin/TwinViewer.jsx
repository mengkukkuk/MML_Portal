import { signalFor } from './signals'
import StationPanel from './StationPanel'
import TwinScene from './TwinScene'
import styles from './DigitalTwin.module.css'

const STATE_TEXT = { nodata: 'No data', stopped: 'Stopped', live: 'Live', retained: 'Last known', fixed: 'Fixed' }

/** The selected object's live facts, floated over the scene. */
function ObjectPanel({ obj, device, speed, signal, onClose }) {
  return (
    <aside className={styles.panel} aria-label="Selected object">
      <h3>{obj.label} <button type="button" className={styles.button} onClick={onClose} style={{ float: 'right', padding: '0 8px' }}>×</button></h3>
      <dl>
        <dt>Type</dt><dd>{signalFor(obj)?.label ?? obj.type}</dd>
        {signal && <>
          <dt>Reading</dt><dd>{signal.unavailable ? 'NO DATA' : signal.value ?? signal.text}</dd>
          {signal.state && <><dt>State</dt><dd>{signal.state}{signal.unmapped ? ' (default)' : ''}</dd></>}
        </>}
        {obj.device_code && (
          <>
            <dt>Device</dt><dd>{obj.device_code}{device ? (device.online ? ' · online' : ' · offline') : ' · not found'}</dd>
          </>
        )}
        {device?.last_ok != null && <><dt>Last result</dt><dd>{device.last_ok ? 'OK' : 'NG'}</dd></>}
        {device?.yield_pct != null && <><dt>Yield</dt><dd>{device.yield_pct}%</dd></>}
        {speed && (
          <>
            <dt>Speed</dt>
            <dd className={speed.state === 'nodata' ? styles.warn : undefined}>
              {speed.state === 'nodata' ? 'No data' : `${speed.mps.toFixed(2)} m/s`} · {STATE_TEXT[speed.state]}
            </dd>
          </>
        )}
      </dl>
    </aside>
  )
}

/** Read-only live view of a scene. */
export default function TwinViewer({ scene, live, selectedId, onSelect, canEdit = false }) {
  const selected = scene.objects.find((o) => o.id === selectedId) ?? null
  return (
    <div className={styles.stage}>
      <TwinScene
        scene={scene}
        speeds={live.speeds}
        tones={live.tones}
        signals={live.signals}
        selectedId={selectedId}
        onSelect={onSelect}
        animate
      />
      {selected?.type === 'camera' && (
        <StationPanel
          key={selected.id}
          obj={selected}
          device={live.byCode.get(selected.device_code)}
          live={live}
          canEdit={canEdit}
          onClose={() => onSelect(null)}
        />
      )}
      {selected && selected.type !== 'camera' && (
        <ObjectPanel
          obj={selected}
          device={live.byCode.get(selected.device_code)}
          speed={live.speeds.get(selected.id)}
          signal={live.signals.get(selected.id)}
          onClose={() => onSelect(null)}
        />
      )}
    </div>
  )
}
