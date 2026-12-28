import { useCallback } from 'react'
import { blankKpi, withKpiWidth } from '../kpiBoxes'

/**
 * What adding, configuring, resizing and removing a headline-number box does.
 *
 * Shared by /monitor and /digital-twin. The boxes themselves are not: each page
 * passes its own list and its own `commitKpis`, which writes into that page's
 * draft document (a mimic layout there, a twin scene here).
 */
export default function useKpiActions({
  kpis, commitKpis, editingKpi, setEditingKpi, notify,
}) {
  const addKpi = useCallback(() => {
    const kpi = blankKpi()
    commitKpis([...kpis, kpi])
    // Opened straight away: an empty box prints an em-dash, and adding one is
    // only ever the first half of the thing an admin came to do.
    setEditingKpi(kpi)
  }, [commitKpis, kpis, setEditingKpi])

  const applyKpi = useCallback((next) => {
    commitKpis(kpis.map((kpi) => (kpi.id === next.id ? next : kpi)))
    setEditingKpi(null)
    notify('Headline number updated in the draft.')
  }, [commitKpis, kpis, notify, setEditingKpi])

  // A width change is a draft edit like any other (undoable, saved with the
  // document). No toast: it is a direct manipulation and the box moving is the
  // confirmation. `null` puts the box back to automatic.
  const resizeKpi = useCallback((id, width) => {
    commitKpis(kpis.map((kpi) => (kpi.id === id ? withKpiWidth(kpi, width) : kpi)))
  }, [commitKpis, kpis])

  const removeKpi = useCallback(() => {
    if (!editingKpi) return
    commitKpis(kpis.filter((kpi) => kpi.id !== editingKpi.id))
    setEditingKpi(null)
    notify('Headline number removed from the draft.')
  }, [commitKpis, editingKpi, kpis, notify, setEditingKpi])

  return { addKpi, applyKpi, resizeKpi, removeKpi }
}
