/** What a result value says: 'pass', 'fail', or null when it says neither. */
export function verdict(value) {
  const word = String(value ?? '').trim().toLowerCase()
  if (['true', '1', 'ok', 'pass'].includes(word)) return 'pass'
  return ['false', '0', 'ng', 'fail'].includes(word) ? 'fail' : null
}
