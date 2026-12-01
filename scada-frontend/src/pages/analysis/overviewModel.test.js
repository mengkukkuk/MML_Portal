import test from 'node:test'
import assert from 'node:assert/strict'
import {
  KPI_PAGE_SIZE, clampPage, contentItems, contentText, filterByLine, formatValue, groupByLine, isStale,
  itemText, latestGenerated, lineOptions, paginate, severityTone,
} from './overviewModel.js'

const OVERVIEW = {
  missing: ['x'],
  brief: [{ line: 'Line 2' }, { line: 'Line 10' }],
  triage: [{ line: 'Line 2' }],
  kpis: [{ line: 'Line 10', metric: 'oee' }, { line: 'Line 2', metric: 'oee' }],
  alarm_groups: [{ alarm_group_id: 'g1', line: 'Line 2' }, { alarm_group_id: 'g2', line: 'Line 10' }],
  root_causes: [{ alarm_group_id: 'g1', line: null }, { alarm_group_id: 'g2', line: 'Line 10' }, { alarm_group_id: 'g9' }],
}

test('lineOptions lists each line once, in natural order', () => {
  assert.deepEqual(lineOptions(OVERVIEW), ['Line 2', 'Line 10'])
  assert.deepEqual(lineOptions(null), [])
})

test('filterByLine keeps one line across every block and lets root causes inherit their group line', () => {
  const out = filterByLine(OVERVIEW, 'Line 2')
  assert.deepEqual(out.brief, [{ line: 'Line 2' }])
  assert.deepEqual(out.kpis, [{ line: 'Line 2', metric: 'oee' }])
  assert.deepEqual(out.alarm_groups.map((a) => a.alarm_group_id), ['g1'])
  assert.deepEqual(out.root_causes.map((r) => r.alarm_group_id), ['g1'])
  assert.deepEqual(out.missing, ['x'])
  assert.equal(filterByLine(OVERVIEW, ''), OVERVIEW)
})

test('itemText reads strings, titled objects and ignores junk', () => {
  assert.equal(itemText('  check fan  '), 'check fan')
  assert.equal(itemText({ title: 'Fan 2', summary: 'vibrating' }), 'Fan 2 — vibrating')
  assert.equal(itemText({ headline: 'Only a headline' }), 'Only a headline')
  assert.equal(itemText({ message: 'only detail' }), 'only detail')
  assert.equal(itemText(42), '42')
  assert.equal(itemText({}), '')
  assert.equal(itemText(null), '')
  assert.equal(itemText(() => 1), '')
})

test('contentItems takes the first non-empty list among the candidate keys', () => {
  const content = { priorities: [], items: [{ title: 'A' }, 'B', {}], other: ['x'] }
  assert.deepEqual(contentItems(content, ['priorities', 'items']), ['A', 'B'])
  assert.deepEqual(contentItems(content, ['nothing']), [])
  assert.deepEqual(contentItems(null, ['items']), [])
  assert.deepEqual(contentItems('text', ['items']), [])
})

test('contentText finds the free-text explanation of a root cause', () => {
  assert.equal(contentText({ root_cause: 'Worn bearing' }), 'Worn bearing')
  assert.equal(contentText({ summary: 'S', root_cause: '  ' }), 'S')
  assert.equal(contentText({}), '')
  assert.equal(contentText(undefined), '')
})

test('severity strings map to a tone', () => {
  assert.equal(severityTone('CRITICAL'), 'crit')
  assert.equal(severityTone('high'), 'crit')
  assert.equal(severityTone('Warning'), 'warn')
  assert.equal(severityTone('info'), 'info')
  assert.equal(severityTone(''), 'muted')
  assert.equal(severityTone(null), 'muted')
})

test('values are rounded to 2 decimals and carry their unit', () => {
  assert.equal(formatValue(498.12345, '°C'), '498.12 °C')
  assert.equal(formatValue('12.5'), '12.5')
  assert.equal(formatValue('n/a'), 'n/a')
  assert.equal(formatValue(null, 'kg'), '—')
  assert.equal(formatValue(1234567), '1,234,567')
  assert.equal(formatValue(0, 'x'), '0 x')
})

test('staleness uses the generated time, and bad stamps count as stale', () => {
  const now = Date.parse('2026-11-10T12:00:00Z')
  assert.equal(isStale('2026-11-10T00:00:00Z', now), false)
  assert.equal(isStale('2026-11-08T00:00:00Z', now), true)
  assert.equal(isStale('2026-11-09T00:00:00Z', now, 48), false)
  assert.equal(isStale(null, now), true)
  assert.equal(isStale('garbage', now), true)
})

test('rows group by line in first-seen order', () => {
  const g = groupByLine([{ line: 'B', n: 1 }, { line: 'A', n: 2 }, { line: 'B', n: 3 }, { n: 4 }])
  assert.deepEqual([...g.keys()], ['B', 'A', ''])
  assert.deepEqual(g.get('B').map((r) => r.n), [1, 3])
  assert.equal(groupByLine(undefined).size, 0)
})

test('latestGenerated is the newest stamp across all blocks', () => {
  const o = {
    brief: [{ generated_at: '2026-11-09T10:00:00Z' }],
    kpis: [{ generated_at: '2026-11-10T08:30:00Z' }, { generated_at: 'bad' }],
    alarm_groups: [], triage: [{}],
  }
  assert.equal(latestGenerated(o), '2026-11-10T08:30:00.000Z')
  assert.equal(latestGenerated({}), null)
  assert.equal(latestGenerated(undefined), null)
})

test('paginate cuts KPI cards into 15-card slides and tolerates junk', () => {
  const cards = Array.from({ length: 36 }, (_, i) => i)
  const pages = paginate(cards)
  assert.equal(KPI_PAGE_SIZE, 15)
  assert.deepEqual(pages.map((p) => p.length), [15, 15, 6])
  assert.deepEqual(pages[1][0], 15)
  assert.deepEqual(paginate(cards.slice(0, 15)).map((p) => p.length), [15])
  assert.deepEqual(paginate([]), [])
  assert.deepEqual(paginate(null), [])
  assert.deepEqual(paginate([1, 2, 3], 0), [[1], [2], [3]])
})

test('clampPage keeps the slide index inside the available slides', () => {
  assert.equal(clampPage(2, 3), 2)
  assert.equal(clampPage(5, 3), 2)
  assert.equal(clampPage(-1, 3), 0)
  assert.equal(clampPage(1, 0), 0)
  assert.equal(clampPage(Number.NaN, 3), 0)
})
