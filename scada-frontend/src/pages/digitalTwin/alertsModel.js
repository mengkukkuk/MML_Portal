/**
 * alertsModel - the rows of the Alerts page mock, and where "Inspect 3D" goes.
 * Pure (relative imports only): exercised by `node --test`.
 */
import { ageLabel } from './stationFigures.js'
import { twinPath } from './twinLinks.js'

const LEVELS = { warning: 'Warning', critical: 'Critical' }
const STATUS = { active: 'Active', acknowledged: 'Acknowledged' }
const DEVICE = { online: 'Online', offline: 'Offline' }

/** Newest first; an unknown level reads as a warning so a row is never left unclassified. */
export function alertRows(list, now) {
  return [...list]
    .map((a) => {
      const at = Date.parse(a.at)
      const level = a.level in LEVELS ? a.level : 'warning'
      return {
        ...a,
        level,
        levelLabel: LEVELS[level],
        statusLabel: STATUS[a.status] ?? 'Active',
        deviceLabel: DEVICE[a.device] ?? 'Unknown',
        timeLabel: new Date(at).toLocaleTimeString('en-US'),
        agoLabel: ageLabel(at, now),
        _at: at,
      }
    })
    .sort((a, b) => b._at - a._at)
}

/** "Inspect 3D": the 3D line of the open scene, with the station named (the 3D page does not act on it yet). */
export function inspectTarget(row, layoutId, lineCode) {
  const base = twinPath('line', layoutId, lineCode)
  return `${base}${base.includes('?') ? '&' : '?'}station=${encodeURIComponent(row.station)}`
}
