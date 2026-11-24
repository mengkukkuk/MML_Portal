import { Fragment, useRef, useState } from 'react'
import dayjs from 'dayjs'
import IconButton from '@mui/material/IconButton'
import ChevronLeftRounded from '@mui/icons-material/ChevronLeftRounded'
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded'
import { useTranslation } from '@/i18n'
import { KPI_PAGE_SIZE, clampPage, formatValue, paginate } from './overviewModel.js'
import styles from './AnalysisPage.module.css'

const SWIPE_PX = 48
const fmt = (iso) => (iso ? dayjs(iso).format('DD/MM HH:mm') : '—')

// Untranslated metric keys are snake_case: let them wrap after an underscore, not mid-word.
const breakable = (text) =>
  String(text).split(/(?<=_)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)

function KpiCard({ kpi, order }) {
  const tr = useTranslation()
  return (
    <div className={styles.kpi} style={{ '--i': order }}>
      <div className={styles.kpiLabel} title={kpi.metric}>{breakable(tr(kpi.metric))}</div>
      <div className={styles.kpiBody}>
        <div className={styles.kpiValue}>
          {formatValue(kpi.value)}
          {kpi.unit && kpi.value != null && kpi.value !== '' && <span className={styles.kpiUnit}>{kpi.unit}</span>}
        </div>
        <div className={styles.kpiMeta}>{kpi.line} · {fmt(kpi.ts)}</div>
      </div>
    </div>
  )
}

/**
 * KpiSlider — the KPI cards as a slide container: one slide = 15 cards (3 rows x 5 columns),
 * with arrows, dots, swipe and ←/→ keys to move between slides. Narrow containers drop to
 * 4/3/2 columns, so a slide just grows taller. Off-screen slides are inert (not focusable,
 * hidden from screen readers).
 */
export default function KpiSlider({ rows }) {
  const tr = useTranslation()
  const pages = paginate(rows, KPI_PAGE_SIZE)
  const [requested, setRequested] = useState(0)
  const swipeFrom = useRef(null)

  const count = pages.length
  const current = clampPage(requested, count)
  const go = (index) => setRequested(clampPage(index, count))

  const from = current * KPI_PAGE_SIZE + 1
  const to = Math.min(rows.length, (current + 1) * KPI_PAGE_SIZE)

  const onKeyDown = (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1) }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1) }
  }
  const onPointerDown = (e) => { swipeFrom.current = e.clientX }
  const onPointerUp = (e) => {
    if (swipeFrom.current == null) return
    const delta = e.clientX - swipeFrom.current
    swipeFrom.current = null
    if (Math.abs(delta) >= SWIPE_PX) go(current + (delta < 0 ? 1 : -1))
  }

  return (
    <div className={styles.slider} aria-roledescription="carousel" aria-label={tr('KPIs')}>
      <div
        className={styles.viewport}
        tabIndex={count > 1 ? 0 : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { swipeFrom.current = null }}
      >
        <div className={styles.track} style={{ transform: `translateX(-${current * 100}%)` }}>
          {pages.map((page, p) => (
            <div
              key={p}
              className={styles.slide}
              role="group"
              aria-roledescription="slide"
              aria-label={tr('Page {n} of {total}', { n: p + 1, total: count })}
              aria-hidden={p !== current}
              inert={p !== current}
            >
              {page.map((k, i) => <KpiCard key={`${k.line}-${k.metric}`} kpi={k} order={i} />)}
            </div>
          ))}
        </div>
      </div>

      {count > 1 && (
        <div className={styles.sliderNav}>
          <span className={styles.muted} aria-live="polite">
            {tr('{from}–{to} of {total}', { from, to, total: rows.length })}
          </span>
          <div className={styles.dots}>
            {pages.map((_, p) => (
              <button
                key={p}
                type="button"
                className={`${styles.dot} ${p === current ? styles.dotActive : ''}`}
                aria-label={tr('Go to page {n}', { n: p + 1 })}
                aria-current={p === current ? 'true' : undefined}
                onClick={() => go(p)}
              />
            ))}
          </div>
          <div className={styles.arrows}>
            <IconButton size="small" aria-label={tr('Previous page')} disabled={current === 0} onClick={() => go(current - 1)}>
              <ChevronLeftRounded fontSize="small" />
            </IconButton>
            <IconButton size="small" aria-label={tr('Next page')} disabled={current === count - 1} onClick={() => go(current + 1)}>
              <ChevronRightRounded fontSize="small" />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  )
}
