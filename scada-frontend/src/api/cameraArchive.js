import { apiClient } from './client'

export { archiveFramePath, archiveSlotKey, parseArchiveSlot } from './archiveScope'

/**
 * Camera archive API — previous days' inspection images.
 * Mirrors scada-mml-backend/camera_archive.py (`/api/cameras/archive`).
 *
 * Cameras are the folder names under the server's image root, and dates are the
 * day folders that exist there; nothing is generated, so a day the vision system
 * skipped is simply absent from `fetchArchiveDates`.
 */

/** Most thumbnails one batch request may carry. Keep in step with MAX_BATCH on the server. */
export const ARCHIVE_BATCH_MAX = 24

/** Frames per listing page. */
export const ARCHIVE_PAGE_SIZE = 60

/** Camera codes — the folder names under the image root. */
export async function fetchArchiveCameras() {
  const { data } = await apiClient.get('/cameras/archive')
  return data // [{ code }]
}

/** Capture days that exist for one camera, newest first. */
export async function fetchArchiveDates(code) {
  const { data } = await apiClient.get(`/cameras/archive/${encodeURIComponent(code)}/dates`)
  return data // [{ date: 'YYYY-MM-DD', has_ng, has_ok }]
}

/** Per-slot NG counts and the OK count for one day. */
export async function fetchArchiveSummary(code, date) {
  const { data } = await apiClient.get(
    `/cameras/archive/${encodeURIComponent(code)}/${date}/summary`,
  )
  return data // { ng_total, ok_total, slots: [{ slot, count }] }
}

/** One page of a day, newest first. `next_offset` is null on the last page. */
export async function fetchArchiveFrames(code, scope, { offset = 0, limit = ARCHIVE_PAGE_SIZE, signal } = {}) {
  const { data } = await apiClient.get(
    `/cameras/archive/${encodeURIComponent(code)}/${scope.date}/frames`,
    {
      params: {
        verdict: scope.verdict,
        ...(scope.verdict === 'ng' ? { slot: scope.slot } : {}),
        offset,
        limit,
      },
      signal,
    },
  )
  return data // { total, offset, limit, next_offset, items: [{ id, index, captured_at, size_bytes, mtime_ns }] }
}

/**
 * Up to ARCHIVE_BATCH_MAX thumbnails for one day/verdict/slot in one request.
 * Ids the server could not preview come back in `missing`.
 */
export async function fetchArchiveThumbBatch(code, scope, ids, { width = 240, signal } = {}) {
  const { data } = await apiClient.post(
    '/cameras/archive/thumbs',
    {
      code,
      date: scope.date,
      verdict: scope.verdict,
      slot: scope.verdict === 'ng' ? scope.slot : null,
      ids,
      width,
    },
    { signal, _noRetry: true, timeout: 30_000 },
  )
  return data // { items: [{ id, mime, data(base64) }], missing: [id] }
}
