/**
 * stationWall - what the Live stations page shows: every production line with the cameras and
 * machine cards of all its scenes, and the filter that narrows them.
 *
 * A scope is `{ filter, lineCode }`: the plant filter of plantTree (null, UNGROUPED or a group id),
 * and one line or null. A chosen line brings its branch along, so the lists above it agree.
 * Cards are keyed by scene and object, because two scenes may use the same object id.
 * Pure (relative imports only): exercised by `node --test`.
 */
import { machineCard } from './machineCard.js'
import { UNGROUPED, groupPath, plantTree, validFilter } from './plantTree.js'
import { normalizeScene } from './twinDoc.js'

const ALL = { filter: null, lineCode: null }
const LINE = 'line:'

const natural = (a, b) => String(a.code ?? a.label).localeCompare(String(b.code ?? b.label), 'en', { numeric: true })

const lineNodes = (nodes) => nodes.flatMap((n) => (n.kind === 'line' ? [n] : lineNodes(n.children)))

/** Every stored line in the scene picker's order, with its cards; scenes keep their order inside a line. */
export function wallLines(catalog) {
  const { groups, lines, scenes } = catalog
  return lineNodes(plantTree(catalog)).map((node) => {
    const line = lines.find((l) => l.id === node.id)
    const cameras = []
    const machines = []
    for (const scene of scenes.filter((s) => s.line_id === line.id)) {
      const cards = normalizeScene({ objects: scene.objects }).objects.map((obj) => ({
        key: `${scene.id}:${obj.id}`,
        layoutId: scene.id,
        lineCode: line.code,
        scene: scene.name,
        obj,
        label: obj.label || obj.id,
        code: obj.device_code || null,
      }))
      cameras.push(...cards.filter((c) => c.obj.type === 'camera')
        .map((c) => ({ ...c, folder: c.obj.options?.imageFolder || null })).sort(natural))
      machines.push(...cards.flatMap((c) => {
        const card = machineCard(c.obj)
        return card ? [{ ...c, card }] : []
      }).sort(natural))
    }
    const branchId = line.branch_id ?? null
    return { id: line.id, code: line.code, name: line.name, branchId, path: groupPath(groups, branchId).map((g) => g.name), cameras, machines }
  })
}

const scopeOfLine = (line) => ({ filter: line.branch_id ?? UNGROUPED, lineCode: line.code })

/** The scope named in the address. A plant or line that is gone shows all plants. */
export function parseShow(text, { groups, lines }) {
  if (!text) return ALL
  if (text.startsWith(LINE)) {
    const line = lines.find((l) => l.code === text.slice(LINE.length))
    return line ? scopeOfLine(line) : ALL
  }
  return { filter: validFilter(groups, text === UNGROUPED ? text : Number(text)), lineCode: null }
}

/** The address's text for a scope, or null for all plants. */
export const showParam = ({ filter, lineCode }) => (lineCode ? `${LINE}${lineCode}` : filter == null ? null : String(filter))

const under = (groups, branchId, filter) => {
  if (filter == null) return true
  if (filter === UNGROUPED) return branchId == null
  return groupPath(groups, branchId).some((g) => g.id === filter)
}

/** The lines the line list offers, named from the first level not chosen: "SRI / Line 4". */
export function lineOptions({ groups, lines }, filter) {
  const depth = groupPath(groups, filter).length
  return lines
    .filter((l) => under(groups, l.branch_id ?? null, filter))
    .map((l) => ({ code: l.code, name: [...groupPath(groups, l.branch_id).slice(depth).map((g) => g.name), l.name].join(' / ') }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

export function inScope(lines, groups, { filter, lineCode }) {
  return lines.filter((l) => (lineCode ? l.code === lineCode : under(groups, l.branchId, filter)))
}

/** The counts over the board. `byCode` null: which cameras are offline is not known. */
export function tally(lines, byCode) {
  const cameras = lines.flatMap((l) => l.cameras)
  return {
    lines: lines.length,
    cameras: cameras.length,
    offline: byCode ? cameras.filter((c) => byCode.has(c.code) && !byCode.get(c.code).online).length : null,
    machines: lines.reduce((n, l) => n + l.machines.length, 0),
  }
}

/** Milliseconds to the next shared tick, so every card polls at the same moment and shares one request. */
export const untilTick = (ms, now = Date.now()) => ms - (now % ms)
