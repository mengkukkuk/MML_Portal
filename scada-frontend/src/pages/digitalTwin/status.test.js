import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingKey } from './speed.js'
import { beaconTone } from './status.js'

const NOW = 1_000_000
const STALE = 6000
const SB = { datasource_id: null, table: 't', value_col: 'v', filter_col: 'k', filter_val: 'OV-01.state', ts_col: 'ts' }
const tone = (obj, device, entries = []) => beaconTone(obj, { device, readings: new Map(entries), now: NOW, staleMs: STALE })
const fresh = (value, ts = NOW - 100) => [bindingKey(SB), { value, ts }]

test('a status binding decides the beacon: >0 ok, 0 fault, missing or stale is warn', () => {
  const o = { type: 'machine', device_code: 'OV-01', options: { statusBinding: SB } }
  assert.equal(tone(o, { online: true }, [fresh(1)]), 'ok')
  assert.equal(tone(o, { online: true }, [fresh(0)]), 'crit')
  assert.equal(tone(o, { online: true }, []), 'warn')
  assert.equal(tone(o, { online: true }, [fresh(1, NOW - STALE - 1)]), 'warn')
  assert.equal(tone(o, { online: true }, [fresh(Number.NaN)]), 'warn')
})

test('a machine without a binding shows whether its device is online', () => {
  const o = { type: 'machine', device_code: 'OV-01', options: {} }
  assert.equal(tone(o, { online: true }), 'ok')
  assert.equal(tone(o, { online: false }), 'idle')
  assert.equal(tone(o, undefined), 'idle') // linked to a device that does not exist
  assert.equal(tone({ type: 'machine', options: {} }, undefined), 'none') // not linked at all
})

test('a camera shows its last verdict, and an offline camera shows idle', () => {
  const o = { type: 'camera', device_code: 'ST-01', options: {} }
  assert.equal(tone(o, { online: true, last_ok: true }), 'ok')
  assert.equal(tone(o, { online: true, last_ok: false }), 'crit')
  assert.equal(tone(o, { online: true, last_ok: null }), 'idle')
  assert.equal(tone(o, { online: false, last_ok: false }), 'idle')
})

test('belts and products have no beacon', () => {
  assert.equal(tone({ type: 'conveyor', device_code: 'CV-01', options: {} }, { online: true }), 'none')
  assert.equal(tone({ type: 'product', options: {} }, undefined), 'none')
})
