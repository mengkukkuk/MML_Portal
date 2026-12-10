import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nullReadingFor } from './nullReading.js'

const TS = '2026-12-10T08:00:00Z'

test('a NULL value is skipped when the panel did not opt in', () => {
  assert.equal(nullReadingFor({}, null, TS), null)
  assert.equal(nullReadingFor(undefined, null, TS), null)
  assert.equal(nullReadingFor({ null_display: false, null_text: 'x' }, null, TS), null)
})

test('an opted-in panel keeps a NULL value as a reading', () => {
  assert.deepEqual(
    nullReadingFor({ null_display: true }, null, TS),
    { value: null, isNull: true, ts: TS },
  )
})

test('a real value is never turned into a NULL reading', () => {
  assert.equal(nullReadingFor({ null_display: true }, 0, TS), null)
  assert.equal(nullReadingFor({ null_display: true }, 'OFF', TS), null)
})

