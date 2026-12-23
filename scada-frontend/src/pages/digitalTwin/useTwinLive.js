import { useEffect, useMemo, useState } from 'react'
import { resolveSignal, signalFor } from './signals'
import { beaconTone } from './status'
import { divertedSplitters, resolveSpeed } from './speed'
import useTwinReadings from './useTwinReadings'

/**
 * Everything the scene draws from live data: each belt/product's resolved speed
 * and each machine/camera's beacon tone. `now` ticks once a second so a reading that
 * stops arriving is marked as retained or unavailable between polls.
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
  const diverts = useMemo(() => divertedSplitters(scene, readings), [scene, readings])
  const signals = useMemo(() => {
    const out = new Map()
    for (const o of scene?.objects ?? []) {
      if (signalFor(o)) out.set(o.id, resolveSignal(o.options, readings, now))
    }
    return out
  }, [scene, readings, now])
  const tones = useMemo(() => {
    const out = new Map()
    for (const o of scene?.objects ?? []) {
      out.set(o.id, beaconTone(o, { device: byCode.get(o.device_code), readings, now, staleMs }))
    }
    return out
  }, [scene, byCode, readings, now, staleMs])

  return { speeds, diverts, tones, signals, readings, byCode, error, now, staleMs }
}
