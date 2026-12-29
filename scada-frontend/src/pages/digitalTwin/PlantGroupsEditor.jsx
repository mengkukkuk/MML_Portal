import { useTranslation } from '@/i18n'
import { useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import { apiErrorMessage } from '@/api/client'
import {
  assignTwinLines, createPlantGroup, createTwinLine, deletePlantGroup, deleteTwinLine, renamePlantGroup, renameTwinLine,
} from '@/api/digitalTwin'
import LineDevices from './LineDevices'
import PlantNameForm from './PlantNameForm'
import { filterOptions, plantTree } from './plantTree'
import styles from './PlantGroups.module.css'

const ADD_TEXT = { region: 'Add region', factory: 'Add factory', branch: 'Add branch', line: 'Add line' }
const CHILD = { region: 'factory', factory: 'branch', branch: 'line', ungrouped: 'line' }

/**
 * Admin: the Region > Factory > Branch tree with its lines. Groups and lines are added, renamed and
 * (once empty) deleted in place; ticked lines move to another branch together. `onChanged` refreshes
 * `catalog` and resolves when it has. A line opens to its devices, which must go before it can.
 */
export default function PlantGroupsEditor({ catalog, onChanged }) {
  const t = useTranslation()
  const [form, setForm] = useState(null) // { add: kind, at: node key } or { rename: node key }
  const [openLine, setOpenLine] = useState(null) // the line whose devices are listed, by code
  const [picked, setPicked] = useState([]) // line codes
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const branches = filterOptions(catalog.groups, null, 'branch')

  const run = async (action) => {
    setBusy(true)
    setError('')
    try {
      await action()
      setForm(null)
      await onChanged()
      return true
    } catch (e) {
      setError(apiErrorMessage(e, t('That did not work. Try again.')))
      return false
    } finally {
      setBusy(false)
    }
  }
  const open = (next) => { setError(''); setForm(next) }
  const add = (kind, parentId) => (name, code) => run(() => (kind === 'line'
    ? createTwinLine({ code, name, branch_id: parentId }) : createPlantGroup({ name, parent_id: parentId })))
  const move = async () => {
    if (await run(() => assignTwinLines(picked, target === 'none' ? null : Number(target)))) { setPicked([]); setTarget('') }
  }

  const remove = async (node) => {
    if (node.kind !== 'line') { run(() => deletePlantGroup(node.id)); return }
    if (await run(() => deleteTwinLine(node.code))) setPicked((p) => p.filter((c) => c !== node.code))
  }
  // Why a group or line cannot be deleted yet, or '' when it can.
  const keptBy = (node) => {
    if (node.kind !== 'line') return node.children.length ? t('Only an empty group can be deleted') : ''
    if (node.children.length) return node.devices ? t('Delete its scenes and devices first') : t('Delete its scenes first')
    return node.devices ? t('Delete its devices first') : ''
  }

  const row = (node) => {
    const isLine = node.kind === 'line'
    const child = CHILD[node.kind]
    const label = node.kind === 'ungrouped' ? t('Ungrouped') : node.name
    return (
      <li key={node.key}>
        {form?.rename === node.key ? (
          <PlantNameForm kind={node.kind} initial={node.name} busy={busy} onCancel={() => setForm(null)}
            onSubmit={(name) => run(() => (isLine ? renameTwinLine(node.code, name) : renamePlantGroup(node.id, name)))} />
        ) : (
          <div className={styles.editRow}>
            {isLine ? (
              <label className={styles.name}>
                <input type="checkbox" checked={picked.includes(node.code)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, node.code] : p.filter((c) => c !== node.code)))} />
                {label} <small>{t('Scenes: {count}', { count: node.count })}</small>
              </label>
            ) : <strong className={styles.name}>{label}</strong>}
            {isLine && (node.devices > 0 || openLine === node.code) && (
              <Button size="small" aria-expanded={openLine === node.code} onClick={() => setOpenLine(openLine === node.code ? null : node.code)}>
                {t('Devices: {count}', { count: node.devices })}
              </Button>
            )}
            {child && <Button size="small" onClick={() => open({ add: child, at: node.key })}>{t(ADD_TEXT[child])}</Button>}
            {node.kind !== 'ungrouped' && <Button size="small" aria-label={t('Rename {name}', { name: label })} onClick={() => open({ rename: node.key })}>{t('Rename')}</Button>}
            {node.kind !== 'ungrouped' && (
              <span title={keptBy(node) || undefined}>
                <Button size="small" color="error" aria-label={t('Delete {name}', { name: label })} disabled={busy || !!keptBy(node)}
                  onClick={() => remove(node)}>{t('Delete')}</Button>
              </span>
            )}
          </div>
        )}
        {isLine && openLine === node.code && <LineDevices line={node} onChanged={onChanged} />}
        {!isLine && (
          <ul>
            {node.children.map(row)}
            {form?.at === node.key && (
              <li><PlantNameForm kind={form.add} withCode={form.add === 'line'} busy={busy} onCancel={() => setForm(null)}
                onSubmit={add(form.add, node.kind === 'ungrouped' ? null : node.id)} /></li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className={styles.editor}>
      <p className={styles.note}>{t('Region → Factory → Branch → production line. Tick lines to move them to another branch; their scenes and devices go with them.')}</p>
      {error && <Alert severity="error">{error}</Alert>}
      <ul className={styles.tree}>
        {plantTree(catalog).map(row)}
        {form?.at === 'root' && <li><PlantNameForm kind="region" busy={busy} onCancel={() => setForm(null)} onSubmit={add('region', null)} /></li>}
      </ul>
      <div className={styles.moveBar}>
        <Button size="small" variant="outlined" onClick={() => open({ add: 'region', at: 'root' })}>{t('Add region')}</Button>
        {picked.length > 0 && (
          <>
            <select value={target} aria-label={t('Move to')} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t('Move to…')}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              <option value="none">{t('Ungrouped')}</option>
            </select>
            <Button size="small" variant="contained" disabled={busy || !target} onClick={move}>{t('Move selected ({count})', { count: picked.length })}</Button>
          </>
        )}
      </div>
    </div>
  )
}
