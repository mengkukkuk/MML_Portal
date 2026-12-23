import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import { useModelLibrary } from './ModelLibraryProvider'
import { VARIANTS } from './twinDoc'
import AnimationInspector from './AnimationInspector'
import SignalSettings from './SignalSettings'
import { signalFor } from './signals'
import SpeedSection from './SpeedSection'
import WorkflowSettings from './WorkflowSettings'
import { isTemplate } from './workflow'
import BeltSettings from './BeltSettings'
import { shapeOf } from './beltPath'
import { network, runHead } from './beltLinks'
import { BoundValue, NumberField, TextField } from './fields'
import styles from './TwinEditor.module.css'

const TYPE_TEXT = { conveyor: 'Conveyor', machine: 'Machine', camera: 'Camera', product: 'Product' }

/**
 * Settings of the selected object: name, device link, placement and size, colour, its
 * speed (belts and products) and the run / status data columns.
 */
const INSPECTION_ROWS = [
  ['passBinding', 'Pass count', 'The column that counts good parts.'],
  ['failBinding', 'Fail count', 'The column that counts rejected parts.'],
  ['cycleBinding', 'Cycle time (ms)', 'The column holding the last cycle time.'],
]

/** Where a camera's pictures come from, and which data columns fill its station panel. */
function CameraSections({ obj, imageFolders, imageFoldersStatus, onPatch, onConnect }) {
  const chosen = obj.options?.imageFolder ?? ''
  const suggestion = !chosen && obj.device_code
    ? imageFolders.find((f) => f.toLowerCase() === obj.device_code.toLowerCase())
    : null
  const setFolder = (v) => onPatch({ options: { imageFolder: v || undefined } })
  return (
    <>
      <section className={styles.group}>
        <h4>Live image</h4>
        <label className={styles.field}>
          <span>Image folder</span>
          <select value={chosen} onChange={(e) => setFolder(e.target.value)}>
            <option value="">None</option>
            {chosen && !imageFolders.includes(chosen) && <option value={chosen}>{chosen} (not found)</option>}
            {imageFolders.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        {suggestion && (
          <button type="button" className={styles.smallButton} onClick={() => setFolder(suggestion)}>
            Use {suggestion}
          </button>
        )}
        {imageFoldersStatus === 'error' && <p className={styles.note}>The image folders could not be listed.</p>}
        {imageFoldersStatus === 'ready' && imageFolders.length === 0 && (
          <p className={styles.note}>
            No folders yet. Create one named after the camera (for example ST-01) in the image root.
          </p>
        )}
        <p className={styles.note}>The station panel always shows the newest picture in this folder.</p>
      </section>

      <section className={styles.group}>
        <h4>Inspection data</h4>
        {INSPECTION_ROWS.map(([field, label, hint]) => (
          <div key={field} className={styles.group}>
            <span className={styles.note}>{label}</span>
            <BoundValue binding={obj.options?.[field]} empty={`Optional. ${hint}`} />
            <button type="button" className={styles.smallButton} onClick={() => onConnect(field, obj.options?.[field])}>
              {obj.options?.[field] ? 'Change data column' : 'Connect data column'}
            </button>
          </div>
        ))}
      </section>
    </>
  )
}

export default function TwinInspector({
  obj, scene, devices, readings, inspection, onPatch, onConnect, imageFolders = [], imageFoldersStatus = 'ready',
}) {
  const { models } = useModelLibrary()
  if (!obj) return <p className={styles.empty}>Select an object in the scene to edit it, or drag a symbol in from the left.</p>
  const device = devices.find(d => d.code === obj.device_code)
  const deviceLabel = device ? `${device.code} · ${device.name}`
    : obj.device_code ? `${obj.device_code} (not found)` : 'None'
  const signal = signalFor(obj)
  const drawn = obj.type === 'conveyor' && shapeOf(obj) === 'path'
  // A follower runs on its run's first belt, so its own speed settings do nothing.
  const head = obj.type === 'conveyor' ? runHead(network(scene), obj.id) : null
  const follows = head && head.id !== obj.id ? head : null
  const optionalTitle = !!follows || (obj.type === 'product' && !isTemplate(obj))
  const titleSizes = signal?.category === 'Display' ? [50, 75, 100, 125, 150] : [50, 75, 100, 125, 150, 175, 200, 250, 300]
  const designs = [...VARIANTS, ...models.values()].filter(v => v.type === obj.type && !v.category)
  const missing = obj.options?.variant && !designs.some(v => v.key === obj.options.variant)
  const [px, py, pz] = obj.position
  const setSize = (i, v) => onPatch({ size: obj.size.map((s, j) => (j === i ? v : s)) })
  const move = (axis, v) => onPatch({
    position: obj.position.map((p, j) => (j === axis ? v : p)),
  })
  const animationTools = models.has(obj.options?.variant) && (
    <AnimationInspector scene={scene} key={inspection.modelKey} obj={obj} inspection={inspection} onPatch={onPatch} onConnect={onConnect} />
  )
  if (animationTools && inspection.mode) return <div className={styles.inspector}>{animationTools}</div>
  return (
    <div className={styles.inspector}>
      {animationTools}
      <section className={styles.group}>
        <h4>{signal?.label ?? TYPE_TEXT[obj.type]}</h4>
        {!signal && !drawn && (designs.length > 0 || missing) && (
          <label className={styles.field}>
            <span>Design</span>
            <select value={obj.options?.variant ?? ''}
              onChange={(e) => onPatch({ options: { variant: e.target.value || undefined, animations: undefined } })}>
              <option value="">{obj.type === 'camera' ? 'Downward camera' : TYPE_TEXT[obj.type]}</option>
              {missing && <option value={obj.options.variant}>Unavailable model</option>}
              {designs.map((v) => (
                <option key={v.key} value={v.key}>{v.label}</option>
              ))}
            </select>
            {!!obj.options.animations?.length && <small>Changing the design clears its animations.</small>}
          </label>
        )}
        <TextField label="Name" value={obj.label} onCommit={(v) => onPatch({ label: v.trim() || obj.label })} />
        <label className={styles.field}>
          <span>Title and data text size</span>
          <select value={obj.options?.titleSize ?? (optionalTitle ? '' : 100)}
            onChange={e => onPatch({ options: { titleSize: Number(e.target.value) || undefined } })}>
            {optionalTitle && <option value="">Hidden (default)</option>}
            {titleSizes.map(size => <option key={size} value={size}>
              {size}%{size === 100 && !optionalTitle ? ' (default)' : ''}
            </option>)}
          </select>
        </label>
        <div className={styles.field}>
          <span id="twin-device-label">Linked device</span>
          <Select
            labelId="twin-device-label"
            size="small"
            displayEmpty
            value={obj.device_code ?? ''}
            renderValue={() => deviceLabel}
            onChange={e => onPatch({ device_code: e.target.value || undefined })}
            sx={{ fontSize: 12, '& .MuiSelect-select': { py: '5px', pl: '8px' } }}
          >
            <MenuItem value="">None</MenuItem>
            {obj.device_code && !device && <MenuItem value={obj.device_code}>{deviceLabel}</MenuItem>}
            {devices.map(d => <MenuItem key={d.code} value={d.code}>{d.code} · {d.name}</MenuItem>)}
          </Select>
        </div>
      </section>

      {signal && <SignalSettings key={obj.id} obj={obj} onPatch={onPatch} onConnect={onConnect} />}
      <WorkflowSettings key={`workflow-${obj.id}`} obj={obj} scene={scene} onPatch={onPatch} />
      {obj.type === 'conveyor' && (
        <BeltSettings obj={obj} scene={scene} readings={readings} onPatch={onPatch} onConnect={onConnect} />
      )}

      <section className={styles.group}>
        <h4>Placement</h4>
        <div className={styles.row}>
          <NumberField label="X (m)" value={px} step={0.5} onCommit={(v) => move(0, v)} />
          <NumberField label="Y (m)" value={py} step={0.1} onCommit={(v) => move(1, v)} />
          <NumberField label="Z (m)" value={pz} step={0.5} onCommit={(v) => move(2, v)} />
        </div>
        <p className={styles.note}>Y measures the model’s centre above the floor.</p>
        {obj.type === 'product' && obj.options?.manualY && (
          <button type="button" className={styles.smallButton}
            onClick={() => onPatch({ options: { manualY: false } })}>
            Reset Y to {obj.options.conveyorId ? 'conveyor' : 'floor'}
          </button>
        )}
        <div className={styles.row}>
          {['X', 'Y', 'Z'].map(axis => (
            <NumberField key={axis} label={`Rot ${axis} (°)`} value={obj[`rot${axis}`] ?? 0} step={15}
              onCommit={v => onPatch({ [`rot${axis}`]: ((v % 360) + 360) % 360 })} />
          ))}
        </div>
        {obj.type === 'product' && obj.options?.conveyorId && (
          <p className={styles.note}>Rotation is relative to the conveyor.</p>
        )}
        <div className={styles.row}>
          {!drawn && <NumberField label="Length" value={obj.size[0]} min={0.1} step={0.1} onCommit={(v) => setSize(0, v)} />}
          <NumberField label="Height" value={obj.size[1]} min={0.05} step={0.1} onCommit={(v) => setSize(1, v)} />
          <NumberField label="Width" value={obj.size[2]} min={0.1} step={0.1} onCommit={(v) => setSize(2, v)} />
        </div>
        {obj.type === 'product' && (
          <p className={styles.note}>
            {obj.options?.conveyorId ? `On conveyor ${obj.options.conveyorId}.` : 'Not on a conveyor.'}
          </p>
        )}
        {models.has(obj.options?.variant) ? (
          <p className={styles.note}>This design uses the materials in its GLB file.</p>
        ) : (
          <label className={styles.field}>
            <span>Colour</span>
            <input
              type="color"
              value={obj.color ?? (signal ? '#35485e' : '#808080')}
              onChange={(e) => onPatch({ color: e.target.value })}
            />
          </label>
        )}
      </section>

      {(obj.type === 'conveyor' || obj.type === 'product') && !follows && (
        <SpeedSection obj={obj} onPatch={onPatch} onConnect={onConnect} />
      )}
      {follows && (
        <section className={styles.group} aria-label="Speed">
          <h4>Speed</h4>
          <p className={styles.note}>Joined belt: it runs at the speed and run flag of {follows.label}.</p>
        </section>
      )}

      {obj.type === 'conveyor' && !follows && (
        <section className={styles.group}>
          <h4>Run flag</h4>
          <BoundValue binding={obj.options?.runBinding} empty="Optional: a column that is 0 while the belt is stopped." />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('runBinding', obj.options?.runBinding)}>
            {obj.options?.runBinding ? 'Change data column' : 'Connect data column'}
          </button>
        </section>
      )}

      {obj.type === 'camera' && (
        <CameraSections
          obj={obj} imageFolders={imageFolders} imageFoldersStatus={imageFoldersStatus}
          onPatch={onPatch} onConnect={onConnect}
        />
      )}

      {!signal && (obj.type === 'machine' || obj.type === 'camera') && (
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
