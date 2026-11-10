import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import { fetchOverview } from '@/api/analysis'
import { apiErrorMessage } from '@/api/client'
import { useTranslation } from '@/i18n'
import AskPanel from './analysis/AskPanel.jsx'
import OverviewSection from './analysis/OverviewSection.jsx'
import { latestGenerated } from './analysis/overviewModel.js'
import styles from './analysis/AnalysisPage.module.css'

/**
 * AnalysisPage — AI analysis of the synced tobacco_ext data (route: /analysis).
 * Left: the latest executive brief, triage, KPIs, alarm groups and root causes read from the
 * configured datasource. Right: ask the AI a question; the backend relays it to the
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
        <Button size="small" onClick={() => overview.refetch()} disabled={overview.isFetching}>
          {overview.isFetching ? tr('Refreshing…') : tr('Refresh')}
        </Button>
      </div>

      <div className={styles.layout}>
        <div className={styles.main}>
          {overview.isLoading && <CircularProgress size={24} aria-label={tr('Loading…')} />}
          {overview.isError && (
            <Alert severity="warning">{apiErrorMessage(overview.error, tr('The Tobacco data could not be loaded.'))}</Alert>
          )}
          {overview.data && <OverviewSection overview={overview.data} />}
        </div>
        <aside className={styles.side}>
          <AskPanel />
        </aside>
      </div>
    </div>
  )
}
