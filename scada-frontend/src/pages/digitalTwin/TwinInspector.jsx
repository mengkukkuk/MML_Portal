import SpeedSection from './SpeedSection'
import { BoundValue, NumberField, TextField } from './fields'
import styles from './TwinEditor.module.css'

const TYPE_TEXT = { conveyor: 'Conveyor', machine: 'Machine', camera: 'Camera', product: 'Product' }

/**
 * Settings of the selected object: name, device link, placement and size, colour, its
 * speed (belts and products) and the run / status data columns.
 */
export default function TwinInspector({ obj, devices, onPatch, onConnect }) {
  if (!obj) return <p className={styles.empty}>Select an object in the scene to edit it, or drag a symbol in from the left.</p>
  const [px, , pz] = obj.position
  const setSize = (i, v) => onPatch({ size: obj.size.map((s, j) => (j === i ? v : s)) })
  const move = (axis, v) => onPatch({
    position: obj.position.map((p, j) => (j === axis ? v : p)),
  })
  return (
    <div className={styles.inspector}>
      <section className={styles.group}>
        <h4>{TYPE_TEXT[obj.type]}</h4>
        <TextField label="Name" value={obj.label} onCommit={(v) => onPatch({ label: v.trim() || obj.label })} />
        <label className={styles.field}>
          <span>Linked device</span>
          <select
            value={obj.device_code ?? ''}
            onChange={(e) => onPatch({ device_code: e.target.value || undefined })}
          >
            <option value="">None</option>
            {obj.device_code && !devices.some((d) => d.code === obj.device_code) && (
              <option value={obj.device_code}>{obj.device_code} (not found)</option>
            )}
            {devices.map((d) => <option key={d.code} value={d.code}>{d.code} · {d.name}</option>)}
          </select>
        </label>
      </section>

      <section className={styles.group}>
        <h4>Placement</h4>
        <div className={styles.row2}>
          <NumberField label="X (m)" value={px} step={0.5} onCommit={(v) => move(0, v)} />
          <NumberField label="Z (m)" value={pz} step={0.5} onCommit={(v) => move(2, v)} />
        </div>
        <NumberField label="Rotation (°)" value={obj.rotY} step={15} onCommit={(v) => onPatch({ rotY: ((v % 360) + 360) % 360 })} />
        <div className={styles.row}>
          <NumberField label="Length" value={obj.size[0]} min={0.1} step={0.1} onCommit={(v) => setSize(0, v)} />
          <NumberField label="Height" value={obj.size[1]} min={0.05} step={0.1} onCommit={(v) => setSize(1, v)} />
          <NumberField label="Width" value={obj.size[2]} min={0.1} step={0.1} onCommit={(v) => setSize(2, v)} />
        </div>
        {obj.type === 'product' && (
          <p className={styles.note}>
            {obj.options?.conveyorId ? `On conveyor ${obj.options.conveyorId}.` : 'Not on a conveyor.'}
          </p>
        )}
        <label className={styles.field}>
          <span>Colour</span>
          <input
            type="color"
            value={obj.color ?? '#808080'}
            onChange={(e) => onPatch({ color: e.target.value })}
          />
        </label>
      </section>

      {(obj.type === 'conveyor' || obj.type === 'product') && (
        <SpeedSection obj={obj} onPatch={onPatch} onConnect={onConnect} />
      )}

      {obj.type === 'conveyor' && (
        <section className={styles.group}>
          <h4>Run flag</h4>
          <BoundValue binding={obj.options?.runBinding} empty="Optional: a column that is 0 while the belt is stopped." />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('runBinding', obj.options?.runBinding)}>
            {obj.options?.runBinding ? 'Change data column' : 'Connect data column'}
          </button>
        </section>
      )}

      {(obj.type === 'machine' || obj.type === 'camera') && (
        <section className={styles.group}>
          <h4>Status</h4>
          <BoundValue binding={obj.options?.statusBinding} empty="Optional: a column that drives the beacon (above 0 = OK, 0 = fault)." />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('statusBinding', obj.options?.statusBinding)}>
            {obj.options?.statusBinding ? 'Change data column' : 'Connect data column'}
          </button>
        </section>
      )}
    </div>
  )
}
