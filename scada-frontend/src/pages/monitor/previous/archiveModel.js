/**
 * Pure model for the previous-images screen: no React, no imports, so every rule
 * below is covered by a plain `node --test`.
 */

/** Split `items` into consecutive groups of at most `size`. */
export function chunk(items, size) {
  const out = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * The frames of every loaded page as one list. A day that is still being written
 * to shifts under offset paging, so a frame can appear at the end of one page and
 * the start of the next; the first sighting wins, order is kept.
 */
export function flattenPages(pages) {
  const seen = new Set()
  const out = []
  for (const page of pages ?? []) {
    for (const frame of page?.items ?? []) {
      if (seen.has(frame.id)) continue
      seen.add(frame.id)
      out.push(frame)
    }
  }
  return out
}

/** The date to show: the wanted one if it exists on disk, otherwise the newest. */
export function pickDate(dates, wanted) {
  if (!dates?.length) return null
  return dates.some((d) => d.date === wanted) ? wanted : dates[0].date
}

/**
 * The verdict to show for a day: the wanted one if that day has it, otherwise the
 * other. NG is preferred when neither is wanted — the point of the screen is
 * defect images.
 */
export function pickVerdict(dateInfo, wanted) {
  if (!dateInfo) return wanted === 'ok' ? 'ok' : 'ng'
  const has = { ng: dateInfo.has_ng, ok: dateInfo.has_ok }
  if (wanted && has[wanted]) return wanted
  if (has.ng) return 'ng'
  return has.ok ? 'ok' : 'ng'
}

/** The slot to open on: the one with the most frames, lowest number on a tie. */
export function pickSlot(slots, wanted) {
  if (!slots?.length) return null
  if (wanted != null && slots.some((s) => s.slot === wanted)) return wanted
  return slots.reduce((best, s) => (
    s.count > best.count || (s.count === best.count && s.slot < best.slot) ? s : best
  )).slot
}

/** "ภาพ 1–60 จาก 4,212"-style position text, language-neutral: `60 / 4,212`. */
export function progressLabel(shown, total) {
  const fmt = (n) => Number(n).toLocaleString('en-US')
  return `${fmt(shown)} / ${fmt(total)}`
}

/** Decode a base64 payload into a Blob. */
export function base64ToBlob(b64, mime) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/** Stable cache key for one thumbnail within one camera/day/verdict/slot scope. */
export function thumbKey(code, scope, id) {
  return `${code}|${scope.date}|${scope.verdict}|${scope.verdict === 'ng' ? scope.slot : ''}|${id}`
}

/** Scope key shared by every thumbnail in the same batchable group. */
export function scopeKey(code, scope) {
  return `${code}|${scope.date}|${scope.verdict}|${scope.verdict === 'ng' ? scope.slot : ''}`
}

/**
 * The location tag of a camera folder: the trailing `-NN` of `CAM001-13` is `13`.
 * Folders without one (`Utility`-style names, `CAM-BIG`) have no location.
 */
export function locationOf(code) {
  const m = /-(\d+)$/.exec(code ?? '')
  return m ? m[1] : ''
}

/** Value used in the URL and the select for cameras that carry no location tag. */
export const NO_LOCATION = 'other'

/**
 * Cameras grouped by location tag: `[{ loc, cameras }]`, tags in numeric order,
 * the untagged group last (`loc` is `NO_LOCATION`). Camera order within a group
 * is the order given.
 */
export function groupByLocation(cameras) {
  const byLoc = new Map()
  for (const cam of cameras ?? []) {
    const loc = locationOf(cam.code) || NO_LOCATION
    if (!byLoc.has(loc)) byLoc.set(loc, [])
    byLoc.get(loc).push(cam)
  }
  const tagged = [...byLoc.keys()].filter((k) => k !== NO_LOCATION).sort((a, b) => Number(a) - Number(b))
  const order = byLoc.has(NO_LOCATION) ? [...tagged, NO_LOCATION] : tagged
  return order.map((loc) => ({ loc, cameras: byLoc.get(loc) }))
}

/** The location to show: the wanted one if a camera has it, otherwise `'all'`. */
export function pickLocation(groups, wanted) {
  return groups?.some((g) => g.loc === wanted) ? wanted : 'all'
}
