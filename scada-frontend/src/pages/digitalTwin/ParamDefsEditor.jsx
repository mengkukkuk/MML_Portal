import { emptyDef, validateDefs } from './setupModel'
import styles from './ConfigSetup.module.css'

const FIELDS = [
  ['key', 'Key', 'text'], ['label', 'Label', 'text'], ['unit', 'Unit', 'text'],
  ['min', 'Min', 'text'], ['max', 'Max', 'text'], ['step', 'Step', 'text'], ['default', 'Default', 'text'],
]

/**
 * The parameter definitions of one camera as an editable table. Every row is checked as it is
 * typed (`validateDefs`); a row with a problem shows it under the row and blocks saving.
 */
export default function ParamDefsEditor({ rows, onChange, disabled, idPrefix }) {
  const { errors } = validateDefs(rows)
  const set = (i, field, value) => onChange(rows.map((r, j) => (j === i ? { ...r, [field]: value } : r)))
  return (
    <div className={styles.defs}>
      {rows.length === 0 && <p className={styles.hint}>No parameters yet. Add one to give this camera a tolerance to tune.</p>}
      {rows.map((r, i) => (
        <div key={i} className={`${styles.defRow} ${errors[i] ? styles.defBad : ''}`}>
          <div className={styles.defFields}>
            {FIELDS.map(([f, label, type]) => (
              <label key={f} className={`${styles.field} ${f === 'key' || f === 'label' ? styles.fieldWide : ''}`}>
                <span>{label}</span>
                <input
                  type={type} value={r[f]} disabled={disabled} id={`${idPrefix}-${i}-${f}`}
                  inputMode={['min', 'max', 'step', 'default'].includes(f) ? 'decimal' : undefined}
                  aria-invalid={f === 'key' && errors[i] ? true : undefined}
                  onChange={(e) => set(i, f, e.target.value)}
                />
              </label>
            ))}
            {!disabled && (
              <button type="button" className={styles.button} aria-label={`Remove parameter ${r.key || i + 1}`}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>
            )}
          </div>
          {errors[i] && <p className={styles.error} role="alert">{errors[i]}</p>}
        </div>
      ))}
      {!disabled && (
        <button type="button" className={styles.button} onClick={() => onChange([...rows, emptyDef()])}>Add parameter</button>
      )}
    </div>
  )
}
