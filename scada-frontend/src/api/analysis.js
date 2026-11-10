import { apiClient } from './client'

/**
 * Analysis page API (backend: scada-mml-backend/analysis.py).
 *
 * Questions are asynchronous: createQuestion() returns at once with the stored question
 * (status 'pending' unless the AI answered within `waitSeconds`), then fetchQuestion()
 * long-polls it. The browser's request timeout is 10 s, so waits are capped at 8 s.
 */
export const MAX_WAIT_SECONDS = 8

/**
 * Latest AI brief / triage per line, recent root causes, latest KPI per metric and
 * alarm groups from the synced tobacco_ext tables:
 * { datasource_id, brief[], triage[], root_causes[], kpis[], alarm_groups[], missing[] }.
 */
export async function fetchOverview() {
  const { data } = await apiClient.get('/analysis/overview')
  return data
}

/**
 * Ask a question. `questionUuid` makes a retry idempotent (same uuid + same text returns
 * the stored question instead of asking the AI twice).
 * Returns { question_uuid, question, answer, audience, wait_seconds, ask_at, answer_at,
 *           status: 'pending' | 'answered' | 'failed', error, result }.
 */
export async function createQuestion({ question, audience = 'engineer', waitSeconds = 5, questionUuid }) {
  const { data } = await apiClient.post('/analysis/questions', {
    question,
    audience,
    wait_seconds: waitSeconds,
    question_uuid: questionUuid || undefined,
  })
  return data
}

/** Long-poll one question; resolves after at most `waitSeconds` (or at once when final). */
export async function fetchQuestion(questionUuid, waitSeconds = MAX_WAIT_SECONDS) {
  const { data } = await apiClient.get(`/analysis/questions/${questionUuid}`, {
    params: { wait_seconds: waitSeconds },
  })
  return data
}

/** The signed-in user's questions, newest first: { items, next_before }. */
export async function fetchQuestions({ limit = 20, before } = {}) {
  const params = { limit }
  if (before) params.before = before
  const { data } = await apiClient.get('/analysis/questions', { params })
  return data
}
