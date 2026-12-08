/**
 * Pure helpers for addressing previous-days frames. No imports, so they can be
 * unit-tested in plain Node and shared by `cameras.js` and `cameraArchive.js`
 * without either importing the other.
 */

/**
 * A frame's archive scope packed into one string, so it can ride the same
 * `slot` argument the live rail's image helpers already take. The lightbox and
 * the blob cache only ever treat `slot` as an opaque key; `cameraFramePath`
 * unpacks it. Format: `arc|<date>|<ng|ok>|<slot or empty>`.
 */
export function archiveSlotKey({ date, verdict, slot }) {
  return `arc|${date}|${verdict}|${verdict === 'ng' ? slot : ''}`
}

/** Inverse of `archiveSlotKey`, or null when `key` is not an archive scope. */
export function parseArchiveSlot(key) {
  if (typeof key !== 'string' || !key.startsWith('arc|')) return null
  const [, date, verdict, slot] = key.split('|')
  if (!date || (verdict !== 'ng' && verdict !== 'ok')) return null
  return { date, verdict, slot: verdict === 'ng' ? Number(slot) : null }
}

function scopeQuery({ verdict, slot }) {
  return verdict === 'ng' ? `verdict=ng&slot=${slot}` : 'verdict=ok'
}

/**
 * Path of one frame's bytes. `thumb` selects the small JPEG; the default is the
 * original, which only the lightbox needs.
 */
export function archiveFramePath(code, scope, frameId, { thumb = false, width = 240 } = {}) {
  const base = `/cameras/archive/${encodeURIComponent(code)}/${scope.date}/frames/id/${frameId}`
  const query = scopeQuery(scope)
  return thumb ? `${base}/thumb?w=${width}&${query}` : `${base}/image?${query}`
}
