import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GIVE_UP_MS, MAX_QUESTION_CHARS, failureMessage, formatKeyNumber, isFinal, newQuestionUuid,
  nextPollDelay, normalizeQuestion, questionProblem, secondsBetween,
} from './questionState.js'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('uuids come out as v4 even without crypto.randomUUID (plain-http origins)', () => {
  assert.match(newQuestionUuid({ randomUUID: () => '11111111-2222-4333-8444-555555555555' }), UUID_V4)
  const viaBytes = newQuestionUuid({ getRandomValues: (a) => { a.fill(255); return a } })
  assert.match(viaBytes, UUID_V4)
  assert.match(newQuestionUuid(null), UUID_V4)
  assert.notEqual(newQuestionUuid(null), newQuestionUuid(null))
})

test('only answered and failed questions are final', () => {
  assert.equal(isFinal({ status: 'pending' }), false)
  assert.equal(isFinal({ status: 'answered' }), true)
  assert.equal(isFinal({ status: 'failed' }), true)
  assert.equal(isFinal(undefined), false)
})

test('polling repeats quickly while pending, backs off on errors, and stops when final or old', () => {
  const pending = { status: 'pending' }
  assert.equal(nextPollDelay({ question: pending, askedAtMs: 1000, nowMs: 2000 }), 400)
  assert.equal(nextPollDelay({ question: undefined, hadError: true, askedAtMs: 1000, nowMs: 2000 }), 5000)
  assert.equal(nextPollDelay({ question: { status: 'answered' }, askedAtMs: 1000, nowMs: 2000 }), false)
  assert.equal(nextPollDelay({ question: pending, askedAtMs: 0, nowMs: GIVE_UP_MS + 1 }), false)
  assert.equal(nextPollDelay({ question: pending, askedAtMs: 0, nowMs: GIVE_UP_MS }), 400)
  assert.equal(nextPollDelay({ question: pending }), 400) // unknown start: keep polling
})

test('question text is checked before sending', () => {
  assert.ok(questionProblem(''))
  assert.ok(questionProblem('   '))
  assert.ok(questionProblem(null))
  assert.ok(questionProblem('x'.repeat(MAX_QUESTION_CHARS + 1)))
  assert.equal(questionProblem('Temp 1 ผิดปกติไหม'), null)
  assert.equal(questionProblem('x'.repeat(MAX_QUESTION_CHARS)), null)
})

test('key numbers accept strings and label/value/unit objects', () => {
  assert.equal(formatKeyNumber('498 C'), '498 C')
  assert.equal(formatKeyNumber({ label: 'Temp 1', value: 498, unit: '°C' }), 'Temp 1: 498 °C')
  assert.equal(formatKeyNumber({ name: 'Alarms', value: 0 }), 'Alarms: 0')
  assert.equal(formatKeyNumber({ value: 5 }), '5')
  assert.equal(formatKeyNumber(null), '')
})

test('failure text maps known codes and falls back to the server message', () => {
  assert.match(failureMessage({ status: 'failed', error: { code: 'ai_unavailable', message: 'raw' } }), /could not answer in time/)
  assert.equal(failureMessage({ status: 'failed', error: { code: 'weird', message: 'custom message' } }), 'custom message')
  assert.equal(failureMessage({ status: 'failed' }), 'The question could not be answered.')
  assert.equal(failureMessage({ status: 'answered' }), '')
  assert.equal(failureMessage(null), '')
})

test('normalizeQuestion defaults every list and reads the answer fields', () => {
  const n = normalizeQuestion({
    question_uuid: 'u1', question: 'Why?', audience: 'executive', status: 'answered', answer: 'Because.',
    ask_at: '2026-11-10T01:00:00Z', answer_at: '2026-11-10T01:00:09Z',
    result: { key_numbers: [{ label: 'Temp', value: 1 }], recommendations: ['watch'], follow_up_questions: ['and?'], data_used: ['overview', { name: 'kpi' }], ai: { model: 'llama3.2' } },
  })
  assert.deepEqual(n.keyNumbers, ['Temp: 1'])
  assert.deepEqual(n.recommendations, ['watch'])
  assert.deepEqual(n.followUps, ['and?'])
  assert.deepEqual(n.dataUsed, ['overview', 'kpi'])
  assert.equal(n.model, 'llama3.2')
  assert.equal(n.failure, '')
  const empty = normalizeQuestion({ question_uuid: 'u2', status: 'pending' })
  assert.deepEqual([empty.keyNumbers, empty.recommendations, empty.followUps, empty.dataUsed], [[], [], [], []])
  assert.equal(normalizeQuestion(undefined).status, 'pending')
})

test('secondsBetween handles missing and reversed stamps', () => {
  assert.equal(secondsBetween('2026-11-10T01:00:00Z', '2026-11-10T01:00:09Z'), 9)
  assert.equal(secondsBetween('2026-11-10T01:00:09Z', '2026-11-10T01:00:00Z'), 0)
  assert.equal(secondsBetween(null, '2026-11-10T01:00:00Z'), null)
  assert.equal(secondsBetween('nope', 'nope'), null)
})
