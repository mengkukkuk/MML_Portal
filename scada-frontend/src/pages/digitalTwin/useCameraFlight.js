import { useCallback, useEffect, useRef } from 'react'
import { poseBetween, readPose, writePose } from './viewCamera'

const FLIGHT_MS = 380

/**
 * Moves the scene camera smoothly. `fly(change)` takes the pose the camera is at, or is already
 * on its way to, and returns the one to go to; so quick taps on a control add up.
 * One flight at a time: the bar and the compass share it, and any drag, pinch or wheel takes over.
 */
export default function useCameraFlight(controls, locked) {
  const frame = useRef(0)
  const goal = useRef(null)

  useEffect(() => {
    if (!controls) return undefined
    const cancel = () => { cancelAnimationFrame(frame.current); goal.current = null }
    controls.addEventListener('start', cancel)
    return () => { cancel(); controls.removeEventListener('start', cancel) }
  }, [controls, locked])

  return useCallback((change) => {
    if (!controls?.enabled) return
    cancelAnimationFrame(frame.current)
    const from = readPose(controls)
    const to = change(goal.current ?? from)
    goal.current = to
    const begin = performance.now()
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const step = (now) => {
      if (!controls.enabled) { goal.current = null; return }
      const progress = still ? 1 : Math.min(1, Math.max(0, (now - begin) / FLIGHT_MS))
      writePose(controls, poseBetween(from, to, progress))
      if (progress < 1) frame.current = requestAnimationFrame(step)
      else goal.current = null
    }
    step(begin)
  }, [controls])
}
