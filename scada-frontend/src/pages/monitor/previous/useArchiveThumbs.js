import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'
import { archiveFramePath } from '@/api/archiveScope'
import { ARCHIVE_BATCH_MAX, fetchArchiveThumbBatch } from '@/api/cameraArchive'
import {
  base64ToBlob, chunk, scopeKey, thumbKey,
} from './archiveModel'

/**
 * useArchiveThumb — a drawable preview URL for one previous-days frame, fetched
 * in batches.
 *
 * A crowded day can have thousands of frames, and the browser allows only ~6
 * connections per host, shared with the page's polling queries. One request per
 * tile (what the live strip does for its 30) would queue for a long time and
 * pay per-request auth and lookup overhead every time. So tiles that become
 * visible within the same ~40 ms are grouped by camera/day/verdict/slot and
 * fetched together, up to ARCHIVE_BATCH_MAX per POST, a couple of batches at a
 * time.
 *
 * Three properties carry over from `useCameraFrameUrl`, for the same reasons:
 *  - Blob URLs, because the access token rides an Axios interceptor and a plain
 *    `<img src>` would come back 401.
 *  - Bounded: at most MAX_THUMBS previews are kept, least recently used first,
 *    and a URL an on-screen tile still holds is never revoked.
 *  - Polite: a tile scrolled away before its batch starts is dropped from that
 *    batch instead of being fetched for nobody.
 *
 * A frame the server could not preview in a batch (`missing`) falls back to the
 * single-thumb GET, which also serves the original if Pillow is unavailable.
 */

const BATCH_DELAY_MS = 40
const MAX_BATCHES_IN_FLIGHT = 2
const MAX_THUMBS = 300
const THUMB_WIDTH = 240

const cache = new Map() // thumb key -> entry; insertion order doubles as LRU order
const listeners = new Map() // thumb key -> Set<(url) => void>
const pending = new Map() // scope key -> { code, scope, ids: Map<id, thumb key>, timer }
const queue = [] // batches waiting for a slot: { code, scope, ids: [{ id, key }] }
let inFlight = 0

function notify(key, url) {
  listeners.get(key)?.forEach((fn) => fn(url))
}

function evict() {
  let done = 0
  cache.forEach((e) => { if (e.url) done += 1 })
  if (done <= MAX_THUMBS) return
  for (const [key, e] of cache) {
    if (done <= MAX_THUMBS) break
    if (e.url && e.refs === 0) {
      URL.revokeObjectURL(e.url)
      cache.delete(key)
      done -= 1
    }
  }
}

function settle(entry, key, blob) {
  entry.url = URL.createObjectURL(blob)
  entry.state = 'done'
  cache.delete(key)
  cache.set(key, entry) // most recently used
  evict()
  notify(key, entry.url)
}

function forget(key, entry) {
  if (cache.get(key) === entry) cache.delete(key)
}

async function fetchSingle(code, scope, id) {
  const { data } = await apiClient.get(
    archiveFramePath(code, scope, id, { thumb: true, width: THUMB_WIDTH }),
    { responseType: 'blob', _noRetry: true, timeout: 30_000 },
  )
  return data
}

async function runBatch(batch) {
  const { code, scope } = batch
  const wanted = batch.ids.filter(({ key }) => {
    const entry = cache.get(key)
    return entry && entry.refs > 0 && entry.state === 'queued'
  })
  wanted.forEach(({ key }) => { cache.get(key).state = 'loading' })
  if (!wanted.length) return

  let items = []
  let missing = wanted.map(({ id }) => id)
  try {
    const res = await fetchArchiveThumbBatch(code, scope, wanted.map(({ id }) => id), { width: THUMB_WIDTH })
    items = res.items ?? []
    missing = res.missing ?? []
  } catch {
    // The whole request failed: try each frame on its own below before giving up.
  }

  const byId = new Map(wanted.map((w) => [w.id, w.key]))
  const got = new Set()
  items.forEach((it) => {
    const key = byId.get(it.id)
    const entry = key && cache.get(key)
    if (!entry) return
    got.add(it.id)
    settle(entry, key, base64ToBlob(it.data, it.mime))
  })

  const rest = wanted.filter(({ id }) => !got.has(id) && missing.includes(id))
  await Promise.all(rest.map(async ({ id, key }) => {
    const entry = cache.get(key)
    if (!entry) return
    try {
      settle(entry, key, await fetchSingle(code, scope, id))
    } catch {
      forget(key, entry) // not cached, so the next mount tries again
      notify(key, null)
    }
  }))
  // Anything neither returned nor reported missing (a failed request that left
  // `missing` empty) is released the same way.
  wanted.forEach(({ key }) => {
    const entry = cache.get(key)
    if (entry && entry.state === 'loading') {
      forget(key, entry)
      notify(key, null)
    }
  })
}

function pump() {
  while (inFlight < MAX_BATCHES_IN_FLIGHT && queue.length) {
    const batch = queue.shift()
    inFlight += 1
    runBatch(batch)
      .catch(() => {})
      .finally(() => {
        inFlight -= 1
        pump()
      })
  }
}

function flush(group) {
  pending.delete(group.groupKey)
  const ids = [...group.ids].map(([id, key]) => ({ id, key }))
  chunk(ids, ARCHIVE_BATCH_MAX).forEach((part) => {
    queue.push({ code: group.code, scope: group.scope, ids: part })
  })
  pump()
}

function request(code, scope, id, key) {
  const groupKey = scopeKey(code, scope)
  let group = pending.get(groupKey)
  if (!group) {
    group = { groupKey, code, scope, ids: new Map(), timer: null }
    pending.set(groupKey, group)
  }
  group.ids.set(id, key)
  if (!group.timer) group.timer = setTimeout(() => flush(group), BATCH_DELAY_MS)
}

function acquire(code, scope, id, key) {
  let entry = cache.get(key)
  if (entry) {
    entry.refs += 1
    if (entry.url) { // touch: a still-visible tile outlives a scrolled-past one
      cache.delete(key)
      cache.set(key, entry)
    }
    return entry
  }
  entry = { refs: 1, url: null, state: 'queued' }
  cache.set(key, entry)
  request(code, scope, id, key)
  return entry
}

function release(key, entry) {
  entry.refs -= 1
  // Wanted by nobody and never started: forget it so a later mount re-requests.
  if (entry.refs <= 0 && entry.state === 'queued') forget(key, entry)
}

/**
 * The preview URL for one frame of one camera's day, or null until it arrives.
 * `scope` is `{ date, verdict, slot }`. `enabled` defers the fetch (a tile not
 * yet near the viewport) without conditionally calling the hook.
 */
export default function useArchiveThumb(code, scope, id, enabled = true) {
  const key = enabled && code && id ? thumbKey(code, scope, id) : null
  const [state, setState] = useState({ key, url: key ? cache.get(key)?.url ?? null : null })

  // Read the cache as soon as the key changes, not after the effect below.
  if (state.key !== key) setState({ key, url: key ? cache.get(key)?.url ?? null : null })

  useEffect(() => {
    if (!key) return undefined
    const entry = acquire(code, scope, id, key)
    if (entry.url) setState({ key, url: entry.url })
    const fn = (url) => setState({ key, url })
    if (!listeners.has(key)) listeners.set(key, new Set())
    listeners.get(key).add(fn)
    return () => {
      listeners.get(key)?.delete(fn)
      if (!listeners.get(key)?.size) listeners.delete(key)
      release(key, entry)
    }
    // `scope` is fully encoded in `key`; depending on it would re-run on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return state.key === key ? state.url : null
}
