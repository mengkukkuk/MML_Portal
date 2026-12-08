import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import ZoomInIcon from '@mui/icons-material/ZoomIn'
import { archiveSlotKey } from '@/api/archiveScope'
import { fetchArchiveFrames } from '@/api/cameraArchive'
import CameraLightbox from '../CameraLightbox'
import { clockTime } from '../CameraRail'
import { flattenPages, progressLabel } from './archiveModel'
import useArchiveThumb from './useArchiveThumbs'
import styles from './PreviousImagesPage.module.css'

const T = {
  loading: 'กำลังโหลด…',
  empty: 'ไม่มีภาพในหมวดนี้',
  error: 'โหลดรายการภาพไม่สำเร็จ',
  loadingMore: 'กำลังโหลดภาพเพิ่ม…',
  loadMore: 'โหลดภาพเพิ่ม',
  view: 'ดูขนาดจริง',
  count: 'ภาพ',
  endOfDay: 'ครบทุกภาพของวันนี้แล้ว',
}

/**
 * One shared IntersectionObserver for every tile. A busy day puts thousands of
 * tiles in the DOM; an observer per tile would be thousands of observers.
 * `rootMargin` makes a tile count as "near" a screen or so before it is seen, so
 * its preview is usually there by the time it scrolls into view.
 */
const NEAR_MARGIN = '900px 0px'
const watchers = new Map() // element -> callback(isNear)
const observers = new Map() // scroll container -> IntersectionObserver

/**
 * The element that actually scrolls. An observer with no explicit root measures
 * against the viewport but is still clipped by every scrolling ancestor, and
 * `rootMargin` does not widen that clip — so inside the app shell's scrolling
 * <main> the look-ahead margin would silently do nothing. Naming the scroller as
 * the root makes the margin real.
 */
function scrollParent(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if (overflowY === 'auto' || overflowY === 'scroll') return p
  }
  return null // the document itself scrolls
}

function observerFor(root, onEntries, margin) {
  const key = `${margin}`
  let perRoot = observers.get(root)
  if (!perRoot) { perRoot = new Map(); observers.set(root, perRoot) }
  if (!perRoot.has(key)) perRoot.set(key, new IntersectionObserver(onEntries, { root, rootMargin: margin }))
  return perRoot.get(key)
}

function watch(el, onChange) {
  const root = scrollParent(el)
  const io = observerFor(root, (entries) => {
    entries.forEach((e) => watchers.get(e.target)?.(e.isIntersecting))
  }, NEAR_MARGIN)
  watchers.set(el, onChange)
  io.observe(el)
  return () => {
    watchers.delete(el)
    io.unobserve(el)
  }
}

/**
 * True while the element is within a screen of the viewport — and false again
 * once it is far away, so a tile scrolled past stops holding its preview and the
 * bounded cache can reuse the space.
 */
function useNear() {
  const ref = useRef(null)
  const [near, setNear] = useState(false)
  useEffect(() => (ref.current ? watch(ref.current, setNear) : undefined), [])
  return [ref, near]
}

function Tile({ code, scope, frame, tone, onOpen }) {
  const [ref, near] = useNear()
  const url = useArchiveThumb(code, scope, frame.id, near)

  return (
    <figure className={styles.tile}>
      <div
        ref={ref}
        className={`${styles.tileImg} ${tone === 'ok' ? styles.tileImgOk : ''}`}
        role={url ? 'button' : undefined}
        tabIndex={url ? 0 : undefined}
        aria-label={url ? T.view : undefined}
        onClick={url ? onOpen : undefined}
        onKeyDown={url ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } } : undefined}
      >
        {url ? (
          <>
            <img src={url} alt="" draggable={false} />
            <ZoomInIcon className={styles.tileZoom} aria-hidden="true" fontSize="small" />
          </>
        ) : (
          <span className={styles.tileWait}>{tone === 'ok' ? 'OK' : 'NG'}</span>
        )}
      </div>
      <figcaption>{clockTime(frame.captured_at)}</figcaption>
    </figure>
  )
}

/**
 * The frames of one camera's day, newest first, loaded a page at a time as the
 * operator scrolls. Only a placeholder is rendered for tiles far from the
 * viewport, and their previews are fetched in batches (see useArchiveThumbs).
 */
export default function ArchiveGrid({ code, scope, label }) {
  const [lightboxIndex, setLightboxIndex] = useState(null)
  const sentinelRef = useRef(null)

  const scopeId = `${code}|${scope.date}|${scope.verdict}|${scope.slot ?? ''}`
  const {
    data, isPending, isError, hasNextPage, isFetchingNextPage, fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ['camera-archive-frames', scopeId],
    queryFn: ({ pageParam, signal }) => fetchArchiveFrames(code, scope, { offset: pageParam, signal }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset ?? undefined,
    // Previous days do not change; today's folder may, so allow a refresh on
    // return to the tab but never poll.
    staleTime: 60_000,
  })

  const frames = useMemo(() => flattenPages(data?.pages), [data])
  const total = data?.pages?.[0]?.total ?? 0

  // A different camera/day/verdict/slot is a different list: close any open frame.
  useEffect(() => { setLightboxIndex(null) }, [scopeId])

  const more = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  // Load the next page when the end of the grid comes within a screen.
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) more()
    }, { root: scrollParent(el), rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [more, frames.length])

  // Paging inside the lightbox must be able to run past the loaded frames.
  useEffect(() => {
    if (lightboxIndex != null && lightboxIndex >= frames.length - 3) more()
  }, [lightboxIndex, frames.length, more])

  if (isPending) return <p className={styles.quiet}>{T.loading}</p>
  if (isError) return <p className={styles.quiet} role="alert">{T.error}</p>
  if (!frames.length) return <p className={styles.quiet}>{T.empty}</p>

  return (
    <div className={styles.gridWrap}>
      <p className={styles.progress} aria-live="polite">
        {progressLabel(frames.length, total)}
        {' '}
        {T.count}
      </p>
      <div className={styles.grid}>
        {frames.map((f, i) => (
          <Tile
            key={f.id}
            code={code}
            scope={scope}
            frame={f}
            tone={scope.verdict}
            onOpen={() => setLightboxIndex(i)}
          />
        ))}
      </div>
      <div ref={sentinelRef} className={styles.sentinel}>
        {hasNextPage ? (
          <button type="button" className={styles.moreBtn} onClick={more} disabled={isFetchingNextPage}>
            {isFetchingNextPage ? T.loadingMore : T.loadMore}
          </button>
        ) : (
          <span className={styles.quiet}>{T.endOfDay}</span>
        )}
      </div>

      {lightboxIndex != null && frames[lightboxIndex] && (
        <CameraLightbox
          cameraCode={code}
          slot={archiveSlotKey(scope)}
          frames={frames}
          index={lightboxIndex}
          label={label}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </div>
  )
}

