/**
 * stationBoard - what the Live Stations board shows for each camera of a scene.
 *
 * One card per camera object, in natural order of device code (label when unlinked). A camera whose device is offline (or
 * missing) never shows a verdict: a stale PASS would read as live. Pure (relative imports
 * only): exercised by `node --test`.
 */
import { ageLabel } from './stationFigures.js'

const NONE = { kind: 'none', defect: null, serial: null }

export function boardCards(scene, byCode) {
  const cameras = (scene?.objects ?? []).filter((o) => o.type === 'camera')
  return cameras
    .map((o) => {
      const code = o.device_code || null
      const device = (code && byCode.get(code)) || null
      const state = !device ? 'unlinked' : device.online ? 'live' : 'offline'
      return { id: o.id, label: o.label ?? o.id, code, folder: o.options?.imageFolder || null, obj: o, device, state }
    })
    .sort((a, b) => String(a.code ?? a.label).localeCompare(String(b.code ?? b.label), 'en', { numeric: true }))
}

/** The verdict block: PASS/FAIL with serial (and the defect class on a failure), or nothing. */
export function verdictFor(card, figures) {
  if (card.state !== 'live') return NONE
  const kind = figures?.verdict === 'pass' || figures?.verdict === 'fail' ? figures.verdict : 'none'
  if (kind === 'none') return NONE
  return {
    kind,
    defect: kind === 'fail' ? card.device?.last_defect_class || null : null,
    serial: card.device?.last_serial_number ?? null,
  }
}

export function offlineText(device, now) {
  if (!device) return 'Not linked to a device'
  const seen = Date.parse(device.last_seen_at)
  return Number.isFinite(seen) ? `Offline · last seen ${ageLabel(seen, now)}` : 'Offline · never seen'
}
