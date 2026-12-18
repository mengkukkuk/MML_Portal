import { useEffect, useState } from 'react'
import { fetchImageBlobUrl } from '@/api/digitalTwin'

/**
 * A drawable URL for one image of the twin's folders, fetched through the API client
 * (an <img> cannot send the Bearer header) and released when it changes or unmounts.
 * The previous picture stays until the next arrives, so a grid never flashes empty.
 */
export default function useBlobUrl(url) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    if (!url) { setSrc(null); return undefined }
    let cancelled = false
    let made = null
    fetchImageBlobUrl(url).then((u) => {
      if (cancelled) { URL.revokeObjectURL(u); return }
      made = u
      setSrc(u)
    }).catch(() => {})
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made) }
  }, [url])
  return src
}
