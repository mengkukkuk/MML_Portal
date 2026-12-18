import { useEffect, useMemo, useState } from 'react'
import { beaconTone } from './status'
import { resolveSpeed } from './speed'
import useTwinReadings from './useTwinReadings'

/**
 * Everything the scene draws from live data: each belt/product's resolved speed
 * and each machine/camera's beacon tone. `now` ticks once a second so a reading that
 * stops arriving turns to "no data" without waiting for the next poll to say so.
 * A reading is stale after three poll intervals.
 */
export default function useTwinLive({ scene, devices = [], intervalMs = 2000, enabled = true }) {
  const { readings, error } = useTwinReadings({ scene, intervalMs, enabled })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const staleMs = intervalMs * 3

  const byCode = useMemo(() => new Map(devices.map((d) => [d.code, d])), [devices])
  const speeds = useMemo(() => {
    const out = new Map()
    for (const o of scene?.objects ?? []) {
      if (o.type === 'conveyor' || o.type === 'product') out.set(o.id, resolveSpeed(o, scene, readings, now, staleMs))
    }
    return out
  }, [scene, readings, now, staleMs])
  const tones = useMemo(() => {
    const out = new Map()
    for (const o of scene?.objects ?? []) {
      out.set(o.id, beaconTone(o, { device: byCode.get(o.device_code), readings, now, staleMs }))
    }
    return out
  }, [scene, byCode, readings, now, staleMs])

  return { speeds, tones, readings, byCode, error, now, staleMs }
}
