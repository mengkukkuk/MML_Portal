import test from 'node:test'
import assert from 'node:assert/strict'
import { SIGNALS, blinkVisible, tickerTravel, lampColor, lampIntensity, resolveSignal, signalFor } from './signals.js'
import { bindingKey, collectBindings } from './speed.js'
import { addObject, emptyScene, newObject, normalizeScene, patchObject } from './twinDoc.js'
import { modelLibrary } from './modelLibrary.js'

const liveBinding = { table: 'device_readings', value_col: 'value_num', ts_col: 'ts' }
const now = 1_000_000
function read(variant, raw, options = {}, age = 168000) {
  const row = { raw, value: raw == null || !Number.isFinite(Number(raw)) ? null : Number(raw), ts: now - age }
  return resolveSignal({ variant, liveBinding, ...options }, new Map([[bindingKey(liveBinding), row]]), now)
}

test('six distinct symbols use their own categories and survive a layout round trip', () => {
  const { categories } = modelLibrary({ categories: [] })
  let scene = emptyScene()
  for (const design of SIGNALS) {
    const groups = categories.filter(c => c.tiles.some(v => v.key === design.key))
    assert.deepEqual(groups.map(c => c.title), [design.category])
    const obj = newObject(design.key, [2, 4], scene)
    scene = patchObject(addObject(scene, obj), obj.id, {
      rotX: 10, rotY: 90, rotZ: 45, options: { liveBinding, timeoutSeconds: 12 },
    })
  }
  assert.equal(scene.objects.length, 6)
  const saved = normalizeScene(JSON.parse(JSON.stringify(scene)))
  assert.deepEqual(saved, scene)
  assert.deepEqual(saved.objects.map(o => signalFor(o).key), SIGNALS.map(v => v.key))
  assert.deepEqual(collectBindings(saved), [liveBinding])
  assert.notEqual(bindingKey(liveBinding), bindingKey({ ...liveBinding, ts_col: 'created_at' }))
})

test('default utility states follow the reading, including zero and false', () => {
  assert.deepEqual([0, 1, 2, 3].map(n => read('tower', n).state), ['Off', 'Green', 'Flash amber', 'Flash red'])
  assert.equal(read('gate', true).state, 'Open')
  assert.equal(read('gate', 0).state, 'Closed')
  assert.equal(read('warning', false).state, 'Hidden')
  assert.equal(read('alarm', 1).state, 'Flash red')
})

test('inclusive ranges use first match, then configured or gray fallback', () => {
  const rules = [{ min: -1, max: 5, state: 'Amber' }, { min: 5, max: 10, state: 'Green' }]
  assert.equal(read('tower', 5, { rules }).state, 'Amber')
  assert.equal(read('tower', 9.5, { rules }).state, 'Green')
  assert.deepEqual(read('tower', 20, { rules }), { value: 20, state: 'Gray', unmapped: true })
  assert.equal(read('tower', 20, { rules, fallback: 'Red' }).state, 'Red')
})

test('expired and failed reads override fallback and recover on the next valid poll', () => {
  for (const { key } of SIGNALS) {
    const opts = { timeoutSeconds: 10, fallback: 'Green' }
    assert.ok(!read(key, 1).unavailable)
    assert.equal(read(key, 1, opts, 10001).text, 'NO DATA')
    assert.equal(read(key, null, opts, 1).text, 'NO DATA')
    assert.ok(!read(key, 1, opts, 10000).unavailable)
    assert.equal(resolveSignal({ variant: key, liveBinding }, new Map(), now).text, 'NO DATA')
  }
})

test('counter uses Monitor digit grouping and text preserves strings, leading zeros and templates', () => {
  assert.equal(read('counter', 12580, { decimals: 2, unit: 'PCS' }).text, '12,580.00 PCS')
  assert.equal(read('counter', 0).text, '0')
  assert.equal(read('counter', 'broken').text, 'NO DATA')
  assert.equal(read('message', '0013').text, '0013')
  assert.equal(read('message', 'RUN', { messages: 'Line A\nStatus {value}' }).text, 'Line A\nStatus RUN')
  assert.equal(resolveSignal({ variant: 'message', messages: 'Ready' }, new Map(), now).text, 'Ready')
})

test('flashing and steady states drive the same lens, while inactive lenses stay dark', () => {
  for (const color of ['Green', 'Amber', 'Red']) {
    const lens = lampColor(color)
    const flash = 'Flash ' + lens
    assert.equal(lampColor(flash), lens)
    assert.ok(lampIntensity(flash, lens, 0) > lampIntensity(flash, lens, 0.8))
    assert.equal(lampIntensity(flash, lens, 1.2), lampIntensity(color, lens, 0.8))
    assert.equal(lampIntensity('Off', lens, 0), 0)
    assert.equal(lampIntensity(undefined, lens, 0), 0)
  }
})

test('ticker travel and blink phase depend on elapsed time across different frame rates', () => {
  for (const speed of [16, 38, 76]) {
    const oneSecond = tickerTravel('left', speed, 1)
    assert.ok(oneSecond > 0)
    assert.ok(Math.abs(tickerTravel('left', speed, 1 / 60) * 60 - oneSecond) < 1e-10)
    assert.equal(tickerTravel('right', speed, 1), -oneSecond)
    assert.equal(tickerTravel('static', speed, 1), 0)
    const period = 50 / speed
    assert.equal(blinkVisible(speed, period * 0.5), true)
    assert.equal(blinkVisible(speed, period * 0.8), false)
    assert.equal(blinkVisible(speed, period * 1.5), true)
  }
})
