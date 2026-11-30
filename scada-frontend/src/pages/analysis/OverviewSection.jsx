import dayjs from 'dayjs'
import { useTranslation } from '@/i18n'
import KpiSlider from './KpiSlider.jsx'
import {
  CAUSE_KEYS, PATTERN_KEYS, TRIAGE_KEYS, contentItems, contentText, isStale, severityTone,
} from './overviewModel.js'
import styles from './AnalysisPage.module.css'

const fmt = (iso) => (iso ? dayjs(iso).format('DD/MM HH:mm') : '—')

function Panel({ title, stamp, children }) {
  const tr = useTranslation()
  const stale = stamp ? isStale(stamp) : false
  return (
    <section className={styles.panel}>
      <header className={styles.panelHead}>
        <h2 className={styles.panelTitle}>{tr(title)}</h2>
        {stamp && (
          <span className={`${styles.muted} ${stale ? styles.stale : ''}`} title={stale ? tr('This data may be out of date.') : undefined}>
            {tr('Updated')} {fmt(stamp)}
          </span>
        )}
      </header>
      {children}
    </section>
  )
}

// Shown instead of a panel's "not synced yet" text when the Line filter is what emptied it.
const NO_LINE_DATA = 'No data for the selected line.'

const Empty = ({ children }) => <div className={styles.muted}>{children}</div>

function Bullets({ items }) {
  return items.length ? <ul className={styles.bullets}>{items.map((t, i) => <li key={`${i}-${t}`}>{t}</li>)}</ul> : null
}

function BriefPanel({ rows, filtered }) {
  const tr = useTranslation()
  const none = (msg) => tr(filtered ? NO_LINE_DATA : msg)
  return (
    <Panel title="Executive brief" stamp={rows[0]?.generated_at}>
      {rows.length === 0 && <Empty>{none('No executive brief has been synced yet.')}</Empty>}
      {rows.map((r) => (
        <article key={`${r.line}-${r.range_to}`} className={styles.card}>
          <div className={styles.cardHead}>
            <span className={styles.line}>{r.line}</span>
            {r.source && <span className={styles.muted}>{r.source}</span>}
          </div>
          {r.headline && <div className={styles.headline}>{r.headline}</div>}
          {r.summary && <p className={styles.bodyText}>{r.summary}</p>}
          <div className={styles.muted}>{fmt(r.range_from)} – {fmt(r.range_to)}</div>
        </article>
      ))}
    </Panel>
  )
}

function TriagePanel({ rows, filtered }) {
  const tr = useTranslation()
  const none = (msg) => tr(filtered ? NO_LINE_DATA : msg)
  return (
    <Panel title="Triage" stamp={rows[0]?.generated_at}>
      {rows.length === 0 && <Empty>{none('No triage has been synced yet.')}</Empty>}
      {rows.map((r) => (
        <article key={`${r.line}-${r.range_to}`} className={styles.card}>
          <div className={styles.cardHead}>
            <span className={styles.line}>{r.line}</span>
            {r.source && <span className={styles.muted}>{r.source}</span>}
          </div>
          {r.headline && <div className={styles.headline}>{r.headline}</div>}
          <Bullets items={contentItems(r.content, TRIAGE_KEYS)} />
          <Bullets items={contentItems(r.content, PATTERN_KEYS)} />
        </article>
      ))}
    </Panel>
  )
}

function KpiPanel({ rows, filtered }) {
  const tr = useTranslation()
  const none = (msg) => tr(filtered ? NO_LINE_DATA : msg)
  return (
    <Panel title="KPIs" stamp={rows[0]?.generated_at}>
      {rows.length === 0 ? <Empty>{none('No KPI values have been synced yet.')}</Empty> : <KpiSlider rows={rows} />}
    </Panel>
  )
}

function AlarmPanel({ rows, filtered }) {
  const tr = useTranslation()
  const none = (msg) => tr(filtered ? NO_LINE_DATA : msg)
  return (
    <Panel title="Alarm groups" stamp={rows[0]?.generated_at}>
      {rows.length === 0 ? <Empty>{none('No alarm groups have been synced yet.')}</Empty> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{tr('Severity')}</th><th>{tr('Alarm')}</th><th>{tr('Line')}</th>
                <th>{tr('Count')}</th><th>{tr('Last seen')}</th><th>{tr('Acknowledged')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.alarm_group_id}>
                  <td><span className={`${styles.pill} ${styles[`pill_${severityTone(a.severity)}`]}`}>{a.severity ?? '—'}</span></td>
                  <td>{a.message ?? '—'}{a.devices?.length ? <div className={styles.muted}>{a.devices.join(', ')}</div> : null}</td>
                  <td>{a.line ?? '—'}</td>
                  <td>{a.occurrences ?? '—'}</td>
                  <td>{fmt(a.last_at)}</td>
                  <td>{a.acknowledged ? (a.acknowledged_by ?? tr('Yes')) : tr('No')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function RootCausePanel({ rows, filtered }) {
  const tr = useTranslation()
  const none = (msg) => tr(filtered ? NO_LINE_DATA : msg)
  return (
    <Panel title="Root causes" stamp={rows[0]?.generated_at}>
      {rows.length === 0 && <Empty>{none('No root-cause analysis yet. The API writes one only for important incidents.')}</Empty>}
      {rows.map((r) => {
        const items = contentItems(r.content, CAUSE_KEYS)
        const textBody = contentText(r.content)
        return (
          <article key={r.alarm_group_id} className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.line}>{r.line ?? r.alarm_group_id}</span>
              <span className={styles.muted}>{r.alarm_group_id}</span>
            </div>
            {textBody && <p className={styles.bodyText}>{textBody}</p>}
            <Bullets items={items} />
          </article>
        )
      })}
    </Panel>
  )
}

/** The tobacco_ext panels: KPIs, brief, triage, alarm groups, root causes. */
export default function OverviewSection({ overview, filtered = false }) {
  const tr = useTranslation()
  return (
    <div className={styles.overview}>
      <KpiPanel rows={overview.kpis ?? []} filtered={filtered} />
      {overview.missing?.length > 0 && (
        <div className={styles.notice}>
          {tr('These tables are missing in the datasource: {tables}', { tables: overview.missing.join(', ') })}
        </div>
      )}
      <BriefPanel rows={overview.brief ?? []} filtered={filtered} />
      <TriagePanel rows={overview.triage ?? []} filtered={filtered} />
      <AlarmPanel rows={overview.alarm_groups ?? []} filtered={filtered} />
      <RootCausePanel rows={overview.root_causes ?? []} filtered={filtered} />
    </div>
  )
}
