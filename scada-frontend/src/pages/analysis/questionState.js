// Pure helpers for the Analysis page's question flow (no React, so node:test can cover them).

export const POLL_WAIT_SECONDS = 8 // long-poll length; the browser request timeout is 10 s
export const GIVE_UP_MS = 3 * 60 * 1000 // stop polling a question after this long
export const MAX_QUESTION_CHARS = 2000
export const AUDIENCES = ['engineer', 'executive'] // the only values the Tobacco API accepts

const FINAL = new Set(['answered', 'failed'])

/** A fresh RFC 4122 v4 uuid. crypto.randomUUID only exists in secure contexts (https/localhost). */
export function newQuestionUuid(cryptoImpl = globalThis.crypto) {
  if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') return cryptoImpl.randomUUID()
  const bytes = new Uint8Array(16)
  if (cryptoImpl && typeof cryptoImpl.getRandomValues === 'function') cryptoImpl.getRandomValues(bytes)
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const isFinal = (question) => Boolean(question) && FINAL.has(question.status)

/**
 * Milliseconds until the next poll of a question, or false to stop.
 * The request itself already long-polls, so a healthy poll repeats almost at once; after an
 * error (service down) it backs off. Polling stops when the question is final or old.
 */
export function nextPollDelay({ question, hadError = false, askedAtMs, nowMs = Date.now() }) {
  if (isFinal(question)) return false
  if (Number.isFinite(askedAtMs) && nowMs - askedAtMs > GIVE_UP_MS) return false
  return hadError ? 5000 : 400
}

/** Trim and bound-check the text before sending. Returns an error message or null. */
export function questionProblem(text) {
  const t = (text ?? '').trim()
  if (!t) return 'Type a question first.'
  if (t.length > MAX_QUESTION_CHARS) return 'The question is too long (2000 characters at most).'
  return null
}

const list = (value) => (Array.isArray(value) ? value : [])

/** One entry of key_numbers: the AI may send strings or {label, value, unit}. */
export function formatKeyNumber(item) {
  if (item == null) return ''
  if (typeof item !== 'object') return String(item)
  const label = item.label ?? item.name ?? item.metric ?? ''
  const value = item.value ?? item.number ?? ''
  const unit = item.unit ?? ''
  const tail = [value, unit].filter((x) => x !== '' && x != null).join(' ')
  return [label, tail].filter(Boolean).join(': ')
}

const FAILURE_TEXT = {
  ai_unavailable: 'The AI could not answer in time. Try again in a few minutes.',
  empty_answer: 'The AI returned no answer.',
  expired: 'No answer arrived in time.',
  service_lost: 'The analysis service no longer has this question.',
  job_unavailable: 'The analysis service no longer has this question.',
  busy: 'The analysis service is busy, try again shortly.',
}

/** English text explaining why a question failed (translate at render time). */
export function failureMessage(question) {
  if (!question || question.status !== 'failed') return ''
  const err = question.error ?? {}
  return FAILURE_TEXT[err.code] ?? err.message ?? 'The question could not be answered.'
}

/** The fields the answer view renders, with every list defaulted. */
export function normalizeQuestion(raw) {
  const result = raw?.result ?? {}
  return {
    id: raw?.question_uuid ?? '',
    text: raw?.question ?? '',
    audience: raw?.audience ?? 'engineer',
    status: raw?.status ?? 'pending',
    answer: raw?.answer ?? '',
    askedAt: raw?.ask_at ?? null,
    answeredAt: raw?.answer_at ?? null,
    keyNumbers: list(result.key_numbers).map(formatKeyNumber).filter(Boolean),
    recommendations: list(result.recommendations).map(String),
    followUps: list(result.follow_up_questions).map(String),
    dataUsed: list(result.data_used).map((d) => (typeof d === 'object' ? (d?.name ?? d?.source ?? '') : String(d))).filter(Boolean),
    model: result.ai?.model ?? null,
    failure: failureMessage(raw),
  }
}

/** Seconds between two ISO timestamps (null when either is missing). */
export function secondsBetween(startIso, endIso) {
  if (!startIso || !endIso) return null
  const s = Date.parse(startIso)
  const e = Date.parse(endIso)
  return Number.isFinite(s) && Number.isFinite(e) ? Math.max(0, Math.round((e - s) / 1000)) : null
}
