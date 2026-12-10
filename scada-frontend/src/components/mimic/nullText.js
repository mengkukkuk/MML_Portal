/**
 * nullText — what a bound value prints when its newest row holds SQL NULL.
 *
 * Opt-in per binding (`null_display`), set from the Value column's checkbox in
 * the Monitor binding dialogs. Off, a NULL row is no reading at all — the box
 * keeps its last figure and ages to stale, exactly as before. On, the NULL is a
 * real answer ("the line is not running"), so the box prints a word for it and
 * stays fresh. An empty word falls back to NULL_TEXT_DEFAULT.
 */

export const NULL_TEXT_DEFAULT = 'none'

/** The word to print for a NULL reading, or null when the binding did not opt in. */
export function nullTextFor(binding) {
  if (!binding?.null_display) return null
  const text = typeof binding.null_text === 'string' ? binding.null_text.trim() : ''
  return text || NULL_TEXT_DEFAULT
}

/** The binding fields the dialogs write — nothing at all when unchecked. */
export function nullTextFields(enabled, text) {
  return enabled ? { null_display: true, null_text: String(text ?? '').trim() } : {}
}
