import { compileExpr } from '../../utils/mathExpr'
import { speedModePatch } from './bindingForm'
import { BoundValue, NumberField, TextField } from './fields'
import styles from './TwinEditor.module.css'

/**
 * How an object's speed is decided: a fixed number, the value of a data column
 * ("use the speed value from a specific column"), or - for a product - whatever its
 * conveyor does. A bound speed never falls back to the fixed number when the reading
 * is missing; the scene shows it as "no data" instead.
 */
export default function SpeedSection({ obj, onPatch, onConnect }) {
  const speed = obj.options?.speed ?? { mode: 'fixed', value: 0 }
  const isProduct = obj.type === 'product'
  const setSpeed = (patch) => onPatch({ options: { speed: { ...speed, ...patch } } })
  const exprError = speed.expr ? (compileExpr(speed.expr).ok ? '' : compileExpr(speed.expr).error) : ''
  const modes = [
    ['fixed', 'Fixed speed'],
    ['binding', 'From a data column'],
    ...(isProduct ? [['inherit', 'Same as its conveyor']] : []),
  ]
  return (
    <section className={styles.group} aria-label="Speed">
      <h4>Speed</h4>
      <div className={styles.radios} role="radiogroup" aria-label="Speed source">
        {modes.map(([mode, label]) => (
          <label key={mode}>
            <input
              type="radio"
              name={`speed-${obj.id}`}
              checked={speed.mode === mode}
              onChange={() => onPatch(speedModePatch(obj, mode))}
            />
            {label}
          </label>
        ))}
      </div>

      {speed.mode === 'fixed' && (
        <NumberField label="Speed (m/s)" value={speed.value} min={0} step={0.1} onCommit={(v) => setSpeed({ value: v })} />
      )}

      {speed.mode === 'inherit' && (
        <p className={styles.note}>
          {obj.options?.conveyorId
            ? 'Moves at its conveyor\'s speed, and stops when the conveyor has no data.'
            : 'Not on a conveyor: drag it onto one to attach it.'}
        </p>
      )}

      {speed.mode === 'binding' && (
        <>
          <div className={styles.radios}>
            <label>
              <input type="checkbox" checked={speed.useLatest !== false}
                onChange={(e) => setSpeed({ useLatest: e.target.checked })} />
              Use latest speed regardless of age
            </label>
          </div>
          <BoundValue binding={speed.binding} empty="No data column connected: the belt shows “no data”." />
          <button type="button" className={styles.smallButton} onClick={() => onConnect('speed', speed.binding)}>
            {speed.binding ? 'Change data column' : 'Connect data column'}
          </button>
          <TextField
            label="Expression (optional, a = reading)"
            value={speed.expr ?? ''}
            placeholder="a / 100"
            onCommit={(v) => setSpeed({ expr: v })}
          />
          {exprError && <p className={styles.problem}>{exprError}</p>}
          <NumberField label="Top speed (m/s)" value={speed.max ?? 10} min={0.1} step={0.5} onCommit={(v) => setSpeed({ max: v })} />
          <p className={styles.note}>The value is read as metres per second after the expression, and capped at the top speed.</p>
        </>
      )}
    </section>
  )
}
