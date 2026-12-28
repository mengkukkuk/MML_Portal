import { useCallback, useMemo, useState } from 'react'
import useMimicPlant from '@/components/mimic/useMimicPlant'
import useKpiActions from '../monitor/hooks/useKpiActions'
import KpiBindingDialog from '../monitor/KpiBindingDialog'
import { kpiPollNodes, readKpis } from '../monitor/kpiBoxes'
import KpiStrip from '../monitor/KpiStrip'
import { setKpis } from './twinDoc'
import styles from './DigitalTwin.module.css'

/** Monitor's default cadence. */
const POLL_SECONDS = 5

/**
 * TwinBlocks — the headline-number boxes docked along the bottom of the 3D scene.
 *
 * Monitor's strip and binding dialog over this scene's own list (`scene.kpis`), so
 * the two pages never share a box. Read-only in the live view, and absent there
 * until the scene has one. In Edit scene every change is a draft edit through
 * `commit`, so undo, Save and the unsaved-changes guard cover it.
 */
export default function TwinBlocks({ list, editing = false, commit, notify }) {
  const kpis = useMemo(() => readKpis(list), [list])
  const nodes = useMemo(() => kpiPollNodes(kpis), [kpis])
  const { tags } = useMimicPlant({ nodes, pollSeconds: POLL_SECONDS })
  const [editingKpi, setEditingKpi] = useState(null)
  const commitKpis = useCallback(
    (next) => commit((scene) => setKpis(scene, next)),
    [commit],
  )
  const { addKpi, applyKpi, resizeKpi, removeKpi } = useKpiActions({
    kpis, commitKpis, editingKpi, setEditingKpi, notify,
  })

  if (!kpis.length && !editing) return null

  return (
    // The editor's Delete and arrow shortcuts act on the selected 3D object, so keys
    // pressed on a box, its grip or its dialog stop here.
    <div className={styles.blockDock} onKeyDown={(e) => e.stopPropagation()}>
      <KpiStrip
        kpis={kpis}
        tags={tags}
        editing={editing}
        onEdit={setEditingKpi}
        onAdd={addKpi}
        onReorder={commitKpis}
        onResize={resizeKpi}
      />
      {editing && (
        <KpiBindingDialog
          open={!!editingKpi}
          kpi={editingKpi}
          onClose={() => setEditingKpi(null)}
          onSave={applyKpi}
          onRemove={removeKpi}
        />
      )}
    </div>
  )
}
