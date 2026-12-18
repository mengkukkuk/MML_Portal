import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchImageBlobUrl, fetchLatestFrame } from '@/api/digitalTwin'

/**
 * The newest picture of one camera folder, kept current.
 *
 * Every `intervalMs` the folder is asked for its newest frame (a few hundred bytes).
 * The picture itself is downloaded only when that frame changed - a new file, or the
 * same file rewritten (its modified time moves) - and the old one stays on screen until
 * the new one has arrived, so the panel never flashes empty between pictures.
 *
 * status: 'idle' (no folder) | 'loading' | 'ready' | 'empty' | 'error'
 */
export default function useStationImage({ folder, enabled = true, intervalMs = 2000 }) {
  const query = useQuery({
    queryKey: ['twin-frame', folder],
    queryFn: () => fetchLatestFrame(folder),
    enabled: enabled && !!folder,
    refetchInterval: intervalMs,
    retry: false,
    // Keep the last answer between polls, but never show another folder's picture.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === folder ? prev : undefined),
  })
  const frame = query.data?.frame ?? null
  const frameKey = frame ? `${frame.day}/${frame.name}/${frame.mtime_ns}` : null

  const [src, setSrc] = useState(null)
  const [imageFailed, setImageFailed] = useState(false)
  const current = useRef(null)

  useEffect(() => {
    if (!frame) {
      setSrc(null)
      return undefined
    }
    let cancelled = false
    fetchImageBlobUrl(frame.url).then((url) => {
      if (cancelled) { URL.revokeObjectURL(url); return }
      const previous = current.current
      current.current = url
      setSrc(url)
      setImageFailed(false)
      // The old <img> may still be painting for a frame or two.
      if (previous) setTimeout(() => URL.revokeObjectURL(previous), 2000)
    }).catch(() => { if (!cancelled) setImageFailed(true) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey])

  useEffect(() => () => { if (current.current) URL.revokeObjectURL(current.current) }, [])

  let status = 'ready'
  if (!folder) status = 'idle'
  else if (query.isError || imageFailed) status = 'error'
  else if (query.isPending) status = 'loading'
  else if (!frame) status = 'empty'
  else if (!src) status = 'loading'
  return { frame, src: frame ? src : null, status, folderMissing: query.data?.folderMissing ?? false }
}
