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

/** The fields read together from the card's own table. The counter is set up on its own. */
export const DETAIL_FIELDS = CARD_FIELDS.filter(([key]) => key !== 'counter')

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

/** The counter's own read, or null on a card saved before it had one. */
export function counterFeed({ counter }) {
  return counter ? { source: counter.source, cols: { counter: counter.col } } : null
}

/**
 * The counter settings the dialog opens with. An older card takes them from
 * wherever it already had a counter, its history table first: that is the one
 * that counts.
 */
export function counterSetup(card) {
  if (card?.counter) return card.counter
  const { source, cols } = card ?? {}
  // Only an older card maps a counter here; without one it was left unconnected on purpose.
  if (!cols?.counter) return null
  const past = historySetup(card)
  if (past?.cols?.counter) return { source: past.source, col: past.cols.counter }
  return { source, col: cols.counter }
}

/**
 * The counter the card displays, which is the one a workflow machine releases on:
 * its own read, else the counter column of the product row. `batch` names a batch
 * column when the history reads that same table, so it holds a row per batch.
 */
export function cardCounter(card) {
  const own = card?.counter
  if (own) {
    const past = historySetup(card)
    const same = past?.source?.table === own.source?.table &&
      (past?.source?.datasource_id ?? null) === (own.source?.datasource_id ?? null)
    return { source: own.source, col: own.col, batch: (same && past.cols?.batch) || null }
  }
  const col = card?.cols?.counter
  return col && card.source ? { source: card.source, col, batch: null } : null
}

/** Where a product mapping starts: the table and column the card takes the product name from. */
export function cardNameSource(card) {
  return card?.source?.table && card.cols?.product ? { typeSource: card.source, typeCol: card.cols.product } : null
}

/**
 * The row filter to start a newly picked counter or history table with. It is
 * usually the same machine as the product details, so their filter wins when the
 * table has it.
 */
export function startingFilter({ filterCol, filterVal }, columns = []) {
  const found = [filterCol, 'pos', 'station'].find((c) => c && columns.includes(c)) ?? ''
  return { filterCol: found, filterVal: found && found === filterCol ? filterVal : '' }
}

/**
 * The history's own settings, or null when it follows the product details. An
 * older card named only a table, borrowing the product connection and filter.
 */
export function historySetup(card) {
  const { source, history } = card ?? {}
  if (history?.source) return history
  if (!history?.table) return null
  return { source: { ...source, table: history.table, ts_col: history.ts_col }, cols: history.cols ?? {} }
}

/** Where the batch history is read from: its own settings, else the product details'. */
export function historyFeed(card) {
  const own = historySetup(card)
  if (own) return { source: own.source, cols: own.cols ?? {} }
  const { source, cols = {}, counter } = card
  if (!counter) return { source, cols }
  // The counter column only means something here if it comes from this same table.
  const same = counter.source?.table === source?.table && counter.source?.datasource_id === source?.datasource_id
  const { counter: _, ...rest } = cols
  return { source, cols: same ? { ...rest, counter: counter.col } : rest }
}

export function cardColumns({ source, cols = {} }) {
  return [...new Set([source?.ts_col, ...CARD_FIELDS.map(([key]) => cols[key])].filter(Boolean))]
}

export function cardProblem({ source, cols = {} }) {
  if (!source?.table || !source?.ts_col) return 'Choose a table and timestamp column.'
  if (!CARD_FIELDS.some(([key]) => cols[key])) return 'Choose at least one column.'
  return ''
}

const readable = (read) => !!(read?.table && read.ts_col)

/**
 * What stops a whole card from being saved. A counter or a history with its own
 * connection is enough on its own; a history that still borrows the product
 * connection needs it.
 */
export function setupProblem({ source, cols = {}, history, counter }) {
  const own = !!(readable(counter?.source) && counter.col)
    || !!(readable(history?.source) && Object.keys(history.cols ?? {}).length)
  if (own && !source?.table && (!history || history.source)) return ''
  const problem = cardProblem({ source, cols })
  return own && problem === 'Choose at least one column.' ? '' : problem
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

/** The later of two time texts; either may be missing. */
export function laterTime(a, b) {
  if (!a || !b) return a ?? b
  return (Date.parse(b) || 0) > (Date.parse(a) || 0) ? b : a
}

const newestFirst = (rows, cfg) => [...(rows ?? [])].sort((a, b) => time(b, cfg.source.ts_col) - time(a, cfg.source.ts_col))

export function latestRow(rows, cfg) {
  return newestFirst(rows, cfg)[0] ?? null
}

const DATA_NOTE = {
  unset: 'Choose a table and columns in Edit scene.',
  loading: 'Loading…',
  error: 'The table could not be read.',
  empty: 'No rows yet.',
}
const COUNTER_NOTE = { error: 'The counter table could not be read.', empty: 'No counter rows yet.' }
const condition = (read) => (read.state === 'ready' && !read.rows.length ? 'empty' : read.state)

/** What to say about one read (`{ rows, state }` of useMachineRows), or undefined when it has rows. */
export const readNote = (read) => DATA_NOTE[condition(read)]

/**
 * What the card displays: `{ fields: [{ key, label, connected, value }], updated, notes }`. `product` is
 * the read of the card's own table and `counted` that of its counter, used only when it has one.
 */
export function cardReadout(card, product, counted) {
  const own = counterFeed(card)
  const row = product.state === 'ready' ? latestRow(product.rows, card) : null
  // The counter has its own table; only an older card still takes it from the product row.
  const countRow = !own ? row : counted.state === 'ready' ? latestRow(counted.rows, own) : null
  const field = ([key, label]) => {
    const column = key === 'counter' && own ? own.cols.counter : card.cols[key]
    return { key, label, connected: !!column, value: cardValue(key === 'counter' ? countRow : row, column) }
  }
  // With its own counter on screen the product read is only part of the card: a
  // missing one is not a fault, and missing rows are named as the product's.
  let note = readNote(product)
  if (own && product.state === 'unset') note = undefined
  if (own && condition(product) === 'empty') note = 'No product rows yet.'
  return {
    fields: CARD_FIELDS.map(field),
    updated: laterTime(cardValue(row, card.source?.ts_col), own ? cardValue(countRow, own.source?.ts_col) : null),
    notes: [note, own && COUNTER_NOTE[condition(counted)]].filter(Boolean),
  }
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
