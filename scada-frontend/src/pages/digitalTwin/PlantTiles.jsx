import { useTranslation } from '@/i18n'
import { useEffect, useRef, useState } from 'react'
import Alert from '@mui/material/Alert'
import AddOutlined from '@mui/icons-material/AddOutlined'
import ArrowDownwardOutlined from '@mui/icons-material/ArrowDownwardOutlined'
import { apiErrorMessage } from '@/api/client'
import { createPlantGroup, createTwinLine } from '@/api/digitalTwin'
import PlantNameForm from './PlantNameForm'
import { tileRows } from './plantTree'
import styles from './PlantGroups.module.css'

const TITLE = {
  region: 'Region', factory: 'Factory in {name}', branch: 'Branch of {name}', line: 'Production line in {name}', scene: 'Scene of {name}',
}
const NEW = { region: 'New region', factory: 'New factory', branch: 'New branch', line: 'New line scene', scene: 'New scene' }

/**
 * The plants as tiles: choose a region and its factories appear below, then branches, then lines.
 * A line opens its scene, or a last row of tiles when it has several. Admins get a "new" tile on
 * every row. `start` is the keys of the tiles chosen at first: those leading to the open line.
 */
export default function PlantTiles({ tree, searching, start, activeId, lineId, canManage, onPick, onChanged, onAddScene }) {
  const t = useTranslation()
  const [picks, setPicks] = useState(start)
  const [adding, setAdding] = useState(null) // the kind being added
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const last = useRef(null)
  const formEnd = useRef(null)
  const rows = tileRows(tree, picks, searching)
  const depth = rows.length
  useEffect(() => { last.current?.scrollIntoView({ block: 'nearest' }) }, [depth, picks])
  // The form, then its error, can open below the visible part.
  useEffect(() => { formEnd.current?.scrollIntoView({ block: 'nearest' }) }, [adding, error])

  const nameOf = (node) => (node.kind === 'ungrouped' ? t('Ungrouped') : node.name)
  const choose = (node, row) => {
    if (node.kind === 'scene') { onPick(node.lineCode, node.id); return }
    if (node.kind === 'line' && node.children.length < 2) { onPick(node.code, node.children[0]?.id ?? null); return }
    setAdding(null)
    setError('')
    // The rows above keep their choice; those below start over.
    setPicks([...rows.slice(0, row).map((r) => r.chosen.key), node.key])
  }
  const save = async (row, parent, name, code) => {
    const parentId = !parent || parent.kind === 'ungrouped' ? null : parent.id
    setBusy(true)
    setError('')
    try {
      const made = rows[row].kind === 'line'
        ? await createTwinLine({ code, name, branch_id: parentId }) : await createPlantGroup({ name, parent_id: parentId })
      await onChanged()
      setAdding(null)
      // A new line has nothing to show yet: opening it asks for its first scene.
      if (rows[row].kind === 'line') onPick(made.code, null)
      else setPicks([...rows.slice(0, row).map((r) => r.chosen.key), `${made.level}-${made.id}`])
    } catch (e) {
      setError(apiErrorMessage(e, t('That did not work. Try again.')))
    } finally {
      setBusy(false)
    }
  }

  if (searching && !tree.length) return <p className={styles.none}>{t('No scene matches.')}</p>
  return (
    <div className={styles.steps}>
      {rows.map(({ kind, nodes, chosen, parent }, row) => {
        const title = t(TITLE[kind], { name: parent ? nameOf(parent) : '' })
        return (
          <section key={kind} aria-label={title} ref={row === depth - 1 ? last : undefined}>
            {row > 0 && <ArrowDownwardOutlined className={styles.arrow} />}
            <h4>{title}</h4>
            <div className={styles.tiles}>
              {nodes.map((n) => {
                const current = n.kind === 'scene' ? n.id === activeId : n.kind === 'line' && n.id === lineId
                return (
                  <button key={n.key} type="button" className={`${styles.tile} ${n === chosen || (current && !chosen) ? styles.tileOn : ''}`}
                    aria-pressed={n.kind === 'scene' ? undefined : n === chosen} aria-current={current || undefined} onClick={() => choose(n, row)}>
                    <span>{nameOf(n)}</span>
                    <small>{current ? t('Open now') : n.kind === 'scene' ? '' : n.count ? t('Scenes: {count}', { count: n.count }) : t('No scene yet')}</small>
                  </button>
                )
              })}
              {canManage && !searching && adding !== kind && (
                <button type="button" className={`${styles.tile} ${styles.tileNew}`}
                  onClick={() => { setError(''); if (kind === 'scene') onAddScene(parent.code); else setAdding(kind) }}>
                  <span><AddOutlined fontSize="small" />{t(NEW[kind])}</span>
                </button>
              )}
              {!canManage && !nodes.length && <p className={styles.none}>{t('Nothing here yet')}</p>}
            </div>
            {adding === kind && (
              <div className={styles.tileForm} ref={formEnd}>
                <PlantNameForm kind={kind} withCode={kind === 'line'} busy={busy} onCancel={() => { setAdding(null); setError('') }}
                  onSubmit={(name, code) => save(row, parent, name, code)} />
                {error && <Alert severity="error">{error}</Alert>}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
