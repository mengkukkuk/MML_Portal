import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Popover from '@mui/material/Popover'
import FormControl from '@mui/material/FormControl'
import Select from '@mui/material/Select'
import MenuItem from '@mui/material/MenuItem'
import SettingsIcon from '@mui/icons-material/Settings'
import EditIcon from '@mui/icons-material/Edit'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import CloseIcon from '@mui/icons-material/Close'
import EChart from '@/components/charts/EChart'
import { fetchSchemaValues } from '@/api/schema'
import {
  usePanelSeries, buildSeriesList, computeSeriesAlerts, POLL_INTERVALS, TIME_RANGES,
} from './usePanelSeries'
import { usePanelPolling } from './usePanelPolling'
import {
  buildGenericOption, buildGaugeOption, buildStatSparklineOption, buildTableRows,
  thresholdColor, fmtValue, textScaleOf, scaleFonts, alertPillText, gaugeParamsFor,
} from './options'
import styles from './LivePanel.module.css'
import MoveToPage from './MoveToPage'
import { nullTextFor } from '@/components/mimic/nullText'

// A series' printed value: the configured word while its newest row is NULL,
// else the formatted reading, else an em dash before anything has arrived.
function shownValue(s, decimals) {
  if (s.nullText != null) return s.nullText
  return s.latest ? fmtValue(s.latest.value, decimals, s.labels) : '—'
}

/**
 * LivePanel — a single self-polling tile in the Live dashboard grid.
 *
 * Chrome + render-tree only: all data derivation lives in usePanelSeries
 * (source dispatch, cartesian expansion, math transform, units) and
 * usePanelPolling (TanStack Query wrapper: 9-field key + refreshSignal,
 * seed/poll accumulator, retry-after-4s). This component wires the two
 * together into the hydrated seriesList, then switches on vizType to render
 * stat / table / gauge small-multiples or a single generic <EChart>.
 *
 * The panel-edit dialog itself is Phase 6 (PanelEditorDialog) — the gear
 * popover's Edit/Duplicate/Delete rows just forward to the onEdit/
 * onDuplicate/onDelete callback props, same as Vue's emit('edit', panel) etc.
 */
export default function LivePanel({
  panel,
  deviceName = '',
  canManage = false,
  // Narrower than canManage: operators may change poll interval without full
  // panel-edit rights (Edit/Duplicate/Delete still gate on canManage).
  canChangePollInterval = false,
  editMode = false,
  // Bumped by the Live page's Refresh button to force an immediate re-fetch.
  refreshSignal = 0,
  onEdit,
  onDuplicate,
  onDelete,
  onPollIntervalChange,
  onUpdated,
  // { page, count, onMove(n) } on a dashboard with several pages (admin), else null.
  pageMove = null,
}) {
  // Time-range selector — view-only preference, not persisted to the panel
  // record, so any viewer can widen/narrow their own window independently.
  const [rangeMinutes, setRangeMinutes] = useState(10)
  // Series-value changer — view-only override of which single filter-column
  // value a table-source panel shows. null = "use the panel's configured value".
  const [filterOverride, setFilterOverride] = useState(null)
  // All per-panel controls collapse behind a single gear button (MUI Popover,
  // not Menu, since it hosts interactive Selects that shouldn't auto-close on
  // inner clicks).
  const [gearAnchor, setGearAnchor] = useState(null)
  const gearOpen = Boolean(gearAnchor)
  const closeGear = () => setGearAnchor(null)

  const {
    vizType, opts, isTag, isTable,
    effectiveFilters, showFilterChanger,
    seriesSpecs, seriesTags, mathFn, isGeneric, showHeaderValue, unitFor,
  } = usePanelSeries(panel, { filterOverride })

  const pollSeconds = panel.poll_interval_seconds || 5

  const {
    seriesPoints, seriesLatest, seriesLimits, seriesPanelCols, resolvedSpecs, unit, error, isLoading, isFetching, isReseeding,
  } = usePanelPolling({
    panel, seriesSpecs, seriesTags, isTag, isTable, mathFn, rangeMinutes, refreshSignal, onUpdated,
  })

  // Hydrated view model for every renderer below: one entry per series with
  // its colour, resolved unit and live points/latest.
  //
  // Built from the *resolved* specs, not the configured ones: each configured
  // series fans out into one per selected source, and only the response knows
  // how many that is (the header's implicit default resolves server-side, so
  // the client can't predict the source ids).
  const specs = resolvedSpecs || seriesSpecs
  // Word printed while a series' newest row is NULL; null = option off.
  const nullText = nullTextFor(opts)
  const seriesList = useMemo(
    () => buildSeriesList(specs, {
      seriesPoints,
      seriesLatest,
      seriesLimits,
      seriesPanelCols,
      unitFor,
      deviceUnit: unit,
      boolCols: opts.boolCols,
      boolLabels: opts.boolLabels,
      nullText,
    }),
    [specs, seriesPoints, seriesLatest, seriesLimits, seriesPanelCols, unitFor, unit, opts.boolCols, opts.boolLabels, nullText],
  )
  const isMulti = seriesList.length > 1
  // Words (text columns) have no line, bar or dial to draw: charts and gauges
  // take the numeric series only, and the words ride in the header as chips.
  // Stat and Table print every series, words included.
  const plotList = useMemo(() => seriesList.filter((s) => !s.isText), [seriesList])
  const textList = useMemo(() => seriesList.filter((s) => s.isText), [seriesList])
  const plotMulti = plotList.length > 1

  // Alerts per series ({ [key]: { level, op, limit, text } }), each series
  // judged on its own row; recomputed each poll via the hydrated seriesList.
  const seriesAlertMap = useMemo(() => computeSeriesAlerts(panel, seriesList), [panel.options, seriesList])
  // Header pills for every viz type except gauge, which draws them in the dial.
  const headerAlerts = vizType === 'gauge' ? [] : seriesList.filter((s) => seriesAlertMap[s.key])

  // Single-value header (first/only series).
  const headerUnit = plotList[0]?.nullText != null ? '' : (plotList[0]?.unit || '')

  // One shared ECharts option object for the 9 "generic" viz types — pure
  // function, no hooks, memoized so <EChart notMerge> doesn't diff a fresh
  // object identity on every render that didn't actually change the data.
  // Per-panel text size steps (options.titleSize / options.textSize). The DOM
  // text reads them as CSS variables on the <article>; chart text is canvas,
  // so its fontSizes are multiplied into the ECharts option instead.
  const titleScale = textScaleOf(opts.titleSize)
  const textScale = textScaleOf(opts.textSize)

  const option = useMemo(
    () => (isGeneric ? scaleFonts(buildGenericOption(vizType, plotList, opts), textScale) : null),
    [isGeneric, vizType, plotList, opts, textScale],
  )

  const tableRows = useMemo(() => buildTableRows(seriesList, opts), [seriesList, opts])

  // Available values for the series-value changer — fetched once (view-only,
  // not polled), mirroring Vue's onMounted-only fetchSchemaValues call.
  // The values come from the panel's own configured connection, so that has
  // to be in the key — otherwise re-pointing the panel at another connection
  // would keep offering the previous connection's filter values from cache.
  const filtersQuery = useQuery({
    queryKey: ['live-panel-filter-values', panel.table_name, panel.filter_col, panel.datasource_id],
    queryFn: () => fetchSchemaValues(panel.table_name, panel.filter_col, 500, panel.datasource_id),
    enabled: showFilterChanger,
  })
  const availableFilters = filtersQuery.data || []

  const pollLabel = POLL_INTERVALS.find((it) => it.value === pollSeconds)?.label || `${pollSeconds}s`

  return (
    <article
      className={`${styles.panel} ${isReseeding ? styles['panel--reseeding'] : ''}`}
      style={{ '--title-scale': titleScale, '--text-scale': textScale }}
    >
      {/* Indeterminate bar pinned to the tile's top edge. Absolutely positioned
          so showing it never reflows the panel body — the values underneath
          stay exactly where they are while the new data lands. */}
      {(isLoading || isReseeding) && <span className={styles.panel__progress} aria-hidden="true" />}

      <header className={styles.panel__head}>
        <div className={styles.panel__titlewrap}>
          {editMode && canManage && (
            <button
              type="button"
              // "panel__drag" (unhashed, global) is load-bearing: react-grid-layout's
              // draggableHandle=".panel__drag" (LivePage.jsx) matches it via DOM
              // selector at runtime, which a CSS-Modules-hashed class name can't
              // satisfy. styles.panel__drag still supplies the visual styling.
              className={`${styles.panel__drag} panel__drag`}
              title="Drag to move"
              aria-label="Drag to move panel"
            >
              ⠿
            </button>
          )}
          <h3 className={styles.panel__title}>{panel.title}</h3>
        </div>

        <div className={styles.panel__actions}>
          {/* Heartbeat: proves the tile is live and states its cadence, so a
              steady value can't be mistaken for a frozen panel. */}
          <span
            className={`${styles.panel__live} ${isFetching ? styles['panel__live--busy'] : ''}`}
            title={`Live · refreshing every ${pollLabel}`}
          >
            <span className={styles.panel__livedot} />
            {pollLabel}
          </span>

          <button
            type="button"
            className={`${styles.panel__gear} ${gearOpen ? styles['panel__gear--active'] : ''}`}
            title="Panel settings"
            aria-label="Panel settings"
            onClick={(e) => setGearAnchor(e.currentTarget)}
          >
            <SettingsIcon fontSize="small" />
          </button>

          <Popover
            open={gearOpen}
            anchorEl={gearAnchor}
            onClose={closeGear}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { className: styles.gearpopPaper } }}
          >
            <div className={styles.gearpop}>
              {showFilterChanger && (
                <div className={styles.gearpop__row}>
                  <span className={styles.gearpop__label}>Series value</span>
                  <FormControl size="small" className={styles.gearpop__control}>
                    <Select
                      value={effectiveFilters[0] ?? ''}
                      onChange={(e) => setFilterOverride(e.target.value)}
                    >
                      {availableFilters.map((v) => (
                        <MenuItem key={v} value={v}>{v}</MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </div>
              )}

              <div className={styles.gearpop__row}>
                <span className={styles.gearpop__label}>Time range</span>
                <FormControl size="small" className={styles.gearpop__control}>
                  <Select
                    value={rangeMinutes}
                    onChange={(e) => setRangeMinutes(Number(e.target.value))}
                  >
                    {TIME_RANGES.map((it) => (
                      <MenuItem key={it.value} value={it.value}>{it.label}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </div>

              <div className={styles.gearpop__row}>
                <span className={styles.gearpop__label}>Poll interval</span>
                <FormControl size="small" className={styles.gearpop__control} disabled={!canChangePollInterval}>
                  <Select
                    value={pollSeconds}
                    disabled={!canChangePollInterval}
                    title={canChangePollInterval ? '' : 'Operator or admin only'}
                    onChange={(e) => onPollIntervalChange?.(panel, Number(e.target.value))}
                  >
                    {POLL_INTERVALS.map((it) => (
                      <MenuItem key={it.value} value={it.value}>{it.label}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </div>

              {canManage && (
                <>
                  <div className={styles.gearpop__divider} />
                  <button
                    type="button"
                    className={styles.gearpop__action}
                    onClick={() => { closeGear(); onEdit?.(panel) }}
                  >
                    <EditIcon fontSize="inherit" /> Edit panel
                  </button>
                  <button
                    type="button"
                    className={styles.gearpop__action}
                    onClick={() => { closeGear(); onDuplicate?.(panel) }}
                  >
                    <ContentCopyIcon fontSize="inherit" /> Duplicate
                  </button>
                  <button
                    type="button"
                    className={`${styles.gearpop__action} ${styles['gearpop__action--danger']}`}
                    onClick={() => { closeGear(); onDelete?.(panel) }}
                  >
                    <CloseIcon fontSize="inherit" /> Delete
                  </button>
                </>
              )}
              {canManage && <MoveToPage move={pageMove} onDone={closeGear} />}
            </div>
          </Popover>
        </div>
      </header>

      <div className={styles.panel__meta}>
        {showHeaderValue && (
          plotMulti ? (
            plotList.map((s) => (
              <span key={s.key} className={styles.panel__chip}>
                <span className={styles.panel__chipdot} style={{ background: s.color }} />
                {shownValue(s, opts.decimals)}{s.unit && s.nullText == null ? ` ${s.unit}` : ''}
              </span>
            ))
          ) : (
            <>
              <span className={styles.panel__num}>{plotList[0] ? shownValue(plotList[0], opts.decimals) : '—'}</span>
              <span className={styles.panel__unit}>{headerUnit}</span>
            </>
          )
        )}
        {vizType !== 'stat' && vizType !== 'table' && textList.map((s) => (
          <span key={s.key} className={`${styles.panel__chip} ${styles['panel__chip--text']}`} title={s.label}>
            <span className={styles.panel__chiplabel}>{s.label}</span>
            {shownValue(s)}
          </span>
        ))}
      </div>

      {error && <p className={styles.panel__error}>{error}</p>}

      {headerAlerts.length > 0 && (
        <div className={styles.panel__alerts} role="status">
          {headerAlerts.map((s) => {
            const alert = seriesAlertMap[s.key]
            return (
              <span
                key={s.key}
                className={`${styles.panel__alert} ${styles[`panel__alert--${alert.level}`]}`}
                title={alert.text}
              >
                {s.label} · {alertPillText(alert, opts.decimals)}
              </span>
            )
          })}
        </div>
      )}

      {vizType === 'stat' && (
        <div className={`${styles.panel__stat} ${isMulti ? styles['panel__stat--multi'] : ''}`}>
          {seriesList.map((s) => (
            <div key={s.key} className={styles.panel__statrow}>
              <div
                className={`${styles.panel__statnum} ${s.isText || s.nullText != null ? styles['panel__statnum--text'] : ''}`}
                style={{ color: s.latest && s.nullText == null ? thresholdColor(s.latest.value, s.color, opts.warn, opts.crit) : 'var(--fg)' }}
              >
                {shownValue(s, opts.decimals)}
                {s.nullText == null && <span className={styles.panel__statunit}>{s.unit}</span>}
              </div>
              {isMulti && (
                <span className={styles.panel__statlabel} style={{ color: s.color }}>{s.label}</span>
              )}
              {opts.sparkline !== false && !isMulti && !s.isText && (
                <EChart
                  key={`stat-${s.key}`}
                  className={styles.panel__spark}
                  option={buildStatSparklineOption(s, 0)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {vizType === 'table' && (
        <div className={styles.panel__tablewrap}>
          <table className={styles.panel__table}>
            <thead>
              <tr>
                <th>Time</th>
                {seriesList.map((s) => (
                  <th key={s.key} style={{ color: isMulti ? s.color : undefined }}>
                    {s.label}{s.unit ? ` (${s.unit})` : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row, k) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={k}>
                  <td>{row.t}</td>
                  {row.cells.map((c, ci) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <td key={ci}>{c}</td>
                  ))}
                </tr>
              ))}
              {!tableRows.length && (
                <tr>
                  <td colSpan={seriesList.length + 1} className={styles.panel__tableempty}>No data</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {vizType === 'gauge' && (
        <div className={`${styles.panel__minis} ${plotMulti ? styles['panel__minis--multi'] : ''}`}>
          {plotList.map((s, i) => {
            const alert = seriesAlertMap[s.key] || null
            return (
              <div key={s.key} className={styles.panel__minicell} title={alert?.text}>
                <EChart
                  key={`gauge-${s.key}`}
                  className={styles.panel__minichart}
                  option={scaleFonts(buildGaugeOption(s, i, opts, plotMulti, alert), textScale)}
                />
                {plotMulti && (
                  <span className={styles.panel__minilabel} style={{ color: s.color }}>{s.label}</span>
                )}
                {alert && (
                  <span className={styles.panel__srOnly} role="status">
                    {s.label} {alertPillText(alert, gaugeParamsFor(s, opts).decimals)}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}

      {isGeneric && (
        <EChart
          key={vizType}
          className={styles.panel__chart}
          option={option}
        />
      )}
    </article>
  )
}
