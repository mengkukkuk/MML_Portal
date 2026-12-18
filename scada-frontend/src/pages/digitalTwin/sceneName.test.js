import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneNameProblem } from './sceneName.js'

const layouts = [{ id: 1, name: 'Main' }, { id: 2, name: 'Packing hall' }]

test('a blank name is refused', () => {
  assert.match(sceneNameProblem('   ', layouts), /name/i)
})

test('a name already used on the line is refused, ignoring case and outer spaces', () => {
  assert.match(sceneNameProblem(' main ', layouts), /already/i)
})

test('renaming a scene to its own name is fine', () => {
  assert.equal(sceneNameProblem('Main', layouts, 1), '')
})

test('a name over 128 characters is refused', () => {
  assert.match(sceneNameProblem('x'.repeat(129), layouts), /128/)
})

test('a fresh name passes', () => {
  assert.equal(sceneNameProblem('Reflow side', layouts), '')
})
