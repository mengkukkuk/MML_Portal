import dayjs from 'dayjs'

/**
 * Date-range presets, shared by the filter bar, the URL serialiser and the
 * template defaults.
 *
 * A preset is stored in the URL by *name*, not as resolved timestamps, so a
 * bookmarked "last 7 days" report keeps meaning the last 7 days tomorrow. Only
 * `custom` pins absolute values.
 */

export const PRESETS = {
  today: { label: 'Today', resolve: () => [dayjs().startOf('day'), dayjs()] },
  yesterday: {
    label: 'Yesterday',
    resolve: () => [
      dayjs().subtract(1, 'day').startOf('day'),
      dayjs().subtract(1, 'day').endOf('day'),
    ],
  },
  last24h: { label: 'Last 24 hours', resolve: () => [dayjs().subtract(24, 'hour'), dayjs()] },
  last7d: { label: 'Last 7 days', resolve: () => [dayjs().subtract(7, 'day'), dayjs()] },
  last30d: { label: 'Last 30 days', resolve: () => [dayjs().subtract(30, 'day'), dayjs()] },
  thisMonth: { label: 'This month', resolve: () => [dayjs().startOf('month'), dayjs()] },
  lastMonth: {
    label: 'Last month',
    resolve: () => [
      dayjs().subtract(1, 'month').startOf('month'),
      dayjs().subtract(1, 'month').endOf('month'),
    ],
  },
  last90d: { label: 'Last 90 days', resolve: () => [dayjs().subtract(90, 'day'), dayjs()] },
  thisYear: { label: 'This year', resolve: () => [dayjs().startOf('year'), dayjs()] },
  // The widest preset. The server allows 400 days (reports.MAX_WINDOW_DAYS),
  // and past ~4 months the defects-over-time chart buckets by week.
  last12m: { label: 'Last 12 months', resolve: () => [dayjs().subtract(12, 'month'), dayjs()] },
  custom: { label: 'Custom', resolve: null },
}

export const DEFAULT_PRESET = 'last7d'

/** Turn a filter state into the concrete [start, end] dayjs pair to query. */
export function resolveRange(filters) {
  const preset = PRESETS[filters.preset] ?? PRESETS[DEFAULT_PRESET]
  if (preset.resolve) return preset.resolve()
  return [filters.start, filters.end]
}

/**
 * Read filter state out of a URLSearchParams. `prefix` names a second, separate
 * filter set in the same query string (a block with its own window).
 */
export function filtersFromParams(params, fallbackPreset = DEFAULT_PRESET, prefix = '') {
  const preset = params.get(`${prefix}preset`) || fallbackPreset
  const start = params.get(`${prefix}start`)
  const end = params.get(`${prefix}end`)
  return {
    preset: PRESETS[preset] ? preset : fallbackPreset,
    start: start ? dayjs(start) : null,
    end: end ? dayjs(end) : null,
    locations: params.getAll(`${prefix}location`),
    cameraCodes: params.getAll(`${prefix}camera`),
  }
}

/** Inverse of filtersFromParams — only non-defaults are written. */
export function paramsFromFilters(filters, prefix = '') {
  const params = new URLSearchParams()
  params.set(`${prefix}preset`, filters.preset)
  if (filters.preset === 'custom') {
    if (filters.start) params.set(`${prefix}start`, filters.start.format('YYYY-MM-DDTHH:mm:ss'))
    if (filters.end) params.set(`${prefix}end`, filters.end.format('YYYY-MM-DDTHH:mm:ss'))
  }
  filters.locations.forEach((l) => params.append(`${prefix}location`, l))
  filters.cameraCodes.forEach((c) => params.append(`${prefix}camera`, c))
  return params
}

/** Human label for the resolved window, shown in the header and the export. */
export function describeRange(start, end) {
  if (!start || !end) return '—'
  return `${dayjs(start).format('DD MMM YYYY HH:mm')} → ${dayjs(end).format('DD MMM YYYY HH:mm')}`
}
