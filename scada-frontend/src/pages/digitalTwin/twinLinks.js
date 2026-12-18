/**
 * twinLinks - where the twin's pages live, and how the open scene travels between them.
 *
 * The scene (and the line, when there are several) ride in the query string so a link is
 * shareable and the back button returns to the same scene. Pure: exercised by `node --test`.
 */
const PATHS = {
  line: '/digital-twin',
  stations: '/digital-twin/stations',
  alerts: '/digital-twin/alerts',
  setup: '/digital-twin/setup',
}

/** Path of a twin page, keeping the open scene (`layoutId`) and line (`lineCode`) when given. */
export function twinPath(sub, layoutId, lineCode) {
  const base = PATHS[sub] ?? PATHS.line
  const q = new URLSearchParams()
  if (Number.isInteger(layoutId) && layoutId > 0) q.set('layout', String(layoutId))
  if (typeof lineCode === 'string' && lineCode) q.set('line', lineCode)
  const s = q.toString()
  return s ? `${base}?${s}` : base
}

/** The `layout` query value as a positive integer, or null. */
export function parseLayoutParam(search) {
  const v = new URLSearchParams(search).get('layout')
  return v != null && /^[1-9]\d*$/.test(v) ? Number(v) : null
}

/** The `line` query value, or null when absent or empty. */
export function parseLineParam(search) {
  return new URLSearchParams(search).get('line') || null
}
