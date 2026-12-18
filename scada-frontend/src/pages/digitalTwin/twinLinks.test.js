import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLayoutParam, parseLineParam, twinPath } from './twinLinks.js'

test('twinPath names each page', () => {
  assert.equal(twinPath('line', null), '/digital-twin')
  assert.equal(twinPath('stations', null), '/digital-twin/stations')
  assert.equal(twinPath('alerts', null), '/digital-twin/alerts')
  assert.equal(twinPath('setup', null), '/digital-twin/setup')
})

test('twinPath carries the open scene as ?layout=', () => {
  assert.equal(twinPath('line', 7), '/digital-twin?layout=7')
  assert.equal(twinPath('stations', 12), '/digital-twin/stations?layout=12')
})

test('twinPath also carries the line when there are several', () => {
  assert.equal(twinPath('setup', 4, 'LINE-B'), '/digital-twin/setup?layout=4&line=LINE-B')
  assert.equal(twinPath('setup', null, 'LINE-B'), '/digital-twin/setup?line=LINE-B')
  assert.equal(twinPath('line', 2, 'A B&C'), '/digital-twin?layout=2&line=A+B%26C')
  assert.equal(twinPath('line', 2, ''), '/digital-twin?layout=2')
})

test('parseLineParam reads a non-empty line code', () => {
  assert.equal(parseLineParam('?line=LINE-B'), 'LINE-B')
  assert.equal(parseLineParam('?line=A+B%26C'), 'A B&C')
  assert.equal(parseLineParam('?line='), null)
  assert.equal(parseLineParam(''), null)
})

test('twinPath drops a scene id that is not a positive integer', () => {
  for (const bad of [0, -3, 1.5, Number.NaN, undefined, '7']) {
    assert.equal(twinPath('alerts', bad), '/digital-twin/alerts')
  }
})

test('twinPath falls back to the 3D line for an unknown page', () => {
  assert.equal(twinPath('nope', 3), '/digital-twin?layout=3')
})

test('parseLayoutParam reads a positive integer only', () => {
  assert.equal(parseLayoutParam('?layout=5'), 5)
  assert.equal(parseLayoutParam('layout=5&x=1'), 5)
  for (const bad of ['', '?layout=abc', '?layout=0', '?layout=-3', '?layout=1.5', '?other=2', '?layout=']) {
    assert.equal(parseLayoutParam(bad), null)
  }
})
