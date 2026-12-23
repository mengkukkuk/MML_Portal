import test from 'node:test'
import assert from 'node:assert/strict'
import { createRun, dropMachine, enqueue, stepRun } from './beltItems.js'
import { FOREARM, UPPER, palletizerPose } from './palletizer.js'
import { fillerPose, packerPose } from './lineMachine.js'

const rel = (over = {}) => ({ machineId: 'm1', conveyorId: 'c1', entry: 1, len: 0.4, ...over })
const moving = () => ({ mps: 1, length: 5 })

for (const machineVariant of ['palletizer', 'filler', 'packer']) {
  test(machineVariant + ' starts only at belt admission and completes each stroke during a burst', () => {
    checkBurst(machineVariant)
  })
}

function checkBurst(machineVariant) {
  const run = createRun()
  enqueue(run, Array.from({ length: 3 }, () => rel({ machineVariant })))
  stepRun(run, 0.1, () => ({ mps: 0, length: 5 }))
  assert.equal(run.cycles.size, 0)
  const fast = () => ({ mps: 20, length: 1.1 })
  let touches = 0
  let down = false
  for (let i = 0; i < 500; i++) {
    stepRun(run, 0.01, fast)
    const phase = run.cycles.get('m1')?.phase ?? 0
    if (phase >= 0.5 && !down) touches++
    down = phase >= 0.5
  }
  assert.equal(touches, 3)
  assert.equal(run.cycles.size, 0)
}

test('nozzles stay down throughout filling and retract above full bottles', () => {
  assert.equal(fillerPose(0).fill, 0)
  assert.equal(fillerPose(0.27).fill, 0)
  assert.ok(Math.abs(fillerPose(0.5).fill - 0.5) < 1e-8)
  assert.equal(fillerPose(0.74).fill, 1)
  assert.equal(fillerPose(1).lift, fillerPose(0).lift)
  for (let i = 0; i <= 100; i++) {
    const { lift, fill } = fillerPose(i / 100)
    assert.ok(lift + 0.1 > 0.08)
    if (fill > 0 && fill < 1) assert.ok(Math.abs(lift + 0.01) < 1e-8)
  }
})

test('packer clamps before pressing and opens only after the press clears the carton', () => {
  assert.deepEqual(packerPose(1), packerPose(0))
  assert.equal(packerPose(0.5).press, 0.18)
  for (let i = 0; i <= 100; i++) {
    const { press, jaw } = packerPose(i / 100)
    if (press < 0.30) assert.ok(Math.abs(jaw - 0.205) < 1e-8)
    assert.ok(press - 0.029 >= 0.15 && jaw >= 0.205)
  }
})

test('palletizer motion is isolated by machine and cleared on source change', () => {
  const run = createRun()
  enqueue(run, [rel({ machineVariant: 'palletizer' }), rel({ machineId: 'm2', conveyorId: 'c2', machineVariant: 'palletizer' }),
    rel({ machineId: 'm3', conveyorId: 'c3' })])
  stepRun(run, 0.1, moving)
  dropMachine(run, 'm1')
  assert.deepEqual([...run.cycles.keys()], ['m2'])
})

test('gripper stays level, clears the stack and meets the pallet at its center', () => {
  for (let i = 0; i <= 100; i++) {
    const { yaw, shoulder, elbow, wrist } = palletizerPose(i / 100)
    const reach = UPPER * Math.cos(shoulder) + FOREARM * Math.cos(shoulder + elbow)
    const bottom = -0.16 + UPPER * Math.sin(shoulder) + FOREARM * Math.sin(shoulder + elbow) - 0.15
    assert.ok(Math.abs(shoulder + elbow + wrist) < 1e-8)
    assert.ok(bottom >= 0.11 - 1e-8)
    if (i === 50) {
      assert.equal(yaw, 0)
      assert.ok(Math.abs(reach - 0.56) < 1e-8)
      assert.ok(Math.abs(bottom - 0.11) < 1e-8)
    }
  }
  assert.deepEqual(palletizerPose(0), palletizerPose(1))
})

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
