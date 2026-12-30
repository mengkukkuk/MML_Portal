import { useTranslation } from '@/i18n'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import { useModelLibrary } from './ModelLibraryProvider'
import { VARIANTS } from './twinDoc'
import { groupTiles } from './modelLibrary'
import AnimationInspector from './AnimationInspector'
import SignalSettings from './SignalSettings'
import { signalFor } from './signals'
import SpeedSection from './SpeedSection'
import MachineCardSettings from './MachineCardSettings'
import { canMachineCard } from './machineCard'
import WorkflowSettings from './WorkflowSettings'
import { isTemplate } from './workflow'
import BeltSettings from './BeltSettings'
import { shapeOf } from './beltPath'
import { network, runHead } from './beltLinks'
import { BoundValue, NumberField, TextField } from './fields'
import { MIN_SIZE } from './resizeModel'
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
  const t = useTranslation()
  const chosen = obj.options?.imageFolder ?? ''
  const suggestion = !chosen && obj.device_code
    ? imageFolders.find((f) => f.toLowerCase() === obj.device_code.toLowerCase())
    : null
  const setFolder = (v) => onPatch({ options: { imageFolder: v || undefined } })
  return (
    <>
      <section className={styles.group}>
        <h4>{t('Live image')}</h4>
        <label className={styles.field}>
          <span>{t('Image folder')}</span>
          <select value={chosen} onChange={(e) => setFolder(e.target.value)}>
            <option value="">{t('None')}</option>
            {chosen && !imageFolders.includes(chosen) && <option value={chosen}>{chosen} {t('(not found)')}</option>}
            {imageFolders.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        {suggestion && (
          <button type="button" className={styles.smallButton} onClick={() => setFolder(suggestion)}>
            {t('Use')} {suggestion}
          </button>
        )}
        {imageFoldersStatus === 'error' && <p className={styles.note}>{t('The image folders could not be listed.')}</p>}
        {imageFoldersStatus === 'ready' && imageFolders.length === 0 && (
          <p className={styles.note}>
            {t('No folders yet. Create one named after the camera (for example ST-01) in the image root.')}
          </p>
        )}
        <p className={styles.note}>{t('The station panel always shows the newest picture in this folder.')}</p>
      </section>

      <section className={styles.group}>
        <h4>{t('Inspection data')}</h4>
        {INSPECTION_ROWS.map(([field, label, hint]) => (
          <div key={field} className={styles.group}>
            <span className={styles.note}>{t(label)}</span>
            <BoundValue binding={obj.options?.[field]} empty={t('Optional. {hint}', { hint: t(hint) })} />
            <button type="button" className={styles.smallButton} onClick={() => onConnect(field, obj.options?.[field])}>
              {obj.options?.[field] ? t('Change data column') : t('Connect data column')}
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
  const t = useTranslation()
  const { models } = useModelLibrary()
  if (!obj) return <p className={styles.empty}>{t('Select an object in the scene to edit it, or drag a symbol in from the left.')}</p>
  const device = devices.find(d => d.code === obj.device_code)
  const deviceLabel = device ? `${device.code} · ${device.name}`
    : obj.device_code ? `${obj.device_code} ${t('(not found)')}` : t('None')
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
        <h4>{t(signal?.label ?? TYPE_TEXT[obj.type])}</h4>
        {!signal && !drawn && (designs.length > 0 || missing) && (
          <label className={styles.field}>
            <span>{t('Design')}</span>
            <select value={obj.options?.variant ?? ''}
              onChange={(e) => onPatch({ options: { variant: e.target.value || undefined, animations: undefined } })}>
              <option value="">{obj.type === 'camera' ? t('Downward camera') : t(TYPE_TEXT[obj.type])}</option>
              {missing && <option value={obj.options.variant}>{t('Unavailable model')}</option>}
              {groupTiles(designs).map(({ name, tiles }) => {
                const options = tiles.map((v) => (
                  <option key={v.key} value={v.key}>{v.file ? v.label : t(v.label)}</option>
                ))
                return name ? <optgroup key={name} label={t(name)}>{options}</optgroup> : options
              })}
            </select>
            {!!obj.options.animations?.length && <small>{t('Changing the design clears its animations.')}</small>}
          </label>
        )}
        <TextField label={t('Name')} value={obj.label} onCommit={(v) => onPatch({ label: v.trim() || obj.label })} />
        <label className={styles.field}>
          <span>{t('Title and data text size')}</span>
          <select value={obj.options?.titleSize ?? (optionalTitle ? '' : 100)}
            onChange={e => onPatch({ options: { titleSize: Number(e.target.value) || undefined } })}>
            {optionalTitle && <option value="">{t('Hidden (default)')}</option>}
            {titleSizes.map(size => <option key={size} value={size}>
              {size}%{size === 100 && !optionalTitle ? t(' (default)') : ''}
            </option>)}
          </select>
        </label>
        <div className={styles.field}>
          <span id="twin-device-label">{t('Linked device')}</span>
          <Select
            labelId="twin-device-label"
            size="small"
            displayEmpty
            value={obj.device_code ?? ''}
            renderValue={() => deviceLabel}
            onChange={e => onPatch({ device_code: e.target.value || undefined })}
            sx={{ fontSize: 12, '& .MuiSelect-select': { py: '5px', pl: '8px' } }}
          >
            <MenuItem value="">{t('None')}</MenuItem>
            {obj.device_code && !device && <MenuItem value={obj.device_code}>{deviceLabel}</MenuItem>}
            {devices.map(d => <MenuItem key={d.code} value={d.code}>{d.code} · {d.name}</MenuItem>)}
          </Select>
        </div>
      </section>

      {signal && <SignalSettings key={obj.id} obj={obj} onPatch={onPatch} onConnect={onConnect} />}
      {canMachineCard(obj) && (
        <MachineCardSettings key={`card-${obj.id}`} obj={obj} onPatch={onPatch}
          imageFolders={imageFolders} imageFoldersStatus={imageFoldersStatus} />
      )}
      <WorkflowSettings key={`workflow-${obj.id}`} obj={obj} scene={scene} onPatch={onPatch} />
      {obj.type === 'conveyor' && (
        <BeltSettings obj={obj} scene={scene} readings={readings} onPatch={onPatch} onConnect={onConnect} />
      )}

      <section className={styles.group}>
        <h4>{t('Placement')}</h4>
        <div className={styles.row}>
          <NumberField label={t('X (m)')} value={px} step={0.5} onCommit={(v) => move(0, v)} />
          <NumberField label={t('Y (m)')} value={py} step={0.1} onCommit={(v) => move(1, v)} />
          <NumberField label={t('Z (m)')} value={pz} step={0.5} onCommit={(v) => move(2, v)} />
        </div>
        <p className={styles.note}>{t('Y measures the model’s centre above the floor.')}</p>
        {obj.type === 'product' && obj.options?.manualY && (
          <button type="button" className={styles.smallButton}
            onClick={() => onPatch({ options: { manualY: false } })}>
            {t('Reset Y to')} {obj.options.conveyorId ? t('Conveyor') : t('floor')}
          </button>
        )}
        <div className={styles.row}>
          {['X', 'Y', 'Z'].map(axis => (
            <NumberField key={axis} label={t('Rot {axis} (°)', { axis })} value={obj[`rot${axis}`] ?? 0} step={15}
              onCommit={v => onPatch({ [`rot${axis}`]: ((v % 360) + 360) % 360 })} />
          ))}
        </div>
        {obj.type === 'product' && obj.options?.conveyorId && (
          <p className={styles.note}>{t('Rotation is relative to the conveyor.')}</p>
        )}
        <div className={styles.row}>
          {!drawn && <NumberField label={t('Length')} value={obj.size[0]} min={MIN_SIZE} step={0.05} onCommit={(v) => setSize(0, v)} />}
          <NumberField label={t('Height')} value={obj.size[1]} min={MIN_SIZE} step={0.05} onCommit={(v) => setSize(1, v)} />
          <NumberField label={t('Width')} value={obj.size[2]} min={MIN_SIZE} step={0.05} onCommit={(v) => setSize(2, v)} />
        </div>
        {obj.type === 'product' && (
          <p className={styles.note}>
            {obj.options?.conveyorId ? t('On conveyor {id}.', { id: obj.options.conveyorId }) : t('Not on a conveyor.')}
          </p>
        )}
        {models.has(obj.options?.variant) ? (
          <p className={styles.note}>{t('This design uses the materials in its GLB file.')}</p>
        ) : (
          <label className={styles.field}>
            <span>{t('Colour')}</span>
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
        <section className={styles.group} aria-label={t('Speed')}>
          <h4>{t('Speed')}</h4>
          <p className={styles.note}>{t('Joined belt: it runs at the speed and run flag of')} {follows.label}.</p>
        </section>
      )}

      {obj.type === 'conveyor' && !follows && (
        <section className={styles.group}>
          <h4>{t('Run flag')}</h4>
          <BoundValue binding={obj.options?.runBinding} empty={t('Optional: a column that is 0 while the belt is stopped.')} />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('runBinding', obj.options?.runBinding)}>
            {obj.options?.runBinding ? t('Change data column') : t('Connect data column')}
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
          <h4>{t('Status')}</h4>
          <BoundValue binding={obj.options?.statusBinding} empty={t('Optional: a column that drives the beacon (above 0 = OK, 0 = fault).')} />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('statusBinding', obj.options?.statusBinding)}>
            {obj.options?.statusBinding ? t('Change data column') : t('Connect data column')}
          </button>
        </section>
      )}
    </div>
  )
}
