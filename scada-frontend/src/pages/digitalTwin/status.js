/**
 * status — which colour a machine's or camera's beacon shows.
 *
 * Tones: 'ok' green, 'crit' red, 'warn' amber (its data is missing), 'idle' grey
 * (offline or nothing reported yet), 'none' no beacon at all.
 * Relative imports only: exercised by `node --test`.
 */
import { bindingKey } from './speed.js'

export function beaconTone(obj, { device, readings, now, staleMs }) {
  if (obj.type !== 'machine' && obj.type !== 'camera') return 'none'

  const sb = obj.options?.statusBinding
  if (sb) {
    const r = readings.get(bindingKey(sb))
    if (!r || !Number.isFinite(r.value) || !Number.isFinite(r.ts) || now - r.ts > staleMs) return 'warn'
    return r.value > 0 ? 'ok' : 'crit'
  }

  if (!obj.device_code) return 'none'
  if (!device || !device.online) return 'idle'
  if (obj.type === 'camera') {
    if (device.last_ok === true) return 'ok'
    if (device.last_ok === false) return 'crit'
    return 'idle'
  }
  return 'ok'
}
