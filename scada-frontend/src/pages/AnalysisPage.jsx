import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import FormControl from '@mui/material/FormControl'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined'
import { fetchOverview } from '@/api/analysis'
import { apiErrorMessage } from '@/api/client'
import { useTranslation } from '@/i18n'
import AskPanel from './analysis/AskPanel.jsx'
import OverviewSection from './analysis/OverviewSection.jsx'
import { AnalysisMainSkeleton } from './analysis/AnalysisSkeleton.jsx'
import { readAskOpen, saveAskOpen } from './analysis/askState.js'
import { filterByLine, latestGenerated, lineOptions } from './analysis/overviewModel.js'
import styles from './analysis/AnalysisPage.module.css'

/**
 * AnalysisPage — AI analysis of the synced tobacco_ext data (route: /analysis).
 * Left: the KPI slides on top, then the latest executive brief, triage, alarm groups and root causes
 * read from the configured datasource. Right: ask the AI a question (minimisable to a slim rail); the backend relays it to the
 * tobacco-ext-sync service and the page polls until the answer (or a failure) arrives.
 */
const OVERVIEW_POLL_MS = 60_000

export default function AnalysisPage() {
  const tr = useTranslation()
  const overview = useQuery({
    queryKey: ['analysis', 'overview'],
    queryFn: fetchOverview,
    refetchInterval: OVERVIEW_POLL_MS,
    placeholderData: (previous) => previous,
  })

  const [askOpen, setAskOpen] = useState(readAskOpen)
  const toggleAsk = (open) => {
    setAskOpen(open)
    saveAskOpen(open)
  }

  // Global Line filter: one selection narrows every overview panel (client-side — the overview
  // endpoint returns all lines). Options come from the unfiltered data so the list never shrinks
  // to the current pick, and a line that vanishes on refresh falls back to "All lines".
  const [lineFilter, setLineFilter] = useState('')
  const lines = useMemo(() => lineOptions(overview.data), [overview.data])
  const activeLine = lines.includes(lineFilter) ? lineFilter : ''
  const shown = useMemo(() => filterByLine(overview.data, activeLine), [overview.data, activeLine])

  const updated = overview.data ? latestGenerated(overview.data) : null

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div>
          <h1 className={styles.title}>{tr('Analysis')}</h1>
          <div className={styles.sub}>
            {updated
              ? tr('Latest synced data: {time}', { time: dayjs(updated).format('DD/MM/YYYY HH:mm') })
              : tr('AI analysis of the synced Tobacco data')}
          </div>
        </div>
        <div className={styles.headActions}>
          {lines.length > 0 && (
            <label className={styles.filter}>
              <span className={styles.filterLabel}>{tr('Line')}</span>
              <FormControl size="small" className={styles.filterSelect}>
                <Select
                  value={activeLine}
                  displayEmpty
                  onChange={(e) => setLineFilter(e.target.value)}
                  inputProps={{ 'aria-label': tr('Line') }}
                >
                  <MenuItem value="">{tr('All lines')}</MenuItem>
                  {lines.map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
                </Select>
              </FormControl>
            </label>
          )}
          <Button size="small" onClick={() => overview.refetch()} disabled={overview.isFetching}>
            {overview.isFetching ? tr('Refreshing…') : tr('Refresh')}
          </Button>
        </div>
      </div>

      <div className={`${styles.layout} ${askOpen ? '' : styles.layoutClosed}`}>
        <div className={styles.main}>
          {overview.isLoading && <AnalysisMainSkeleton />}
          {overview.isError && (
            <Alert severity="warning">{apiErrorMessage(overview.error, tr('The Tobacco data could not be loaded.'))}</Alert>
          )}
          {shown && <OverviewSection overview={shown} filtered={!!activeLine} />}
        </div>
        <aside className={`${styles.side} ${askOpen ? '' : styles.sideClosed}`}>
          {/* Stays mounted while minimised so a draft question and a pending answer survive. */}
          <div className={styles.askBody} hidden={!askOpen}>
            <AskPanel onCollapse={() => toggleAsk(false)} />
          </div>
          {!askOpen && (
            <button type="button" className={styles.rail} onClick={() => toggleAsk(true)} aria-label={tr('Show Ask the AI')} title={tr('Show Ask the AI')}>
              <AutoAwesomeOutlined fontSize="small" className={styles.railIcon} />
              <span className={styles.railLabel}>{tr('Ask the AI')}</span>
            </button>
          )}
        </aside>
      </div>
    </div>
  )
}
