import test from 'node:test'
import assert from 'node:assert/strict'
import { createRun, dropMachine, enqueue, stepRun } from './beltItems.js'

const rel = (over = {}) => ({ machineId: 'm1', conveyorId: 'c1', entry: 1, len: 0.4, ...over })
const moving = () => ({ mps: 1, length: 5 })

test('releases are spaced, ride, and leave at the end', () => {
  const run = createRun()
  enqueue(run, [rel(), rel()])
  assert.equal(stepRun(run, 0, moving), true)
  assert.equal(run.items.length, 1)
  stepRun(run, 0.6, moving)
  assert.equal(run.items[0].s, 1.6)
  assert.equal(run.items.length, 2)
  for (let i = 0; i < 100; i++) stepRun(run, 0.1, moving)
  assert.equal(run.items.length, 0)
})
test('two machines on one belt never overlap', () => {
  const run = createRun()
  enqueue(run, [rel(), rel({ machineId: 'm2', entry: 1.2 })])
  stepRun(run, 0, moving)
  assert.equal(run.items.length, 1)
})
test('a new product moves with the belt, so the one behind cannot run into it', () => {
  const run = createRun()
  enqueue(run, [rel({ entry: 0.4 }), rel({ machineId: 'm2', entry: 1 })])
  stepRun(run, 0, moving)
  stepRun(run, 0, moving)
  stepRun(run, 0.5, moving)
  assert.ok(Math.abs(run.items[1].s - run.items[0].s - 0.6) < 1e-9)
})
test('a stopped belt holds releases', () => {
  const run = createRun()
  enqueue(run, [rel()])
  stepRun(run, 1, () => ({ mps: 0, length: 5 }))
  assert.equal(run.items.length, 0)
  assert.equal(run.queue.length, 1)
})
test('a missing belt drops waiting and riding products', () => {
  const run = createRun()
  enqueue(run, [rel(), rel()])
  stepRun(run, 0, moving)
  assert.equal(stepRun(run, 0.1, () => null), true)
  assert.equal(run.items.length + run.queue.length, 0)
})
test('the queue takes 20', () => {
  const run = createRun()
  assert.equal(enqueue(run, Array.from({ length: 30 }, () => rel())), 20)
  assert.equal(enqueue(run, [rel()]), 0)
})
test('at most 40 ride one belt', () => {
  const run = createRun()
  const long = () => ({ mps: 1, length: 1000 })
  for (let i = 0; i < 60; i++) {
    enqueue(run, [rel()])
    stepRun(run, 1, long)
  }
  assert.equal(run.items.length, 40)
})
test('a stopped belt filling its queue does not block another belt', () => {
  const run = createRun()
  enqueue(run, Array.from({ length: 30 }, () => rel()))
  assert.equal(enqueue(run, [rel({ conveyorId: 'c2' }), rel(), rel({ conveyorId: 'c2' })]), 2)
})
test('dropping a machine removes its waiting and riding products only', () => {
  const run = createRun()
  enqueue(run, [rel(), rel({ machineId: 'm2', conveyorId: 'c2' }), rel()])
  stepRun(run, 0, moving)
  assert.equal(dropMachine(run, 'm1'), true)
  assert.deepEqual([...run.items, ...run.queue].map((r) => r.machineId), ['m2'])
  assert.equal(dropMachine(run, 'm1'), false)
})
