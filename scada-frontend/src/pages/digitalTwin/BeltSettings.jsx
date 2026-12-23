import { useState } from 'react'
import { shapeOf } from './beltPath'
import { JUNCTION_RULES, armRole, linkIn, linkOut, network } from './beltLinks'
import { MAX_RATIO, conditionMet, splitRule } from './splitter'
import { bindingKey } from './speed'
import { BoundValue, NumberField, TextField } from './fields'
import styles from './TwinEditor.module.css'

const SHAPE_TEXT = {
  curve: 'Curve joint', tee: '3-way junction', cross: '4-way junction',
  splitter: 'Splitter', joiner: 'Joiner', path: 'Drawn belt',
}
const RULE_TEXT = { turns: 'Take turns', result: 'Sort by result', exit: 'Always one exit' }
const ARM_TEXT = { in: 'entry', out: 'exit' }
const END_TEXT = { in: 'start', out: 'end', left: 'left lane', right: 'right lane', west: 'west', east: 'east', north: 'north', south: 'south', side: 'side' }

/** Which ends of a belt are joined, and to what. */
function Joins({ obj, net }) {
  const list = net.ends.get(obj.id) ?? []
  const joined = list.flatMap((port) => {
    const link = linkOut(net, obj.id, port.name) ?? linkIn(net, obj.id, port.name)
    return link ? [`${END_TEXT[port.name]}: ${net.byId.get(link.id).label}`] : []
  })
  return (
    <p className={styles.note}>
      {joined.length ? `Joined — ${joined.join(', ')}.` : 'Not joined. Drag an end onto another belt’s end.'}
    </p>
  )
}

/** A junction's arms and how a product picks its way out. */
function JunctionRule({ obj, net, onPatch }) {
  const settings = obj.options?.junction ?? {}
  const rule = JUNCTION_RULES.includes(settings.rule) ? settings.rule : 'turns'
  const arms = net.ends.get(obj.id) ?? []
  const set = (change) => onPatch({ options: { junction: { ...settings, rule, ...change } } })
  const pick = (field, label) => (
    <label className={styles.field}>
      <span>{label}</span>
      <select value={settings[field] ?? ''} onChange={(e) => set({ [field]: e.target.value || undefined })}>
        <option value="">Straight on</option>
        {arms.map(({ name }) => {
          const role = armRole(net, obj.id, name)
          return <option key={name} value={name}>{END_TEXT[name]}{role ? ` (${ARM_TEXT[role]})` : ''}</option>
        })}
      </select>
    </label>
  )
  return (
    <>
      <label className={styles.field}>
        <span>Which way out</span>
        <select value={rule} onChange={(e) => set({ rule: e.target.value })}>
          {JUNCTION_RULES.map((key) => <option key={key} value={key}>{RULE_TEXT[key]}</option>)}
        </select>
      </label>
      {rule === 'result' && <>{pick('passExit', 'PASS goes')}{pick('failExit', 'FAIL goes')}</>}
      {rule === 'exit' && pick('exit', 'Exit')}
      <p className={styles.note}>
        An arm is an entry or an exit by the belt attached to it.
        {rule === 'result' && ' The result is the released product’s result column.'}
      </p>
    </>
  )
}

const SPLIT_TEXT = { ratio: 'By ratio, left to right', condition: 'One lane until a condition is met' }
const OP_TEXT = { '=': 'equals', '!=': 'is not', '>': 'is above', '>=': 'is at least', '<': 'is below', '<=': 'is at most' }
const LANE_TEXT = { left: 'Left', right: 'Right' }

/** Which lane the next product takes. */
function SplitRule({ obj, readings, onPatch, onConnect }) {
  const rule = splitRule(obj)
  // Remounts a ratio box whose entry was not taken as typed, so it shows the real value.
  const [redraw, setRedraw] = useState(0)
  const set = (change) => onPatch({ options: { split: { ...obj.options?.split, mode: rule.mode, ...change } } })
  const pick = (field, label, options, value = rule[field]) => (
    <label className={styles.field}>
      <span>{label}</span>
      <select value={value} onChange={(e) => set({ [field]: e.target.value })}>
        {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  )
  const ratio = (side, value) => {
    const n = Math.min(MAX_RATIO, Math.max(0, Math.round(value)))
    const next = { left: rule.left, right: rule.right, [side]: n }
    // 0 : 0 would send products nowhere, so the other side takes them.
    if (next.left + next.right === 0) next[side === 'left' ? 'right' : 'left'] = 1
    if (n !== value) setRedraw((r) => r + 1)
    if (next.left !== rule.left || next.right !== rule.right) set(next)
  }
  const reading = rule.binding && readings?.get(bindingKey(rule.binding))
  const reads = reading?.raw != null && String(reading.raw).trim() !== ''
  const other = rule.main === 'left' ? 'right' : 'left'
  return (
    <>
      {pick('mode', 'Lane rule', SPLIT_TEXT)}
      {rule.mode === 'ratio' && (
        <>
          <div className={styles.row}>
            <NumberField key={`left-${redraw}`} label="Left" value={rule.left} min={0} step={1} onCommit={(v) => ratio('left', v)} />
            <NumberField key={`right-${redraw}`} label="Right" value={rule.right} min={0} step={1} onCommit={(v) => ratio('right', v)} />
          </div>
          <p className={styles.note}>
            {rule.left} to the left, then {rule.right} to the right, and again.
          </p>
        </>
      )}
      {rule.mode === 'condition' && (
        <>
          {pick('main', 'Always go', LANE_TEXT)}
          {pick('when', `Go ${other} when`, { data: 'A data column matches', result: 'The product’s result is' })}
          {rule.when === 'result' && pick('result', 'Result', { fail: 'FAIL', pass: 'PASS' })}
          {rule.when === 'data' && (
            <>
              <BoundValue binding={rule.binding} empty="No column yet, so products keep the main lane." />
              <button type="button" className={styles.smallButton} onClick={() => onConnect('split', rule.binding)}>
                {rule.binding ? 'Change data column' : 'Connect data column'}
              </button>
              {pick('op', 'Column', OP_TEXT)}
              <TextField label="Value" value={rule.value} onCommit={(value) => set({ value })} />
              {rule.binding && (
                <p className={styles.note} role="status">
                  {reads
                    ? `Reads ${reading.raw} now: products go ${conditionMet(rule, reading) ? other : rule.main}.`
                    : `No data: products go ${rule.main}.`}
                </p>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}

export default function BeltSettings({ obj, scene, readings, onPatch, onConnect }) {
  const net = network(scene)
  const shape = shapeOf(obj)
  return (
    <section className={styles.group} aria-label="Belt">
      <h4>{SHAPE_TEXT[shape] ?? 'Joins'}</h4>
      {(shape === 'curve' || shape === 'tee') && (
        <label className={styles.field}>
          <span>{shape === 'curve' ? 'Turns' : 'Side arm'}</span>
          <select value={obj.options?.mirror ? 'right' : 'left'}
            onChange={(e) => onPatch({ options: { mirror: e.target.value === 'right' || undefined } })}>
            <option value="left">Left</option>
            <option value="right">Right</option>
          </select>
        </label>
      )}
      {(shape === 'tee' || shape === 'cross') && <JunctionRule obj={obj} net={net} onPatch={onPatch} />}
      {shape === 'splitter' && <SplitRule obj={obj} readings={readings} onPatch={onPatch} onConnect={onConnect} />}
      <Joins obj={obj} net={net} />
    </section>
  )
}
