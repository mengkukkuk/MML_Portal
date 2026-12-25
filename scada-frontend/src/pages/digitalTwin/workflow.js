/**
 * workflow — which objects take part in the machine → product → belt workflow, and
 * what a machine's table rows say it has just produced.
 *
 * Pure. Relative imports only: this runs under `node --test`, which cannot resolve `@/`.
 */
import { signalFor } from './signals.js'
import { beltEntry, beltOffset, lengthAlongBelt } from './twinDoc.js'
import { verdict } from './verdict.js'
import { isJoined, network, routeFrom } from './beltLinks.js'
import { shapeOf } from './beltPath.js'
import { typedProduct } from './productTypes.js'
import { cardCounter, machineCard } from './machineCard.js'

export const RULES = ['count', 'row', 'trigger']
export const ROW_LIMIT = 50
export const MAX_COLS = 8 // the server's cap for one /schema/rows read
export const MAX_TAGS = 4
export const MAX_KEY_COLS = 2
export const MAX_BURST = 20
export const GAP_MS = 10000
export const DEFAULT_STALE_S = 30
const MAX_TAG_CHARS = 14
// Tagged products come out further apart than their own length, so tags can be read.
const TAGGED_SPACE_M = 1.2

export const canWorkflow = (obj) => obj?.type === 'product' || (obj?.type === 'machine' && !signalFor(obj))

export const isTemplate = (obj) => obj?.type === 'product' && obj.options?.workflow?.enabled === true

/**
 * With several products the Machine card does the counting: its counter replaces the
 * table settings saved here, whose columns belong to another table. Never saved.
 */
function countedByCard(obj) {
  const counter = cardCounter(machineCard(obj))
  return {
    rule: 'count', source: counter?.source, valueCol: counter?.col,
    keyCols: counter?.batch ? [counter.batch] : [], tags: [], resultCol: undefined,
  }
}

/** A machine's workflow settings with defaults filled in, or null when it has none. */
export function machineWorkflow(obj) {
  const cfg = obj?.options?.workflow
  if (obj?.type !== 'machine' || !canWorkflow(obj) || cfg?.enabled !== true) return null
  const wf = {
    ...cfg,
    rule: RULES.includes(cfg.rule) ? cfg.rule : 'count',
    keyCols: cfg.keyCols ?? [],
    tags: cfg.tags ?? [],
    staleSeconds: cfg.staleSeconds ?? DEFAULT_STALE_S,
  }
  return cfg.multi ? { ...wf, ...countedByCard(obj) } : wf
}

/** The distinct columns one read of the machine's table has to fetch. */
export function sourceColumns({ source, rule = 'count', valueCol, keyCols = [], tags = [], resultCol }) {
  return [...new Set([
    source?.ts_col,
    rule !== 'row' && valueCol,
    ...(rule === 'count' ? keyCols : []),
    ...tags.map((t) => t.col),
    resultCol,
  ].filter(Boolean))]
}

/** Why this machine cannot release anything yet, or '' when it can. */
export function workflowProblem(wf, scene) {
  const find = (id) => scene.objects.find((o) => o.id === id)
  if (!wf.multi && !isTemplate(find(wf.productId))) return 'Choose a product.'
  if (find(wf.conveyorId)?.type !== 'conveyor') return 'Choose a conveyor.'
  const readable = !!(wf.source?.table && wf.source?.ts_col)
  if (wf.multi) {
    if (!readable || !wf.valueCol) return 'Set up the counter on the Machine card.'
    if (!wf.typeSource?.table || !wf.typeSource?.ts_col || !wf.typeCol) return 'Choose the product name column.'
  } else {
    if (!readable) return 'Choose a table and timestamp column.'
    if (wf.rule !== 'row' && !wf.valueCol) {
      return wf.rule === 'trigger' ? 'Choose the on/off column.' : 'Choose the count column.'
    }
  }
  if (sourceColumns(wf).length > MAX_COLS) return `Use at most ${MAX_COLS} different columns.`
  return ''
}

/** A timestamp as sortable microseconds: Date.parse alone drops everything past ms. */
function timeKey(ts) {
  if (typeof ts !== 'string') return null
  const fraction = /\.(\d+)/.exec(ts)
  const ms = Date.parse(fraction ? ts.replace(fraction[0], '') : ts)
  if (!Number.isFinite(ms)) return null
  return ms * 1000 + (fraction ? Number(fraction[1].padEnd(6, '0').slice(0, 6)) : 0)
}

// Postgres numeric columns arrive as text.
function toNumber(v) {
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function isOn(v) {
  if (typeof v === 'string' && ['true', 'on'].includes(v.trim().toLowerCase())) return true
  const n = toNumber(v)
  return n !== null && n !== 0
}

/**
 * What `rows` (newest first) report that `state` has not seen. `state` null is the
 * baseline: it records where the table stands and releases nothing.
 * Returns `{state, releases}`; releases are oldest first, at most MAX_BURST.
 */
export function detectReleases(wf, state, rows) {
  const { rule = 'count', valueCol, keyCols = [], tags = [], resultCol } = wf
  const usable = rows
    .map((row) => ({ row, t: timeKey(row[wf.source.ts_col]) }))
    .filter((x) => x.t !== null)
  const next = {
    newest: Math.max(state?.newest ?? -Infinity, ...usable.map((x) => x.t)),
    seen: {},
    counts: { ...state?.counts },
    on: state?.on,
    // The first read did not hold the whole table, so an unseen identity may be an old row.
    full: state ? state.full : rows.length >= ROW_LIMIT,
  }
  const found = [] // { row, t, n }

  if (rule === 'row') {
    const columns = sourceColumns(wf)
    const signature = (row) => JSON.stringify(columns.map((c) => row[c]))
    for (const x of usable) next.seen[signature(x.row)] = (next.seen[signature(x.row)] ?? 0) + 1
    if (state) {
      const left = { ...state.seen }
      for (const x of usable) {
        if (x.t < state.newest) continue
        const key = signature(x.row)
        if (left[key] > 0) left[key] -= 1
        else found.push({ ...x, n: 1 })
      }
    }
  } else if (rule === 'trigger') {
    const top = usable[0]
    if (top && top.row[valueCol] != null) {
      next.on = isOn(top.row[valueCol])
      if (state?.on === false && next.on) found.push({ ...top, n: 1 })
    }
  } else {
    const done = new Set()
    for (const x of keyCols.length ? usable : usable.slice(0, 1)) {
      const identity = JSON.stringify(keyCols.map((c) => x.row[c]))
      if (done.has(identity)) continue
      done.add(identity)
      const value = toNumber(x.row[valueCol])
      if (value === null) continue
      let n = 0
      if (identity in next.counts) n = Math.floor(value - next.counts[identity])
      else if (state && x.t >= state.newest) n = state.full ? Math.min(1, Math.floor(value)) : Math.floor(value)
      next.counts[identity] = value
      if (n > 0) found.push({ ...x, n })
    }
  }

  const releases = []
  for (const { row, n } of found.sort((a, b) => a.t - b.t)) {
    const take = Math.min(n, MAX_BURST - releases.length)
    // Under the count rule each product is one step of the count, ending where the row now stands.
    const first = rule === 'count' ? Math.floor(toNumber(row[valueCol])) - take + 1 : null
    const counted = (col) => first !== null && col === valueCol
    for (let i = 0; i < take; i += 1) {
      const read = (col) => (counted(col) ? first + i : row[col] ?? null)
      releases.push({
        tags: tags.map((t) => ({ label: t.label, value: read(t.col), ...(counted(t.col) && { piece: true }) })),
        result: resultCol ? read(resultCol) : null,
        ...(counted(resultCol) && { numberedResult: true }),
      })
    }
  }
  return { state: next, releases }
}

/** What a machine's baseline rests on: change any of it and counting starts again. The mapping is not part of it. */
export function baselineKey(wf, selectionKey) {
  return JSON.stringify([wf.source, wf.rule, wf.valueCol, wf.keyCols, wf.tags, wf.resultCol, selectionKey, wf.multi === true])
}

/** The releases of one read as things to put on the belt, each with the product it is drawn from. */
export function launchItems({ scene, machine, wf, releases, models, turns, diverts }) {
  const single = wf.multi ? null : scene.objects.find((o) => o.id === wf.productId)
  const belt = scene.objects.find((o) => o.id === wf.conveyorId)
  const [x, , z] = machine.position
  const tagged = wf.tags.length > 0 || !!wf.resultCol
  return releases.map((release) => {
    const { template, mapped } = single ? { template: single } : typedProduct(wf, release.productType, models)
    const along = lengthAlongBelt(template)
    const at = beltEntry(belt, [x, z], template.size[1])
    return {
      ...release,
      ...(!single && { mapped }),
      machineId: machine.id,
      machineVariant: machine.options.variant,
      conveyorId: belt.id,
      template,
      len: tagged ? Math.max(along, TAGGED_SPACE_M) : along,
      entry: at.s,
      // A splitter picks the lane by its own rule, however the product reached it.
      route: shapeOf(belt) === 'splitter' ? routeFrom(network(scene), belt, 'in', release, turns, diverts) : at.route,
    }
  })
}

/**
 * One poll of one machine. `entry` is what the last call returned (null at first).
 * With several products every release is the one running now, `name`.
 * A read made before the view opened is ignored; a new `key`, a different connection
 * answering (`switched`) or a gap longer than GAP_MS starts again from a silent baseline.
 */
export function feedWorkflow(entry, wf, { rows, name, readAt, mountedAt, key, sourceId = null }) {
  if (!rows || readAt < mountedAt || entry?.readAt === readAt) return { entry, releases: [], switched: false }
  // The header selection lives on the server, so it can change without this tab knowing.
  const switched = !!entry && entry.sourceId !== sourceId
  const fresh = !entry || switched || entry.key !== key || readAt - entry.readAt > GAP_MS
  const { state, releases } = detectReleases(wf, fresh ? null : entry.state, rows)
  const named = wf.multi ? releases.map((r) => ({ ...r, productType: name ?? '' })) : releases
  return { entry: { key, sourceId, readAt, state }, releases: named, switched }
}

export function tagText(value) {
  if (value == null || value === '') return '–'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const text = String(value)
  return text.length > MAX_TAG_CHARS ? `${text.slice(0, MAX_TAG_CHARS - 1)}…` : text
}

/** The tag lines a card has room for. A small card keeps one: the product's number if it has one. */
export function tagLines(tags, compact, numberedResult) {
  if (!compact) return tags
  const piece = tags.find((t) => t.piece)
  if (piece) return [piece]
  return numberedResult ? [] : tags.slice(0, 1) // no line: the stripe shows the number
}

/** `numbered` values are a product's own count, so 1 and 0 do not mean pass and fail. */
export function resultStripe(value, numbered = false) {
  if (value == null || value === '') return null
  if (numbered) return { kind: 'other', text: tagText(value) }
  const kind = verdict(value)
  return kind ? { kind, text: kind.toUpperCase() } : { kind: 'other', text: tagText(value) }
}

/** The pill under a workflow machine's name. `rows` is undefined while first loading. */
export function machineNote({ failed, rows, lastReleaseAt, mountedAt, now, staleSeconds }) {
  if (failed || rows?.length === 0) return 'NO DATA'
  if (!rows) return ''
  return now - (lastReleaseAt ?? mountedAt) >= staleSeconds * 1000 ? 'STALE' : ''
}

/** True when a product put down at `point` would run off the belt almost at once. */
export function nearBeltEnd(scene, conveyorId, point, len, height = 0.3) {
  const belt = scene.objects.find((o) => o.id === conveyorId && o.type === 'conveyor')
  // A joined end carries the product on to the next belt.
  if (!belt || isJoined(network(scene), belt.id, 'out')) return false
  return shapeOf(belt) === 'straight' && belt.size[0] - beltOffset(belt, point, height) <= len
}
