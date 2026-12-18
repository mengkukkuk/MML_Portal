/**
 * A production line's code: what devices and the API call it. Mirrors the backend's
 * pattern (digi_twin/models.py CODE_PATTERN) so the form can say so before a 422 does.
 */
const MAX = 64

export const isLineCode = (s) => /^[A-Za-z0-9_.-]{1,64}$/.test(s)

/** "Production Line A" -> "PRODUCTION-LINE-A". Empty when nothing usable is left. */
export function lineCodeFromName(name) {
  return String(name ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX)
    .replace(/-+$/g, '')
}
