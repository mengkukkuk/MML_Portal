import { useTranslation } from '@/i18n'
import { LEVELS, UNGROUPED, filterOptions, groupPath } from './plantTree'
import { lineOptions } from './stationWall'
import styles from './StationWall.module.css'

const ALL_TEXT = { region: 'All regions', factory: 'All factories', branch: 'All branches' }

/** Region, factory, branch and line, each narrowing the next. "All" of one goes back to the one above it. */
export default function StationFilters({ catalog, scope, onChange }) {
  const t = useTranslation()
  const { groups } = catalog
  const { filter, lineCode } = scope
  const chosen = groupPath(groups, filter)
  const lines = lineOptions(catalog, filter)
  const everything = filter == null && !lineCode
  return (
    <div className={styles.filters} role="group" aria-label={t('Filter by plant')}>
      <button type="button" className={everything ? styles.on : undefined} aria-pressed={everything}
        onClick={() => onChange({ filter: null, lineCode: null })}>
        {t('All plants')}
      </button>
      {LEVELS.map((level, depth) => {
        const options = filterOptions(groups, filter, level)
        return (
          <select key={level} aria-label={t(ALL_TEXT[level])} disabled={level !== 'region' && !options.length}
            value={level === 'region' && filter === UNGROUPED ? UNGROUPED : chosen[depth]?.id ?? ''}
            onChange={(e) => {
              const v = e.target.value
              onChange({ filter: v === UNGROUPED ? v : v ? Number(v) : chosen[depth - 1]?.id ?? null, lineCode: null })
            }}>
            <option value="">{t(ALL_TEXT[level])}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            {level === 'region' && <option value={UNGROUPED}>{t('Ungrouped')}</option>}
          </select>
        )
      })}
      <select aria-label={t('All lines')} disabled={!lines.length} value={lineCode ?? ''}
        onChange={(e) => {
          const line = catalog.lines.find((l) => l.code === e.target.value)
          onChange(line ? { filter: line.branch_id ?? UNGROUPED, lineCode: line.code } : { filter, lineCode: null })
        }}>
        <option value="">{t('All lines')}</option>
        {lines.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select>
    </div>
  )
}
