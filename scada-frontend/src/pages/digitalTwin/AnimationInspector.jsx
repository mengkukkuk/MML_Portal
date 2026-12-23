import { useEffect, useRef } from 'react'
import { machineWorkflow, workflowProblem } from './workflow'
import { BoundValue, NumberField } from './fields'
import { cycleDefaults, inputValue, isClip, isSwitch, kinds, mappedValue, newMotion, units } from './glbMotion'
import styles from './TwinEditor.module.css'

function Choice({ label, value, items, change }) {
  return <label className={styles.field}>
    <span>{label}</span>
    <select value={value} onChange={e => change(e.target.value)}>
      {items.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select>
  </label>
}

function Settings({ obj, scene, rule, index, inspection, save, remove, onConnect }) {
  const { catalog, readings, preview, update } = inspection
  const { type, binding } = rule
  const workflow = machineWorkflow(obj)
  const problem = workflow ? workflowProblem(workflow, scene) : 'Enable Workflow in Properties.'
  const test = preview?.index === index
  const input = test ? preview.value : inputValue(rule, readings, Date.now())
  const output = mappedValue(rule, input)
  const unit = units[type]
  const switching = isSwitch(type)
  const number = (key, label, min) => <NumberField label={label} value={rule[key] ?? cycleDefaults[key]} min={min}
    onCommit={v => save({ [key]: v })} />
  const toggle = (key, label) => <label>
    <input type="checkbox" checked={!!rule[key]} onChange={e => save({ [key]: e.target.checked })} /> {label}
  </label>
  const axes = type === 'scroll' ? [['x', 'U'], ['y', 'V']] : [['x', 'X'], ['y', 'Y'], ['z', 'Z']]
  return <section className={styles.group}>
    <Choice label="Target component" value={rule.target}
      items={catalog.rows.map(r => [r.key, r.name + ' · ' + r.key.split(':')[0]])}
      change={target => { save({ target }); update({ target }) }} />
    <Choice label="Animation type" value={type}
      items={Object.entries(kinds).filter(([k]) => !isClip(k) || catalog.clips.length)}
      change={kind => {
        update({ preview: null })
        save({ ...newMotion(rule.target, kind), workflow: kind !== 'scrub' && !!rule.workflow,
          binding, timeout: rule.timeout, flash: false, once: false, invert: false, smooth: false })
      }} />
    {!isClip(type) && obj.type === 'machine' && <Choice label="Animation trigger"
      value={rule.workflow ? 'workflow' : 'input'}
      items={[['input', 'Fixed input or data column'], ['workflow', 'Workflow · once per product']]}
      change={trigger => {
        update({ preview: null })
        save({ workflow: trigger === 'workflow' })
      }} />}
    {isClip(type) && <>
      <Choice label="Embedded clip" value={rule.clip} items={catalog.clips.map((name, i) => [i, name])}
        change={clip => save({ clip: Number(clip) })} />
      {type === 'play' && <Choice label="Playback trigger"
        value={rule.workflow ? 'workflow' : rule.once ? 'once' : 'loop'}
        items={[
          ['loop', 'Loop at input speed'],
          ['once', 'Once when speed becomes positive'],
          ...(obj.type === 'machine' ? [['workflow', 'Workflow · once per product']] : []),
        ]}
        change={trigger => {
          update({ preview: null })
          save({ once: trigger === 'once', workflow: trigger === 'workflow' })
        }} />}
    </>}
    {['move', 'rotate', 'spin', 'scale', 'scroll'].includes(type) &&
      <Choice label={type === 'move' ? 'Parent axis' : 'Axis'} value={rule.axis} items={axes} change={axis => save({ axis })} />}
    {['rotate', 'spin'].includes(type) && <details>
      <summary>Pivot offset · local GLB units</summary>
      <div className={styles.row}>{rule.pivot.map((n, i) => <NumberField key={i} label={'XYZ'[i]} value={n}
        onCommit={v => save({ pivot: rule.pivot.map((x, j) => i === j ? v : x) })} />)}</div>
    </details>}
    {type === 'visible' && toggle('invert', rule.workflow ? 'Hide during cycle' : 'Hide inside range')}
    {['color', 'glow'].includes(type) && <label className={styles.field}>
      Active color<input type="color" value={rule.color} onChange={e => save({ color: e.target.value })} />
    </label>}
    {type === 'glow' && toggle('flash', 'Flash while active')}
    {catalog.missing.has(index) && <p role="alert" className={styles.note}>
      {isClip(type) ? 'No clip tracks here. Try Entire model.' : type === 'scroll' ? 'Choose a component with a base color texture.' : 'Choose a compatible component.'}
    </p>}
    {!rule.workflow && ['move', 'rotate', 'scale', 'scrub'].includes(type) && toggle('smooth', 'Smooth transitions')}
    {rule.workflow ? <>
      {type === 'play' ? (
        <p className={styles.note}>Each product entering the conveyor queues one full clip at its original speed.</p>
      ) : <>
        <h4>Product release cycle</h4>
        {!switching && number('to', ({
          move: 'Travel distance (m)', rotate: 'Rotation (°)', scale: 'Scale factor',
          spin: 'Spin speed (RPM)', scroll: 'Scroll speed (tiles/s)',
        })[type], type === 'scale' ? 0 : undefined)}
        <div className={styles.motionPair}>
          {number('delay', 'Start delay (s)', 0)}
          {number('travel', switching ? 'Active time (s)' : 'One-way time (s)', 0.05)}
        </div>
        {!switching && number('hold', 'Hold at end (s)', 0)}
        <p className={styles.note}>
          {switching ? 'The effect ends automatically after the active time.' :
            'The part returns to its original pose in the same amount of time.'}
          {type === 'move' && ' Use a negative distance to move in the opposite direction.'}
        </p>
      </>}
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.motionPair}>
        <button type="button" className={styles.smallButton} onClick={() => update({ preview: { index } })}>Preview once</button>
        <button type="button" className={styles.smallButton} onClick={remove}>Remove rule</button>
      </div>
    </> : <>
      <h4>Data source</h4>
      {binding ? <BoundValue binding={binding} /> : number('value', 'Fixed input')}
      <button type="button" className={styles.smallButton} onClick={() => { update({ preview: null }); onConnect(index, binding) }}>
        {binding ? 'Change data column' : 'Connect data column'}
      </button>
      {binding && <>
        <label><input type="checkbox" checked={!rule.timeout}
          onChange={e => save({ timeout: e.target.checked ? 0 : 30 })} /> Retain latest reading</label>
        {!!rule.timeout && <>
          {number('timeout', 'Timeout (seconds)', 1)}
          {!binding.ts_col && <span className={styles.note}>Choose a timestamp in Change data column.</span>}
        </>}
      </>}
      <h4>{switching ? 'Active range · inclusive' : 'Value mapping'}</h4>
      <div className={styles.motionPair}>{number('min', 'Input min')}{number('max', 'Input max')}</div>
      {!switching && <div className={styles.motionPair}>
        {number('from', 'Start (' + unit + ')')}{number('to', 'End (' + unit + ')')}
      </div>}
      {(rule.min > rule.max || (!switching && rule.min === rule.max)) &&
        <span role="alert">Increase the input maximum to activate this rule.</span>}
      <div className={styles.bound}>
        {test ? 'Preview' : binding ? 'Live' : 'Fixed'} · {input ?? 'NO DATA'}
        {output != null && ' → ' + (switching ? (output ? 'Active' : 'Inactive') : Number(output.toFixed(3)) + ' ' + unit)}
      </div>
      {test && <label className={styles.field}>Test input
        <input type="range" min={switching ? Math.min(rule.min - 1, 0) : rule.min}
          max={switching ? rule.max + 1 : rule.max} step="any" value={preview.value}
          onChange={e => update({ preview: { index, value: Number(e.target.value) } })} />
        {switching && <button type="button" className={styles.smallButton}
          onClick={() => update({ preview: { index, value: output ? rule.min - 1 : rule.min } })}>Toggle state</button>}
      </label>}
      <div className={styles.motionPair}>
        <button type="button" className={styles.smallButton} onClick={() => update({ preview: test ? null : { index, value: rule.max } })}>
          {test ? 'End preview' : 'Preview'}
        </button>
        <button type="button" className={styles.smallButton} onClick={remove}>Remove rule</button>
      </div>
    </>}
  </section>
}

export default function AnimationInspector({ obj, scene, inspection, onPatch, onConnect }) {
  const { catalog, mode, update, search = '', hidden = [] } = inspection
  const selectedRow = useRef(null)
  const collapsed = inspection.collapsed ?? []
  useEffect(() => {
    if (mode === 'components') selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [inspection.target, mode])
  const rules = obj.options.animations ?? []
  const rows = catalog?.rows ?? []
  const index = rules[inspection.index] ? inspection.index : 0
  const rule = rules[index]
  const target = rows.find(r => r.key === inspection.target) ?? rows[0]
  const counts = new Map()
  for (const a of rules) counts.set(a.target, (counts.get(a.target) ?? 0) + 1)
  const commit = animations => onPatch({ options: { animations } })
  function open(i, next = rules) {
    update({ mode: 'animations', index: i, target: next[i]?.target ?? target?.key, preview: null })
  }
  function add(type) {
    const next = [...rules, { ...newMotion(target.key, type), workflow: !!machineWorkflow(obj) }]
    commit(next)
    open(rules.length, next)
  }
  return <section className={styles.group}>
    <div className={styles.motionTabs}>
      <button type="button" aria-pressed={!mode} onClick={() => update({ mode: null, preview: null, hidden: [] })}>Properties</button>
      <button type="button" aria-pressed={mode === 'components'} onClick={() => update({ mode: 'components', preview: null })}>Components</button>
      <button type="button" aria-pressed={mode === 'animations'} onClick={() => open(index)}>Animations ({rules.length})</button>
    </div>
    {mode && !catalog && <span className={styles.note}>Waiting for the GLB. Check that the model is available.</span>}
    {mode && catalog && <>
      <h4>{obj.label}</h4>
      {mode === 'components' && <>
        <span className={styles.note}>{rows.length - 1} components · {rows.filter(r => r.mesh).length} meshes · {catalog.clips.length} clips</span>
        <label className={styles.field}>
          <input type="text" placeholder="Search components" aria-label="Search components" value={search}
            onChange={e => update({ search: e.target.value })} />
        </label>
        <div className={styles.componentTree}>
          {rows.map((r, i) => {
            const path = r.key.split(':')[0]
            if (search ? !r.name.toLowerCase().includes(search.toLowerCase())
              : collapsed.some(p => path.startsWith(p + '.'))) return null
            const count = counts.get(r.key)
            const off = hidden.includes(r.key)
            const branch = rows[i + 1]?.depth > r.depth
            const folded = collapsed.includes(path)
            return <div key={r.key} style={{ paddingLeft: Math.min(8, r.depth) * 10 }}>
              {branch && !search ? <button type="button" aria-label={(folded ? 'Expand ' : 'Collapse ') + r.name}
                aria-expanded={!folded} onClick={() => update({
                  collapsed: folded ? collapsed.filter(p => p !== path) : [...collapsed, path],
                })}>{folded ? '▸' : '▾'}</button> : <span aria-hidden="true">{r.mesh ? '◇' : '·'}</span>}
              <button type="button" ref={target?.key === r.key ? selectedRow : null}
                aria-pressed={target?.key === r.key} title={r.key} onClick={() => update({ target: r.key })}>
                {r.name}{count > 0 && ' · ' + count}
              </button>
              <button type="button" aria-label={(off ? 'Show ' : 'Hide ') + r.name}
                onClick={() => update({ hidden: off ? hidden.filter(k => k !== r.key) : [...hidden, r.key] })}>
                {off ? 'Show' : 'Hide'}
              </button>
            </div>
          })}
        </div>
        <span className={styles.note}>Pick a part here or in the scene. Hide only affects this inspection.</span>
      </>}
      {mode === 'animations' && !rules.length && <p className={styles.note}>
        Select a part in Components, then add an animation and choose its trigger.
      </p>}
      {mode === 'animations' && rules.map((a, i) =>
        <button type="button" className={styles.ruleItem} aria-pressed={index === i} key={i} onClick={() => open(i)}>
          {i + 1}. {rows.find(r => r.key === a.target)?.name ?? 'Missing component'} · {kinds[a.type]}
          <small>{a.workflow ? 'Workflow · once per product' : a.binding ? a.binding.table + '.' + a.binding.value_col + ' · ' +
            (inputValue(a, inspection.readings, Date.now()) ?? 'NO DATA') : 'Fixed input'}</small>
        </button>)}
      <button type="button" className={styles.smallButton} onClick={() => add('move')}>+ Add animation · {target.name}</button>
      {!!catalog.clips.length && <button type="button" className={styles.smallButton} onClick={() => add('play')}>
        + Play embedded clip
      </button>}
      {mode === 'animations' && rule && <Settings obj={obj} scene={scene} key={index + rule.type} rule={rule} index={index} inspection={inspection}
        onConnect={onConnect} save={patch => {
          if (rule.workflow && inspection.preview) update({ preview: null })
          commit(rules.map((a, i) => i === index ? { ...a, ...patch } : a))
        }}
        remove={() => {
          const next = rules.filter((_, i) => i !== index)
          commit(next)
          open(Math.max(0, index - 1), next)
        }} />}
    </>}
  </section>
}
