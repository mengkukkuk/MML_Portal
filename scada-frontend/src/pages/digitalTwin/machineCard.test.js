import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cardCounter, cardNameSource,
  CARD_FIELDS, DETAIL_FIELDS, batchHistory, canMachineCard, cardColumns, cardProblem, cardReadout, cardValue, counterFeed, startingFilter,
  counterSetup, guessColumns, historyFeed, historySetup, latestRow, laterTime, machineCard, setupProblem,
} from './machineCard.js'

const CFG = {
  enabled: true,
  source: { datasource_id: 679, table: 'staging_trigger', ts_col: 'update_at', filter_col: 'station', filter_val: 'Pack' },
  cols: { product: 'product_name', batch: 'bath_id', counter: 'counter' },
}
const row = (bath_id, counter, update_at, product_name = 'Water') => ({ bath_id, counter, update_at, product_name })

test('the card has the five fields of the layout, in its order', () => {
  assert.deepEqual(CARD_FIELDS.map(([key]) => key), ['product', 'size', 'container', 'batch', 'counter'])
})

test('machines can have a card, signals, displays and other objects cannot', () => {
  assert.equal(canMachineCard({ type: 'machine', options: {} }), true)
  assert.equal(canMachineCard({ type: 'machine', options: { variant: 'glb:abc' } }), true)
  assert.equal(canMachineCard({ type: 'machine', options: { variant: 'tower' } }), false)
  assert.equal(canMachineCard({ type: 'machine', options: { variant: 'counter' } }), false)
  assert.equal(canMachineCard({ type: 'camera', options: {} }), false)
  assert.equal(canMachineCard(null), false)
})

test('a card is returned only when it is switched on', () => {
  const obj = (card) => ({ type: 'machine', options: { machineCard: card } })
  assert.equal(machineCard(obj(undefined)), null)
  assert.equal(machineCard(obj({ ...CFG, enabled: false })), null)
  assert.equal(machineCard(obj(CFG)).source.table, 'staging_trigger')
  assert.deepEqual(machineCard(obj({ enabled: true })).cols, {})
  assert.equal(machineCard({ type: 'conveyor', options: { machineCard: CFG } }), null)
})

test('one read asks for the time column and each chosen column once', () => {
  assert.deepEqual(cardColumns(CFG), ['update_at', 'product_name', 'bath_id', 'counter'])
  assert.deepEqual(cardColumns({ ...CFG, cols: { product: 'counter', counter: 'counter' } }), ['update_at', 'counter'])
})

test('what is still missing is named', () => {
  assert.equal(cardProblem({ cols: {} }), 'Choose a table and timestamp column.')
  assert.equal(cardProblem({ ...CFG, cols: {} }), 'Choose at least one column.')
  assert.equal(cardProblem(CFG), '')
})

test('columns named like the staging tables are filled in', () => {
  assert.deepEqual(
    guessColumns(['id', 'sku_name', 'counter', 'bath_id', 'product_name', 'product_size', 'product_con']),
    { product: 'product_name', size: 'product_size', container: 'product_con', batch: 'bath_id', counter: 'counter' },
  )
  assert.deepEqual(guessColumns(['bath_id', 'count01', 'station']), { batch: 'bath_id', counter: 'count01' })
  assert.deepEqual(guessColumns([]), {})
})

test('zero is a value; empty, missing and NULL are not', () => {
  assert.equal(cardValue({ counter: 0 }, 'counter'), '0')
  assert.equal(cardValue({ counter: null }, 'counter'), null)
  assert.equal(cardValue({ counter: '  ' }, 'counter'), null)
  assert.equal(cardValue({}, 'counter'), null)
  assert.equal(cardValue({ counter: 3 }, undefined), null)
  assert.equal(cardValue(null, 'counter'), null)
})

test('the newest row by time is the one shown', () => {
  const rows = [row(1, 10, '2026-12-24T08:00:00+07:00'), row(2, 20, '2026-12-24T09:00:00+07:00')]
  assert.equal(latestRow(rows, CFG).bath_id, 2)
  assert.equal(latestRow([], CFG), null)
  assert.equal(latestRow(undefined, CFG), null)
})

test('history lists each batch once with its newest values, newest batch first', () => {
  const rows = [
    row(1, 100, '2026-12-24T07:00:00+07:00'),
    row(2, 5, '2026-12-24T08:00:00+07:00'),
    row(2, 40, '2026-12-24T09:00:00+07:00', 'Cola'),
    row(1, 120, '2026-12-24T07:30:00+07:00'),
  ]
  assert.deepEqual(batchHistory(rows, CFG).map(({ batch, counter, product }) => [batch, counter, product]), [
    ['2', '40', 'Cola'],
    ['1', '120', 'Water'],
  ])
})

test('rows with no batch ID are each listed', () => {
  const rows = [row(null, 1, '2026-12-24T07:00:00+07:00'), row(null, 2, '2026-12-24T08:00:00+07:00')]
  assert.deepEqual(batchHistory(rows, CFG).map((h) => h.counter), ['2', '1'])
  assert.equal(new Set(batchHistory(rows, CFG).map((h) => h.key)).size, 2)
  assert.deepEqual(batchHistory(undefined, CFG), [])
})

test('history reads its own table on the same connection and filter, or else the card table', () => {
  assert.deepEqual(historyFeed(CFG), { source: CFG.source, cols: CFG.cols })
  const history = { table: 'staging_counter', ts_col: 'update_at', cols: { batch: 'bath_id', counter: 'count01' } }
  assert.deepEqual(historyFeed({ ...CFG, history }), {
    source: { ...CFG.source, table: 'staging_counter' },
    cols: history.cols,
  })
  assert.deepEqual(cardColumns(historyFeed({ ...CFG, history })), ['update_at', 'bath_id', 'count01'])
})

const COUNTER = {
  source: { datasource_id: 132, table: 'staging_counter', ts_col: 'stop_record_at', filter_col: 'station', filter_val: '1' },
  col: 'count01',
}

test('the counter has its own group, apart from the product details', () => {
  assert.deepEqual(DETAIL_FIELDS.map(([key]) => key), ['product', 'size', 'container', 'batch'])
})

test('the counter is read on its own connection, table and filter', () => {
  const feed = counterFeed({ ...CFG, counter: COUNTER })
  assert.deepEqual(feed, { source: COUNTER.source, cols: { counter: 'count01' } })
  assert.deepEqual(cardColumns(feed), ['stop_record_at', 'count01'])
  assert.equal(cardProblem(feed), '')
})

test('a card saved before the counter had its own connection has no counter feed', () => {
  assert.equal(counterFeed(CFG), null)
})

test('the dialog starts the counter from what an older card already reads', () => {
  assert.equal(counterSetup({ ...CFG, counter: COUNTER }), COUNTER)
  const history = { table: 'staging_counter', ts_col: 'update_at', cols: { batch: 'bath_id', counter: 'count01' } }
  assert.deepEqual(counterSetup({ ...CFG, history }), {
    source: { ...CFG.source, table: 'staging_counter' }, col: 'count01',
  })
  assert.deepEqual(counterSetup(CFG), { source: CFG.source, col: 'counter' })
  assert.equal(counterSetup({ source: CFG.source, cols: { product: 'product_name' } }), null)
  assert.equal(counterSetup(undefined), null)
})

test('history without its own table shows the counter only when it comes from the same table', () => {
  const cols = { product: 'product_name', batch: 'bath_id' }
  const same = { source: { ...CFG.source, filter_val: 'other' }, col: 'count01' }
  assert.deepEqual(historyFeed({ source: CFG.source, cols, counter: same }).cols, { ...cols, counter: 'count01' })
  assert.deepEqual(historyFeed({ source: CFG.source, cols, counter: COUNTER }).cols, cols)
  const elsewhere = { source: { ...CFG.source, datasource_id: 1 }, col: 'count01' }
  assert.deepEqual(historyFeed({ source: CFG.source, cols: CFG.cols, counter: elsewhere }).cols, cols)
})

test('last updated is whichever read is newer', () => {
  const early = '2026-12-21T13:28:42+07:00'
  const late = '2026-12-22T09:00:00+07:00'
  assert.equal(laterTime(early, late), late)
  assert.equal(laterTime(late, early), late)
  assert.equal(laterTime(null, early), early)
  assert.equal(laterTime(early, null), early)
  assert.equal(laterTime(null, null), null)
})

test('a newly picked counter or history table starts from the product filter when it has that column', () => {
  const main = { filterCol: 'merge_filter', filterVal: 'line1-Fill-1' }
  assert.deepEqual(startingFilter(main, ['pos', 'merge_filter']), main)
  assert.deepEqual(startingFilter(main, ['pos', 'station']), { filterCol: 'pos', filterVal: '' })
  assert.deepEqual(startingFilter({ filterCol: '', filterVal: '' }, ['station']), { filterCol: 'station', filterVal: '' })
  assert.deepEqual(startingFilter(main, undefined), { filterCol: '', filterVal: '' })
})

test('a counter on its own is enough for a card, with or without a product table', () => {
  assert.equal(setupProblem({ cols: {}, counter: COUNTER }), '')
  assert.equal(setupProblem({ source: CFG.source, cols: {}, counter: COUNTER }), '')
  assert.equal(setupProblem(CFG), '')
  assert.equal(setupProblem({ cols: {} }), 'Choose a table and timestamp column.')
  assert.equal(setupProblem({ source: CFG.source, cols: {} }), 'Choose at least one column.')
  assert.equal(setupProblem({ cols: {}, counter: { source: COUNTER.source } }), 'Choose a table and timestamp column.')
})

test('a history table still needs the product connection it borrows', () => {
  const history = { table: 'staging_counter', ts_col: 'update_at', cols: {} }
  assert.equal(setupProblem({ cols: {}, history, counter: COUNTER }), 'Choose a table and timestamp column.')
})

test('a counter set to not connected stays that way', () => {
  const history = { table: 'staging_counter', ts_col: 'update_at', cols: { counter: 'count01' } }
  assert.equal(counterSetup({ source: CFG.source, cols: { product: 'product_name' }, history }), null)
})

const OWN_HISTORY = {
  source: { datasource_id: 132, table: 'staging_counter', ts_col: 'stop_record_at', filter_col: 'merge_filter', filter_val: 'line1-Fill-1' },
  cols: { batch: 'bath_id', counter: 'count01' },
}

test('batch history is read on its own connection, table and filter', () => {
  assert.deepEqual(historyFeed({ ...CFG, history: OWN_HISTORY }), OWN_HISTORY)
  assert.deepEqual(historyFeed({ cols: {}, history: { source: OWN_HISTORY.source } }), { source: OWN_HISTORY.source, cols: {} })
})

test('the dialog starts an older history from the product connection and filter', () => {
  const older = { table: 'staging_counter', ts_col: 'stop_record_at', cols: { batch: 'bath_id' } }
  assert.deepEqual(historySetup({ ...CFG, history: older }), {
    source: { ...CFG.source, table: 'staging_counter', ts_col: 'stop_record_at' }, cols: { batch: 'bath_id' },
  })
  assert.equal(historySetup({ ...CFG, history: OWN_HISTORY }), OWN_HISTORY)
  assert.equal(historySetup(CFG), null)
  assert.equal(historySetup(undefined), null)
})

test('an older card takes its counter from a history that has its own connection', () => {
  assert.deepEqual(counterSetup({ ...CFG, history: OWN_HISTORY }), { source: OWN_HISTORY.source, col: 'count01' })
})

test('a history with its own connection needs no product table', () => {
  assert.equal(setupProblem({ cols: {}, history: OWN_HISTORY, counter: COUNTER }), '')
  assert.equal(setupProblem({ cols: {}, history: OWN_HISTORY }), '')
  assert.equal(setupProblem({ cols: {}, history: { source: OWN_HISTORY.source, cols: {} } }), 'Choose a table and timestamp column.')
})

const COUNTS = { datasource_id: 679, table: 'staging_counter', ts_col: 'update_at' }
const PER_BATCH = { batch: 'bath_id', counter: 'count01' }

test('the workflow counts what the card shows, batch by batch when the history reads that table', () => {
  const own = { ...CFG, counter: { source: COUNTS, col: 'count01' }, history: { source: COUNTS, cols: PER_BATCH } }
  assert.deepEqual(cardCounter(own), { source: COUNTS, col: 'count01', batch: 'bath_id' })
  for (const source of [{ ...COUNTS, table: 'other' }, { ...COUNTS, datasource_id: 2 }]) {
    assert.equal(cardCounter({ ...own, history: { source, cols: PER_BATCH } }).batch, null)
  }
  // an older card shows the product row's counter: a row kept current, so no batch
  assert.deepEqual(cardCounter(CFG), { source: CFG.source, col: 'counter', batch: null })
  assert.equal(cardCounter({ ...CFG, cols: {} }), null)
  assert.equal(cardCounter(null), null)
})

test('a product mapping starts from where the card reads the product name', () => {
  assert.deepEqual(cardNameSource(CFG), { typeSource: CFG.source, typeCol: 'product_name' })
  assert.equal(cardNameSource({ ...CFG, cols: {} }), null)
  assert.equal(cardNameSource(null), null)
})

const ready = (...rows) => ({ rows, state: 'ready' })
const shown = (out) => Object.fromEntries(out.fields.map((f) => [f.key, f.connected ? f.value : 'not connected']))

test('the readout takes the newest row, and an older card its counter from there too', () => {
  const out = cardReadout(CFG, ready(row('B1', 5, '2026-12-24T10:00:00'), row('B2', 7, '2026-12-24T11:00:00')), ready())
  assert.deepEqual(shown(out), { product: 'Water', size: 'not connected', container: 'not connected', batch: 'B2', counter: '7' })
  assert.deepEqual([out.updated, out.notes], ['2026-12-24T11:00:00', []])
})

test('the readout takes a counter with its own table from there, and the later of both times', () => {
  const card = { ...CFG, counter: { source: { table: 'c', ts_col: 'at' }, col: 'n' } }
  const out = cardReadout(card, ready(row('B2', 7, '2026-12-24T11:00:00')), ready({ n: 40, at: '2026-12-24T12:00:00' }))
  assert.deepEqual([shown(out).counter, out.updated], ['40', '2026-12-24T12:00:00'])
  const broken = cardReadout(card, ready(), { rows: [], state: 'error' })
  assert.deepEqual([shown(broken).counter, broken.updated], [null, null])
  assert.deepEqual(broken.notes, ['No product rows yet.', 'The counter table could not be read.'])
})

test('a counter alone is a whole card: missing product details are not a fault', () => {
  const card = { enabled: true, cols: {}, counter: { source: { table: 'c', ts_col: 'at' }, col: 'n' } }
  const out = cardReadout(card, { rows: [], state: 'unset' }, ready({ n: 0, at: '2026-12-24T12:00:00' }))
  assert.deepEqual([shown(out).counter, shown(out).product, out.notes], ['0', 'not connected', []])
})
