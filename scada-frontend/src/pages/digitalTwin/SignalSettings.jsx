import { useState } from 'react'
import { BoundValue, NumberField, TextField } from './fields'
import { defaultRules, motions, states } from './signals'
import styles from './TwinEditor.module.css'

function Choice({ label, value, items, change }) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <select value={value} onChange={e => change(e.target.value)}>
        {Object.entries(items).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select>
    </label>
  )
}

function Rules({ options, set }) {
  const { variant, rules = defaultRules(variant) } = options
  const items = Object.fromEntries(states[variant].map(state => [state, state]))
  const change = (i, patch) => set({ rules: rules.map((rule, j) => i === j ? { ...rule, ...patch } : rule) })
  const next = Math.max(-1, ...rules.map(rule => rule.max)) + 1
  return <>
    <h4>Status mapping</h4>
    <p className={styles.note}>Ranges include both ends. Set both to the same number for an exact match. The first matching row wins.</p>
    {rules.map(({ min, max, state }, i) => (
      <div key={i} className={styles.rule}>
        <NumberField label="From" value={min} onCommit={v => change(i, { min: v, max: min === max || v > max ? v : max })} />
        <NumberField label="To" value={max} min={min} onCommit={v => change(i, { max: v })} />
        <Choice label="State" value={state} items={items} change={v => change(i, { state: v })} />
        <button type="button" className={styles.smallButton} aria-label={`Remove rule ${i + 1}`}
          onClick={() => set({ rules: rules.filter((_, j) => j !== i) })}>×</button>
      </div>
    ))}
    <button type="button" className={styles.smallButton} disabled={rules.length >= 64}
      onClick={() => set({ rules: [...rules, { min: next, max: next, state: states[variant][0] }] })}>Add rule</button>
    <Choice label="Default for unmatched values" value={options.fallback ?? 'Gray'}
      items={{ Gray: 'Gray', ...items }} change={fallback => set({ fallback })} />
  </>
}

function MessageSettings({ options, set }) {
  const [draft, setDraft] = useState(null)
  const motion = options.motion ?? 'static'
  return <>
    <Choice label="Motion" value={motion} items={motions} change={motion => set({ motion })} />
    {motion !== 'static' && (
      <Choice label="Speed" items={{ slow: 'Slow', medium: 'Medium', fast: 'Fast' }}
        value={options.rate ?? 'medium'} change={rate => set({ rate })} />
    )}
    <label className={styles.field}>
      <span>{motion === 'alternate' ? 'Messages (one per line)' : 'Message'}</span>
      <textarea rows={3} maxLength={1024} value={draft ?? options.messages ?? ''} placeholder="{value}"
        onChange={e => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null) set({ messages: draft })
          setDraft(null)
        }} />
    </label>
    <p className={styles.note}>Use {'{value}'} for the live reading, or enter a standalone message without connecting a column.</p>
  </>
}

export default function SignalSettings({ obj, onPatch, onConnect }) {
  const o = obj.options
  const set = options => onPatch({ options })
  return (
    <section className={styles.group}>
      <h4>Live reading</h4>
      <BoundValue binding={o.liveBinding} empty="No column connected" />
      <button type="button" className={styles.smallButton} onClick={() => onConnect('liveBinding', o.liveBinding)}>
        {o.liveBinding ? 'Change data column' : 'Connect data column'}
      </button>
      <label className={styles.note}>
        <input type="checkbox" checked={!!o.timeoutSeconds}
          onChange={e => set({ timeoutSeconds: e.target.checked ? 30 : undefined })} /> Expire old readings
      </label>
      {o.timeoutSeconds > 0 ? <>
        <NumberField label="Timeout (seconds)" min={1} step={1} value={o.timeoutSeconds} onCommit={timeoutSeconds => set({ timeoutSeconds })} />
        {o.liveBinding && !o.liveBinding.ts_col && <p className={styles.problem}>Choose a timestamp column to use this timeout.</p>}
      </> : <p className={styles.note}>Use the latest reading regardless of age.</p>}
      {states[o.variant] ? <Rules options={o} set={set} /> : <>
        <h4>Display</h4>
        <Choice label="Orientation" items={{ fixed: 'Fixed in scene', viewer: 'Face viewer' }}
          value={o.orientation ?? 'fixed'} change={orientation => set({ orientation })} />
        <label className={styles.field}>Text colour
          <input type="color" value={o.ink ?? '#66f5d1'} onChange={e => set({ ink: e.target.value })} />
        </label>
        {o.variant === 'counter' ? <>
          <Choice label="Decimal places" items={[0, 1, 2, 3, 4, 5, 6]} value={o.decimals ?? 0}
            change={value => set({ decimals: Number(value) })} />
          <TextField label="Unit" value={o.unit ?? ''} placeholder="PCS" onCommit={unit => set({ unit: unit.trim() })} />
        </> : <MessageSettings options={o} set={set} />}
      </>}
    </section>
  )
}
