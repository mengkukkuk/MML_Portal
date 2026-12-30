import { useEffect, useMemo, useState } from 'react'
import { untilTick } from './stationWall'
import useTwinReadings from './useTwinReadings'

export const WALL_POLL_MS = 2000
/** Every card polls on the same tick, so their reads leave together as one request. */
export const onTick = () => untilTick(WALL_POLL_MS)

const FIGURES = ['statusBinding', 'passBinding', 'failBinding', 'cycleBinding']

/**
 * The live data of one camera outside its scene: `{ readings, now, staleMs }`. Reads only the columns
 * behind its figures; one that has not reported for three polls is stale.
 */
export default function useStationLive(obj, enabled = true) {
  const scene = useMemo(() => ({
    objects: [{ options: Object.fromEntries(FIGURES.map((k) => [k, obj.options?.[k]])) }],
  }), [obj])
  const { readings } = useTwinReadings({ scene, intervalMs: onTick, enabled })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return undefined
    const tick = () => setNow(Date.now())
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [enabled])
  return { readings, now, staleMs: WALL_POLL_MS * 3 }
}
