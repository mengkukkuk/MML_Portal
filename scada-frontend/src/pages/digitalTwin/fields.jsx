import { useEffect, useState } from 'react'
import styles from './TwinEditor.module.css'

/**
 * Inputs that hold what is being typed and apply it when focus leaves or Enter is
 * pressed. Committing per keystroke would put one undo step on every digit.
 */
function useDraft(value) {
  const [text, setText] = useState(String(value ?? ''))
  useEffect(() => { setText(String(value ?? '')) }, [value])
  return [text, setText]
}

export function TextField({ label, value, placeholder, onCommit }) {
  const [text, setText] = useDraft(value)
  const commit = () => { if (text !== (value ?? '')) onCommit(text) }
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        type="text"
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
    </label>
  )
}

/** A number: anything that is not a finite number (or is below `min`) is put back. */
export function NumberField({ label, value, min, step = 0.1, onCommit }) {
  const [text, setText] = useDraft(value)
  const commit = () => {
    const n = Number(text)
    if (text.trim() === '' || !Number.isFinite(n) || (min != null && n < min)) { setText(String(value ?? '')); return }
    if (n !== value) onCommit(n)
  }
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        type="number"
        value={text}
        min={min}
        step={step}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
    </label>
  )
}

/** One line saying what a binding points at. */
export function BoundValue({ binding, empty }) {
  if (!binding) return <p className={styles.note}>{empty}</p>
  const where = [binding.table, binding.value_col, binding.filter_col && `${binding.filter_col} = ${binding.filter_val}`]
    .filter(Boolean).join(' · ')
  return <div className={styles.bound}>{where}</div>
}
