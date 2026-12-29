import { useTranslation } from '@/i18n'
import { useEffect, useRef, useState } from 'react'
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined'
import GridViewOutlined from '@mui/icons-material/GridViewOutlined'
import ViewListOutlined from '@mui/icons-material/ViewListOutlined'
import Popover from '@mui/material/Popover'
import {
  LEVELS, UNGROUPED, branchLabel, filterOptions, filterTree, groupPath, pathKeys, plantTree, searchTree, validFilter,
} from './plantTree'
import PlantTiles from './PlantTiles'
import styles from './PlantGroups.module.css'

const STORE_KEY = 'twin-scene-filter'
const VIEW_KEY = 'twin-scene-view'
const LEVEL_TEXT = { region: 'All regions', factory: 'All factories', branch: 'All branches' }

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) } catch { return null }
}
function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode: not remembered */ }
}

function Node({ node, isOpen, onToggle, activeId, onPick }) {
  const t = useTranslation()
  if (node.kind === 'scene') {
    const active = node.id === activeId
    return (
      <li>
        <button type="button" className={`${styles.scene} ${active ? styles.active : ''}`} aria-current={active || undefined}
          ref={active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onClick={() => onPick(node.lineCode, node.id)}>
          {node.name}
        </button>
      </li>
    )
  }
  const open = isOpen(node)
  return (
    <li>
      <button type="button" className={`${styles.group} ${styles[node.kind] ?? ''}`} aria-expanded={open} onClick={() => onToggle(node, !open)}>
        <ExpandMoreOutlined fontSize="small" className={open ? undefined : styles.closed} />
        <span className={styles.name}>{node.kind === 'ungrouped' ? t('Ungrouped') : node.name}</span>
        <span className={styles.count} title={t('Scenes')}>{node.count}</span>
      </button>
      {open && (
        <ul>
          {node.children.map((c) => (
            <Node key={c.key} node={c} isOpen={isOpen} onToggle={onToggle} activeId={activeId} onPick={onPick} />
          ))}
          {!node.children.length && (node.kind === 'line'
            ? <li><button type="button" className={styles.scene} onClick={() => onPick(node.code, null)}>{t('No scene yet. Open this line')}</button></li>
            : <li className={styles.none}>{t('Nothing here yet')}</li>)}
        </ul>
      )}
    </li>
  )
}

function PickerPanel({ catalog, activeId, lineId, canManage, onPick, onChanged, onAddScene, onResize }) {
  const t = useTranslation()
  const { groups } = catalog
  const [stored, setStored] = useState(() => read(STORE_KEY))
  const [view, setView] = useState(() => (read(VIEW_KEY) === 'tiles' ? 'tiles' : 'list'))
  const [query, setQuery] = useState('')
  const [toggled, setToggled] = useState({})
  const filter = validFilter(groups, stored)
  const chosen = groupPath(groups, filter)
  const everything = plantTree(catalog)
  const tiles = view === 'tiles'
  // The tiles are themselves the choice of region, factory and branch, so the lists' filter stays out.
  const tree = searchTree(tiles ? everything : filterTree(everything, groups, filter), query)
  const revealed = new Set(pathKeys(catalog, lineId))
  const narrowed = filter != null || query.trim() !== ''

  const choose = (value) => {
    setStored(value)
    setToggled({})
    remember(STORE_KEY, value)
  }
  const show = (next) => { setView(next); remember(VIEW_KEY, next) }
  useEffect(() => { onResize() }, [view, onResize])
  const isOpen = (n) => toggled[n.key] ?? (narrowed || revealed.has(n.key))

  return (
    <div className={`${styles.panel} ${tiles ? styles.panelWide : ''}`}>
      <div className={styles.top}>
      <input type="search" autoFocus className={styles.search} value={query} placeholder={t('Search scene, line, branch, factory…')}
        aria-label={t('Search scene, line, branch, factory…')} onChange={(e) => { setQuery(e.target.value); setToggled({}) }} />
        <div className={styles.views} role="group" aria-label={t('View')}>
          {[['list', 'List view', ViewListOutlined], ['tiles', 'Tile view', GridViewOutlined]].map(([key, label, Icon]) => (
            <button key={key} type="button" aria-pressed={view === key} title={t(label)} aria-label={t(label)} onClick={() => show(key)}>
              <Icon fontSize="small" />
            </button>
          ))}
        </div>
      </div>
      {tiles ? (
        <PlantTiles tree={tree} searching={query.trim() !== ''} start={[...revealed]} activeId={activeId} lineId={lineId} canManage={canManage}
          onPick={onPick} onChanged={onChanged} onAddScene={onAddScene} />
      ) : <>
      <div className={styles.filters}>
        <button type="button" className={`${styles.all} ${filter == null ? styles.allOn : ''}`} aria-pressed={filter == null} onClick={() => choose(null)}>
          {t('All plants')}
        </button>
        {LEVELS.map((level, depth) => {
          const options = filterOptions(groups, filter, level)
          return (
            <select key={level} aria-label={t(LEVEL_TEXT[level])} disabled={level !== 'region' && !options.length}
              value={level === 'region' && filter === UNGROUPED ? UNGROUPED : chosen[depth]?.id ?? ''}
              onChange={(e) => {
                const v = e.target.value
                // "All" of one level goes back to the level above it.
                choose(v === UNGROUPED ? v : v ? Number(v) : chosen[depth - 1]?.id ?? null)
              }}>
              <option value="">{t(LEVEL_TEXT[level])}</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              {level === 'region' && <option value={UNGROUPED}>{t('Ungrouped')}</option>}
            </select>
          )
        })}
      </div>
      <ul className={styles.tree} aria-label={t('Scenes')}>
        {tree.map((n) => (
          <Node key={n.key} node={n} isOpen={isOpen} activeId={activeId} onPick={onPick}
            onToggle={(node, open) => setToggled((s) => ({ ...s, [node.key]: open }))} />
        ))}
        {!tree.length && <li className={styles.none}>{t('No scene matches.')}</li>}
      </ul>
      </>}
    </div>
  )
}

/**
 * The open scene's name as a button; it opens every plant's scenes, with search, as a tree with
 * region / factory / branch filters or as tiles stepped through one level at a time (where an
 * admin, `canManage`, also adds to each level: `onChanged` and `onAddScene`). `onSelect(lineCode, sceneId)` gets a null scene for a line
 * that has none yet. `onOpen` lets the caller refresh `catalog` (GET /digital-twin/plants).
 */
export default function TwinScenePicker({ catalog, line, activeId, activeName, disabled, canManage, onOpen, onSelect, onChanged, onAddScene }) {
  const t = useTranslation()
  const [anchor, setAnchor] = useState(null)
  const popover = useRef(null)
  const [resize] = useState(() => () => popover.current?.updatePosition())
  const place = branchLabel(catalog.groups, catalog.lines.find((l) => l.id === line.id)?.branch_id)
  const full = [place, line.name, activeName].filter(Boolean).join(' / ')
  return (
    <>
      <button type="button" className={styles.trigger} disabled={disabled} title={full} aria-haspopup="dialog" aria-expanded={!!anchor}
        aria-label={t('Choose a scene. Open now: {name}', { name: full })}
        onClick={(e) => { setAnchor(e.currentTarget); onOpen?.() }}>
        <span className={styles.triggerText}>
          {(place || catalog.lines.length > 1) && <small>{[place.split(' / ').at(-1), line.name].filter(Boolean).join(' / ')}</small>}
          <span>{activeName || t('No scene yet')}</span>
        </span>
        <ExpandMoreOutlined fontSize="small" />
      </button>
      <Popover action={popover} open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { role: 'dialog', 'aria-label': t('Choose a scene'), className: styles.paper } }}>
        <PickerPanel catalog={catalog} activeId={activeId} lineId={line.id} canManage={canManage} onChanged={onChanged} onResize={resize}
          onAddScene={(code) => { setAnchor(null); onAddScene(code) }}
          onPick={(code, id) => { setAnchor(null); onSelect(code, id) }} />
      </Popover>
    </>
  )
}
