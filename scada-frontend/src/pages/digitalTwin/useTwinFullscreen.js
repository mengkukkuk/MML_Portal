import { useCallback, useEffect, useState } from 'react'
import { twinPath } from './twinLinks'

const root = document.documentElement
const isFull = () => document.fullscreenElement === root

/**
 * Full screen for the twin's pages: `{ fullscreen, toggleFullscreen }`.
 *
 * The whole document goes full screen, not one element as on the Monitor. The browser leaves
 * full screen when its element unmounts, and here that would happen on every scene switch, on
 * Edit scene and on opening a sub-page. It also keeps dialogs, which open in <body>, visible.
 * The attribute lets DigitalTwin.module.css hide the app's sidebar meanwhile.
 */
export default function useTwinFullscreen() {
  const [fullscreen, setFullscreen] = useState(isFull)

  useEffect(() => {
    const sync = () => {
      root.toggleAttribute('data-twin-fullscreen', isFull())
      setFullscreen(isFull())
    }
    sync()
    document.addEventListener('fullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      // Another twin page stays full screen; the rest of the app needs its sidebar back.
      const { pathname } = window.location
      if (pathname === twinPath() || pathname.startsWith(`${twinPath()}/`)) return
      root.removeAttribute('data-twin-fullscreen')
      if (isFull()) document.exitFullscreen().catch(() => {})
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    const change = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()
    change.catch(() => {})
  }, [])

  return { fullscreen, toggleFullscreen }
}
