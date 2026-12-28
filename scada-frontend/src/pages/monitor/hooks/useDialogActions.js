import { useCallback } from 'react'
import { blankNotice, NOTICE_LIMIT } from '../noticeBox'
import useKpiActions from './useKpiActions'

/**
 * What the binding, headline-number, message-box and production-log dialogs do
 * to the draft when they are saved.
 *
 * Every one of these goes through `commitLayout`, so the strip and the log
 * settings join the same draft, undo stack and unsaved-changes guard as the
 * drawing itself. Nothing here is written straight to the server.
 */
export default function useDialogActions({
  layout, commitLayout, kpis, notices, ui, notify,
}) {
  const {
    bindingNode, setBindingNode, editingKpi, setEditingKpi, editingNotice, setEditingNotice,
    setProductionSettingsOpen,
  } = ui

  // --- binding dialog ------------------------------------------------------
  const openBinding = useCallback((node) => setBindingNode(node), [setBindingNode])

  const applyBinding = useCallback(({ tagId, label, binding }) => {
    const next = {
      ...layout,
      nodes: layout.nodes.map((n) => (n.id === bindingNode.id
        ? { ...n, tagId, label, binding }
        : n)),
    }
    commitLayout(next)
    setBindingNode(null)
    notify(binding ? 'Binding updated in the draft.'
      : bindingNode.binding ? 'Symbol disconnected in the draft.'
        : 'Symbol updated in the draft (no data source).')
  }, [bindingNode, commitLayout, layout, notify, setBindingNode])

  // --- production log ------------------------------------------------------
  const applyProductionLog = useCallback((binding) => {
    commitLayout((previous) => ({ ...previous, productionLog: binding }))
    setProductionSettingsOpen(false)
    notify(binding ? 'Production log settings updated in the draft.' : 'Production log removed from the draft.')
  }, [commitLayout, notify, setProductionSettingsOpen])

  // --- headline numbers ----------------------------------------------------
  const commitKpis = useCallback((next) => {
    commitLayout((previous) => ({ ...previous, kpis: next }))
  }, [commitLayout])

  const { addKpi, applyKpi, resizeKpi, removeKpi } = useKpiActions({
    kpis, commitKpis, editingKpi, setEditingKpi, notify,
  })

  // --- message boxes (attention strip) --------------------------------------
  const commitNotices = useCallback((next) => {
    commitLayout((previous) => ({ ...previous, notices: next }))
  }, [commitLayout])

  const addNotice = useCallback(() => {
    if (notices.length >= NOTICE_LIMIT) return
    const notice = blankNotice()
    commitNotices([...notices, notice])
    // Opened straight away, like a new KPI box: adding one is only ever the
    // first half of what an admin came to do.
    setEditingNotice(notice)
  }, [commitNotices, notices, setEditingNotice])

  const applyNotice = useCallback((next) => {
    commitNotices(notices.map((n) => (n.id === next.id ? next : n)))
    setEditingNotice(null)
    notify('Message box updated in the draft.')
  }, [commitNotices, notices, notify, setEditingNotice])

  // The inline title edit. A direct manipulation like a KPI resize: undoable,
  // saved with the document, no toast — the title changing is the confirmation.
  const renameNotice = useCallback((id, patch) => {
    commitNotices(notices.map((n) => (n.id === id ? { ...n, ...patch } : n)))
  }, [commitNotices, notices])

  const removeNotice = useCallback(() => {
    if (!editingNotice) return
    commitNotices(notices.filter((n) => n.id !== editingNotice.id))
    setEditingNotice(null)
    notify('Message box removed from the draft.')
  }, [commitNotices, editingNotice, notices, notify, setEditingNotice])

  return {
    openBinding, applyBinding, applyProductionLog, commitKpis, addKpi, applyKpi, resizeKpi, removeKpi,
    addNotice, applyNotice, renameNotice, removeNotice,
  }
}
