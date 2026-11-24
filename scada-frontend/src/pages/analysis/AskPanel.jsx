import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import LinearProgress from '@mui/material/LinearProgress'
import MenuItem from '@mui/material/MenuItem'
import Snackbar from '@mui/material/Snackbar'
import TextField from '@mui/material/TextField'
import IconButton from '@mui/material/IconButton'
import SendOutlined from '@mui/icons-material/SendOutlined'
import LastPageRounded from '@mui/icons-material/LastPageRounded'
import { createQuestion, fetchQuestion, fetchQuestions } from '@/api/analysis'
import { apiErrorMessage } from '@/api/client'
import { useTranslation } from '@/i18n'
import {
  AUDIENCES, MAX_QUESTION_CHARS, POLL_WAIT_SECONDS, isFinal, newQuestionUuid, nextPollDelay,
  normalizeQuestion, questionProblem, secondsBetween,
} from './questionState.js'
import styles from './AnalysisPage.module.css'

const QUESTIONS_KEY = ['analysis', 'questions']
const questionKey = (id) => ['analysis', 'question', id]
const HISTORY_SIZE = 10

const STATUS_TONE = { pending: 'warn', answered: 'ok', failed: 'crit' }
const STATUS_LABEL = { pending: 'Waiting', answered: 'Answered', failed: 'Failed' }

function StatusChip({ status }) {
  const tr = useTranslation()
  return <span className={`${styles.pill} ${styles[`pill_${STATUS_TONE[status] ?? 'muted'}`]}`}>{tr(STATUS_LABEL[status] ?? status)}</span>
}

/** Seconds since `since` (ms), ticking once a second while `active`. */
function useElapsed(since, active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
}

function AnswerView({ question, elapsed, onFollowUp, onRetry }) {
  const tr = useTranslation()
  const q = normalizeQuestion(question)
  const took = secondsBetween(q.askedAt, q.answeredAt)

  if (q.status === 'pending') {
    return (
      <div className={styles.answer} aria-live="polite">
        <div className={styles.asked}>{q.text}</div>
        <LinearProgress />
        <div className={styles.muted}>
          {tr('Waiting for the AI… {seconds} s. It can take a minute; you can leave this page open.', { seconds: elapsed })}
        </div>
      </div>
    )
  }
  if (q.status === 'failed') {
    return (
      <div className={styles.answer} aria-live="polite">
        <div className={styles.asked}>{q.text}</div>
        <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => onRetry(q.text)}>{tr('Ask again')}</Button>}>
          {tr(q.failure)}
        </Alert>
      </div>
    )
  }
  return (
    <div className={styles.answer} aria-live="polite">
      <div className={styles.asked}>{q.text}</div>
      <div className={styles.answerText}>{q.answer}</div>
      {q.keyNumbers.length > 0 && (
        <div className={styles.block}>
          <div className={styles.blockTitle}>{tr('Key numbers')}</div>
          <div className={styles.chips}>{q.keyNumbers.map((k) => <Chip key={k} size="small" variant="outlined" label={k} />)}</div>
        </div>
      )}
      {q.recommendations.length > 0 && (
        <div className={styles.block}>
          <div className={styles.blockTitle}>{tr('Recommendations')}</div>
          <ul className={styles.bullets}>{q.recommendations.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      {q.followUps.length > 0 && (
        <div className={styles.block}>
          <div className={styles.blockTitle}>{tr('Ask next')}</div>
          <div className={styles.chips}>
            {q.followUps.map((f) => <Chip key={f} size="small" color="primary" variant="outlined" label={f} onClick={() => onFollowUp(f)} />)}
          </div>
        </div>
      )}
      <div className={styles.muted}>
        {[
          took != null ? tr('Answered in {seconds} s', { seconds: took }) : null,
          q.model,
          q.dataUsed.length ? `${tr('Data')}: ${q.dataUsed.join(', ')}` : null,
        ].filter(Boolean).join(' · ')}
      </div>
    </div>
  )
}

/** Question box + answer + recent questions (route /analysis). */
export default function AskPanel({ onCollapse }) {
  const tr = useTranslation()
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [audience, setAudience] = useState(AUDIENCES[0])
  const [problem, setProblem] = useState('')
  const [snack, setSnack] = useState(null)
  const [activeId, setActiveId] = useState(null)
  const activeSince = useRef(null)
  // One uuid per distinct text: a retry after a network error re-sends the same uuid, so the
  // backend returns the stored question instead of asking the AI twice.
  const uuidFor = useRef({ text: '', uuid: '' })
  const inputRef = useRef(null)

  const activate = (id) => {
    activeSince.current = Date.now()
    setActiveId(id)
  }

  const create = useMutation({
    mutationFn: createQuestion,
    onSuccess: (question) => {
      uuidFor.current = { text: '', uuid: '' }
      queryClient.setQueryData(questionKey(question.question_uuid), question)
      queryClient.invalidateQueries({ queryKey: QUESTIONS_KEY })
      activate(question.question_uuid)
      setText('')
    },
    onError: (err) => setSnack(apiErrorMessage(err, tr('The question could not be sent.'))),
  })

  const active = useQuery({
    queryKey: questionKey(activeId),
    queryFn: () => fetchQuestion(activeId, POLL_WAIT_SECONDS),
    enabled: Boolean(activeId),
    retry: 0,
    refetchInterval: (query) =>
      nextPollDelay({
        question: query.state.data,
        hadError: query.state.status === 'error',
        askedAtMs: activeSince.current ?? undefined,
      }),
  })

  const history = useQuery({
    queryKey: QUESTIONS_KEY,
    queryFn: () => fetchQuestions({ limit: HISTORY_SIZE }),
  })

  const finished = isFinal(active.data)
  useEffect(() => {
    if (finished) queryClient.invalidateQueries({ queryKey: QUESTIONS_KEY })
  }, [finished, queryClient])

  const waiting = Boolean(activeId) && !finished
  const elapsed = useElapsed(activeSince.current, waiting)

  const submit = (override) => {
    const value = typeof override === 'string' ? override : text
    const issue = questionProblem(value)
    if (issue) {
      setProblem(issue)
      return
    }
    setProblem('')
    const trimmed = value.trim()
    if (uuidFor.current.text !== trimmed) uuidFor.current = { text: trimmed, uuid: newQuestionUuid() }
    create.mutate({ question: trimmed, audience, waitSeconds: 5, questionUuid: uuidFor.current.uuid })
  }

  const openFromHistory = (item) => {
    queryClient.setQueryData(questionKey(item.question_uuid), item)
    activate(item.question_uuid)
  }

  const useFollowUp = (value) => {
    setText(value)
    setProblem('')
    inputRef.current?.focus()
  }

  return (
    <section className={styles.ask} aria-label={tr('Ask the AI')}>
      <div className={styles.askHead}>
        <h2 className={styles.panelTitle}>{tr('Ask the AI')}</h2>
        {onCollapse && (
          <IconButton size="small" aria-label={tr('Hide Ask the AI')} title={tr('Hide Ask the AI')} onClick={onCollapse}>
            <LastPageRounded fontSize="small" />
          </IconButton>
        )}
      </div>
      <TextField
        inputRef={inputRef}
        multiline
        minRows={3}
        maxRows={8}
        fullWidth
        value={text}
        placeholder={tr('e.g. Why is Temp 1 above its limit?')}
        onChange={(e) => { setText(e.target.value); if (problem) setProblem('') }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit() } }}
        error={Boolean(problem)}
        helperText={problem ? tr(problem) :`${text.length}/${MAX_QUESTION_CHARS}`}
        slotProps={{ htmlInput: { maxLength: MAX_QUESTION_CHARS, 'aria-label': tr('Your question') } }}
      />
      <div className={styles.askRow}>
        <TextField select size="small" label={tr('Answer for')} value={audience} onChange={(e) => setAudience(e.target.value)} className={styles.audience}>
          {AUDIENCES.map((a) => <MenuItem key={a} value={a}>{tr(a.charAt(0).toUpperCase() + a.slice(1))}</MenuItem>)}
        </TextField>
        <Button variant="contained" endIcon={<SendOutlined />} onClick={() => submit()} disabled={create.isPending || !text.trim()}>
          {create.isPending ? tr('Sending…') : tr('Ask')}
        </Button>
      </div>
      <div className={styles.muted}>{tr('Ctrl+Enter to send')}</div>

      {active.data && <AnswerView question={active.data} elapsed={elapsed} onFollowUp={useFollowUp} onRetry={(t) => submit(t)} />}
      {active.isError && waiting && (
        <Alert severity="info">{apiErrorMessage(active.error, tr('Lost contact with the analysis service. Retrying…'))}</Alert>
      )}

      <h3 className={styles.subTitle}>{tr('Recent questions')}</h3>
      {history.data?.items?.length ? (
        <ul className={styles.history}>
          {history.data.items.map((item) => (
            <li key={item.question_uuid}>
              <button type="button" className={`${styles.historyItem} ${item.question_uuid === activeId ? styles.historyActive : ''}`} onClick={() => openFromHistory(item)}>
                <span className={styles.historyText}>{item.question}</span>
                <span className={styles.historyMeta}>
                  <StatusChip status={item.status} /> {dayjs(item.ask_at).format('DD/MM HH:mm')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.muted}>{history.isLoading ? tr('Loading…') : tr('No questions yet.')}</div>
      )}

      <Snackbar open={Boolean(snack)} autoHideDuration={6000} onClose={() => setSnack(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="error" onClose={() => setSnack(null)} variant="filled">{snack}</Alert>
      </Snackbar>
    </section>
  )
}
