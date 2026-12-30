/**
 * stationBoard - the live state of one camera card, on the Live stations page and in its full view.
 *
 * What an offline device last said (a PASS, its counters) would read as live, so it is left out. A
 * column bound to the camera speaks for itself while it is fresh, with or without a device.
 * Pure (relative imports only): exercised by `node --test`.
 */
import { translate } from '../../i18n/translate.js'
import { ageLabel, stationFigures } from './stationFigures.js'

const english = (text, params) => translate('en', text, params)
const NONE = { kind: 'none', defect: null, serial: null }

/**
 * The camera with its device and state: 'live' | 'offline' | 'unlinked' | 'unknown'.
 * `byCode` is null while the device list cannot be read: then nothing is known about a device.
 */
export function withDevice(card, byCode) {
  const device = (card.code && byCode?.get(card.code)) || null
  let state = 'unlinked'
  if (card.code && !byCode) state = 'unknown'
  else if (device) state = device.online ? 'live' : 'offline'
  return { ...card, device, state }
}

/** The card's figures from what is live now: fresh bound columns, and the device while it is online. */
export const liveFigures = (card, { readings, now, staleMs }) => stationFigures(card.obj, {
  device: card.state === 'live' ? card.device : null, readings, now, staleMs,
})

/** The verdict block: PASS/FAIL, with what an online device says about the part (its serial, the defect). */
export function verdictFor(card, figures) {
  const kind = figures?.verdict
  if (kind !== 'pass' && kind !== 'fail') return NONE
  const device = card.state === 'live' ? card.device : null
  return {
    kind,
    defect: kind === 'fail' ? device?.last_defect_class || null : null,
    serial: device?.last_serial_number ?? null,
  }
}

/** Why a card that is not live is not. */
export function offlineText({ state, device }, now, t = english) {
  if (state === 'unknown') return t('The device status could not be read.')
  if (!device) return t('Not linked to a device')
  const seen = Date.parse(device.last_seen_at)
  return Number.isFinite(seen) ? t('Offline · last seen {age}', { age: ageLabel(seen, now, t) }) : t('Offline · never seen')
}
