import { useEffect, useId, useState } from 'react'
import { snap } from './setupForm'
import styles from './StationSetup.module.css'

/**
 * One tolerance parameter: label, range slider (when it has both bounds) and a number box.
 * Both snap to the range and step through `snap`; the box commits on blur or Enter so a
 * half-typed "9" is not forced to the minimum while typing.
 */
export default function ParameterRow({ param, value, onChange, disabled = false }) {
  const id = useId()
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const bounded = Number.isFinite(param.min_value) && Number.isFinite(param.max_value)
  const dirty = value !== param.value

  const commit = () => {
    const next = snap(Number(text), { ...param, value })
    setText(String(next))
    if (next !== value) onChange(next)
  }

  return (
    <div className={`${styles.row} ${dirty ? styles.rowDirty : ''}`}>
      <label htmlFor={id} className={styles.rowLabel}>
        <span>{param.label}</span>
        <code>{param.key}</code>
      </label>
      <div className={styles.rowControls}>
        {bounded && (
          <input
            type="range" className={styles.slider} aria-label={`${param.label} slider`}
            min={param.min_value} max={param.max_value} step={param.step_value ?? 'any'}
            value={value} disabled={disabled}
            onChange={(e) => onChange(snap(Number(e.target.value), { ...param, value }))}
          />
        )}
        <input
          id={id} type="number" className={styles.number} inputMode="decimal"
          min={param.min_value ?? undefined} max={param.max_value ?? undefined} step={param.step_value ?? 'any'}
          value={text} disabled={disabled}
          onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
        />
        {param.unit && <span className={styles.unit}>{param.unit}</span>}
      </div>
      {dirty && <span className={styles.was}>was {param.value}</span>}
    </div>
  )
}
