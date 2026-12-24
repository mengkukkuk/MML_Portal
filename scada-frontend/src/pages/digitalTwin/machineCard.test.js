import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CARD_FIELDS, batchHistory, canMachineCard, cardColumns, cardProblem, cardValue, guessColumns, historyFeed, latestRow, machineCard,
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
