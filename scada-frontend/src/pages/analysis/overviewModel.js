// Pure helpers for the Analysis page's tobacco_ext panels (no React, covered by node:test).
// The brief / triage / root-cause `content` blobs are the Tobacco API's AI payloads, so every
// reader here tolerates missing keys and odd shapes instead of assuming one.

const TITLE_KEYS = ['title', 'headline', 'name', 'label']
const DETAIL_KEYS = ['summary', 'message', 'text', 'description', 'detail', 'reason', 'action']

const firstString = (obj, keys) => {
  for (const k of keys) if (typeof obj[k] === 'string' && obj[k].trim()) return obj[k].trim()
  return ''
}

/** Display text of one list entry: a string, or an object with a title and/or a detail. */
export function itemText(item) {
  if (item == null) return ''
  if (typeof item === 'string') return item.trim()
  if (typeof item === 'number' || typeof item === 'boolean') return String(item)
  if (typeof item !== 'object') return ''
  const title = firstString(item, TITLE_KEYS)
  const detail = firstString(item, DETAIL_KEYS)
  return [title, detail].filter(Boolean).join(' — ')
}

/** The first non-empty array found under any of `keys` in `content`, as display strings. */
export function contentItems(content, keys) {
  if (!content || typeof content !== 'object') return []
  for (const key of keys) {
    const value = content[key]
    if (Array.isArray(value) && value.length) return value.map(itemText).filter(Boolean)
  }
  return []
}

export const TRIAGE_KEYS = ['priorities', 'items', 'incidents', 'actions']
export const PATTERN_KEYS = ['patterns', 'themes']
export const CAUSE_KEYS = ['root_causes', 'causes', 'hypotheses', 'findings']

/** Free text of a root-cause blob when it has no list: summary / root_cause / explanation. */
export function contentText(content) {
  if (!content || typeof content !== 'object') return ''
  return firstString(content, ['root_cause', 'summary', 'explanation', 'analysis', 'message', 'text'])
}

/** 'crit' | 'warn' | 'info' | 'muted' for an alarm severity string. */
export function severityTone(severity) {
  const s = String(severity ?? '').toLowerCase()
  if (/(crit|high|severe|error|fatal|major|alarm)/.test(s)) return 'crit'
  if (/(warn|medium|moderate|minor)/.test(s)) return 'warn'
  if (/(info|low|notice|normal)/.test(s)) return 'info'
  return 'muted'
}

/** Numbers get at most 2 decimals; text passes through; null/undefined become an em dash. */
export function formatValue(value, unit) {
  if (value == null || value === '') return '—'
  const n = typeof value === 'number' ? value : Number(value)
  const text = Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(value)
  return unit ? `${text} ${unit}` : text
}

/** True when `generatedAt` is older than `hours` (or unparseable): the data may be out of date. */
export function isStale(generatedAt, nowMs = Date.now(), hours = 24) {
  const t = Date.parse(generatedAt ?? '')
  return !Number.isFinite(t) || nowMs - t > hours * 3600 * 1000
}

/** Rows grouped by `line` (rows without one go under ''), keeping first-seen order. */
export function groupByLine(rows) {
  const out = new Map()
  for (const row of rows ?? []) {
    const key = row?.line ?? ''
    if (!out.has(key)) out.set(key, [])
    out.get(key).push(row)
  }
  return out
}

const LINE_BLOCKS = ['brief', 'triage', 'kpis', 'alarm_groups', 'root_causes']

/** Distinct, sorted production lines named anywhere in the overview. */
export function lineOptions(overview) {
  const set = new Set()
  for (const key of LINE_BLOCKS) {
    for (const row of overview?.[key] ?? []) if (row?.line) set.add(row.line)
  }
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

/**
 * The overview cut down to one production `line` (falsy → untouched). A root cause often has no
 * `line` of its own, so it inherits the line of the alarm group it belongs to.
 */
export function filterByLine(overview, line) {
  if (!line || !overview) return overview
  const lineOfGroup = new Map()
  for (const a of overview.alarm_groups ?? []) {
    if (a?.alarm_group_id != null && a.line) lineOfGroup.set(a.alarm_group_id, a.line)
  }
  const out = { ...overview }
  for (const key of LINE_BLOCKS) {
    out[key] = (overview[key] ?? []).filter((row) => {
      const rowLine = row?.line ?? (key === 'root_causes' ? lineOfGroup.get(row?.alarm_group_id) : null)
      return rowLine === line
    })
  }
  return out
}

/** Newest `generated_at` over the overview blocks (ISO string) or null. */
export function latestGenerated(overview) {
  let best = null
  for (const key of ['brief', 'triage', 'root_causes', 'kpis', 'alarm_groups']) {
    for (const row of overview?.[key] ?? []) {
      const t = Date.parse(row?.generated_at ?? '')
      if (Number.isFinite(t) && (best === null || t > best)) best = t
    }
  }
  return best === null ? null : new Date(best).toISOString()
}

/** KPI cards per slide: 3 rows x 5 columns. */
export const KPI_PAGE_SIZE = 15

/** `items` cut into slides of `size` (the last one may be short); no items → no slides. */
export function paginate(items, size = KPI_PAGE_SIZE) {
  const list = Array.isArray(items) ? items : []
  const step = Math.max(1, Math.floor(size) || 1)
  const pages = []
  for (let i = 0; i < list.length; i += step) pages.push(list.slice(i, i + step))
  return pages
}

/** `index` held inside 0..count-1 (0 when there are no slides) — data refreshes can shrink the list. */
export function clampPage(index, count) {
  if (!Number.isFinite(index) || count <= 0) return 0
  return Math.min(Math.max(Math.trunc(index), 0), count - 1)
}
