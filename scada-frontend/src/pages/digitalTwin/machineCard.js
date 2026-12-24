/**
 * The machine card: which machines can have one, what its settings ask the server
 * for, and how the rows that come back become the card and its batch history.
 *
 * Imports are relative: exercised by `node --test`.
 */
import { signalFor } from './signals.js'

/** [settings key, label on the card, column names to fill in when the table has them]. */
export const CARD_FIELDS = [
  ['product', 'Product name', ['product_name', 'sku_name', 'sku']],
  ['size', 'Size', ['product_size', 'size']],
  ['container', 'Container', ['product_con', 'container']],
  ['batch', 'Batch ID', ['bath_id', 'batch_id']],
  ['counter', 'Counter', ['counter', 'count_total', 'count01']],
]

/** Signals and displays are machines to the scene, but they make nothing. */
export const canMachineCard = (obj) => obj?.type === 'machine' && !signalFor(obj)

/** A machine's card settings, or null when it has no card switched on. */
export function machineCard(obj) {
  const cfg = obj?.options?.machineCard
  if (!canMachineCard(obj) || cfg?.enabled !== true) return null
  return { ...cfg, cols: cfg.cols ?? {} }
}

/** Columns a separate history table can be asked for. */
export const HISTORY_FIELDS = CARD_FIELDS.filter(([key]) => ['batch', 'counter', 'product'].includes(key))

/**
 * Where the batch history is read from: its own table when one is set, else the
 * card's. Connection and filter are the card's either way.
 */
export function historyFeed({ source, cols = {}, history }) {
  if (!history?.table) return { source, cols }
  return { source: { ...source, table: history.table, ts_col: history.ts_col }, cols: history.cols ?? {} }
}

export function cardColumns({ source, cols = {} }) {
  return [...new Set([source?.ts_col, ...CARD_FIELDS.map(([key]) => cols[key])].filter(Boolean))]
}

export function cardProblem({ source, cols = {} }) {
  if (!source?.table || !source?.ts_col) return 'Choose a table and timestamp column.'
  if (!CARD_FIELDS.some(([key]) => cols[key])) return 'Choose at least one column.'
  return ''
}

export function guessColumns(names) {
  return Object.fromEntries(CARD_FIELDS.flatMap(([key, , candidates]) => {
    const found = candidates.find((c) => names.includes(c))
    return found ? [[key, found]] : []
  }))
}

/** The text to show for one column of a row, or null when there is nothing to show. */
export function cardValue(row, column) {
  const value = column ? row?.[column] : null
  if (value == null) return null
  const text = String(value).trim()
  return text || null
}

const time = (row, column) => Date.parse(row?.[column]) || 0

const newestFirst = (rows, cfg) => [...(rows ?? [])].sort((a, b) => time(b, cfg.source.ts_col) - time(a, cfg.source.ts_col))

export function latestRow(rows, cfg) {
  return newestFirst(rows, cfg)[0] ?? null
}

/** One entry per batch ID, holding that batch's newest values. */
export function batchHistory(rows, cfg) {
  const { cols, source } = cfg
  const seen = new Set()
  return newestFirst(rows, cfg).flatMap((row, i) => {
    const batch = cardValue(row, cols.batch)
    if (batch != null) {
      if (seen.has(batch)) return []
      seen.add(batch)
    }
    return [{
      key: batch != null ? `batch:${batch}` : `row:${i}`,
      batch,
      product: cardValue(row, cols.product),
      counter: cardValue(row, cols.counter),
      at: cardValue(row, source.ts_col),
    }]
  })
}
