import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import FormControl from '@mui/material/FormControl'
import ListItemText from '@mui/material/ListItemText'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'

import ReportBlock from './ReportBlock'
import SourceStatus from '@/components/SourceStatus/SourceStatus'
import { fetchBatchProduction } from '@/api/reports'
import { apiErrorMessage } from '@/api/client'
import { useTranslation } from '@/i18n'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { fmtDateTime, fmtNumber, fmtPercent, isMultiSource } from '../reportFormat'
import { DEFAULT_PRESET, PRESETS, describeRange, filtersFromParams, paramsFromFilters, resolveRange } from '../reportRange'
import { mergeParams } from '../trendParams'
import { BP_KEYS, BP_PREFIX, GROUPS, batchKey, filterByLocation, locationOptions, lossPercent } from '../batchProduction'
import styles from './blocks.module.css'
import bar from '../ReportFilterBar.module.css'

/**
 * BatchProduction — one row per batch: how many Sticks, Packs and Cartons were
 * counted, how many were lost, and the share lost (the plant's
 * `v_batch_production_summary` view).
 *
 * It carries its own Location and date-range filters, apart from the report's
 * filter bar, so it fetches for itself like the raw log does. They live in the
 * URL as `bp_*`, so a shared link reproduces them. Location is narrowed here,
 * off the rows, which also keeps the picker's choices to what the data holds.
 */
export default function BatchProduction({ block }) {
  const tr = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)

  const [filters, setFilters] = useState(() =>
    filtersFromParams(searchParams, DEFAULT_PRESET, BP_PREFIX))
  // Bumped by Run: a preset such as "last 7 days" is resolved against the clock,
  // so asking again has to resolve it again or newer batches stay outside it.
  const [revision, setRevision] = useState(0)

  const update = (patch) => {
    const next = { ...filters, ...patch }
    setFilters(next)
    setSearchParams(
      (curr) => mergeParams(curr, paramsFromFilters(next, BP_PREFIX), BP_KEYS),
      { replace: true },
    )
  }

  const [start, end] = useMemo(
    () => resolveRange(filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filters.preset, filters.start, filters.end, revision],
  )
  const ready = !!(start?.isValid() && end?.isValid())

  const query = useQuery({
    queryKey: ['report', 'batch-production', selectionKey, start?.valueOf(), end?.valueOf(), revision],
    queryFn: () => fetchBatchProduction({ start, end }),
    enabled: ready,
    placeholderData: keepPreviousData,
  })

  const all = useMemo(() => query.data?.rows ?? [], [query.data])
  const options = useMemo(() => locationOptions(all, filters.locations), [all, filters.locations])
  const rows = useMemo(() => filterByLocation(all, filters.locations), [all, filters.locations])
  const multiSource = isMultiSource(rows)
  const multiLocation = new Set(rows.map((r) => r.location ?? '')).size > 1

  // Stated on the block itself: the filter row is hidden on paper.
  const note = ready
    ? [
        tr('{count} batches', { count: rows.length }),
        describeRange(start, end),
        filters.locations.join(', ') || tr('All locations'),
      ].join(' · ')
    : undefined

  const choosePreset = (preset) =>
    // Custom starts from the window already on screen, not from two blank fields.
    update(preset === 'custom' ? { preset, start, end } : { preset, start: null, end: null })

  return (
    <div className={styles.batch}>
      <div className={`${bar.bar} report-filters`}>
        <div className={bar.group}>
          <span className={bar.label}>{tr('Location')}</span>
          <FormControl size="small" className={bar.select}>
            <Select
              multiple
              displayEmpty
              value={filters.locations}
              onChange={(e) => update({ locations: e.target.value })}
              renderValue={(v) => (v.length ? v.join(', ') : tr('All locations'))}
              inputProps={{ 'aria-label': tr('Location') }}
            >
              {options.map((loc) => (
                <MenuItem key={loc} value={loc}>
                  <Checkbox size="small" checked={filters.locations.includes(loc)} />
                  <ListItemText primary={loc} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </div>

        <div className={bar.group}>
          <span className={bar.label}>{tr('Range')}</span>
          <FormControl size="small" className={bar.preset}>
            <Select
              value={filters.preset}
              onChange={(e) => choosePreset(e.target.value)}
              inputProps={{ 'aria-label': tr('Range') }}
            >
              {Object.entries(PRESETS).map(([key, p]) => (
                <MenuItem key={key} value={key}>{tr(p.label)}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </div>

        {filters.preset === 'custom' && (
          <div className={bar.group}>
            <DateTimePicker
              value={filters.start}
              onChange={(v) => update({ start: v })}
              format="DD/MM/YYYY HH:mm"
              ampm={false}
              slotProps={{ textField: { size: 'small', className: bar.picker } }}
            />
            <span className={bar.sep}>–</span>
            <DateTimePicker
              value={filters.end}
              onChange={(v) => update({ end: v })}
              format="DD/MM/YYYY HH:mm"
              ampm={false}
              slotProps={{ textField: { size: 'small', className: bar.picker } }}
            />
          </div>
        )}

        <Button size="small" variant="outlined" loading={query.isFetching} onClick={() => setRevision((n) => n + 1)}>
          {tr('Run')}
        </Button>
      </div>

      <ReportBlock title={tr(block?.title ?? 'Batch Production Summary')} note={note}>
        {query.error && (
          <p className={styles.warning}>{apiErrorMessage(query.error, query.error.message)}</p>
        )}
        <SourceStatus sources={query.data?.sources} />
        {query.data?.truncated && (
          <p className={styles.warning}>{tr('Showing the newest batches only. Narrow the window to see older ones.')}</p>
        )}

        {!query.error && rows.length === 0 ? (
          <p className={styles['block__empty']}>
            {query.isLoading ? tr('Loading…') : tr('No batches in this window.')}
          </p>
        ) : rows.length > 0 && (
          <div className={styles['table__scroll']}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th rowSpan={2}>{tr('Batch')}</th>
                  {multiSource && <th rowSpan={2}>{tr('Source')}</th>}
                  {multiLocation && <th rowSpan={2}>{tr('Location')}</th>}
                  <th rowSpan={2}>{tr('Start')}</th>
                  <th rowSpan={2}>{tr('End')}</th>
                  {GROUPS.map((g) => (
                    <th key={g.key} colSpan={3} scope="colgroup" className={`${styles['batch__group']} ${styles['batch__edge']}`}>
                      {tr(g.label)}
                    </th>
                  ))}
                </tr>
                <tr>
                  {GROUPS.flatMap((g) => [
                    <th key={`${g.key}-total`} className={`${styles['table__num']} ${styles['batch__edge']}`}>{tr('Total')}</th>,
                    <th key={`${g.key}-loss`} className={styles['table__num']}>{tr('Loss')}</th>,
                    <th key={`${g.key}-pct`} className={styles['table__num']}>{tr('% Loss')}</th>,
                  ])}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={batchKey(r)}>
                    <td className={styles['matrix__batch']}>{r.batch_id ?? '—'}</td>
                    {multiSource && <td>{r.datasource_name ?? '—'}</td>}
                    {multiLocation && <td>{r.location ?? '—'}</td>}
                    <td>{fmtDateTime(r.created_at)}</td>
                    <td>{fmtDateTime(r.updated_at)}</td>
                    {GROUPS.flatMap((g) => [
                      <td key={`${g.key}-total`} className={`${styles['table__num']} ${styles['batch__edge']}`}>
                        {fmtNumber(r[g.key])}
                      </td>,
                      <td key={`${g.key}-loss`} className={styles['table__num']}>
                        {fmtNumber(r[`${g.key}_loss`])}
                      </td>,
                      <td key={`${g.key}-pct`} className={styles['table__num']}>
                        {fmtPercent(lossPercent(r[g.key], r[`${g.key}_loss_percent`]), 2)}
                      </td>,
                    ])}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ReportBlock>
    </div>
  )
}
