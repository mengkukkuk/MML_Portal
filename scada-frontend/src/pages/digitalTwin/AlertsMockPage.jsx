import TwinSubShell from './TwinSubShell'
import useTwinSelection from './useTwinSelection'

/** Placeholder until its task lands. */
export default function AlertsMockPage() {
  const sel = useTwinSelection()
  return (
    <TwinSubShell title="Alerts" active="alerts" layoutId={sel.layoutId} lineCode={sel.line?.code}>
      <p>Alerts</p>
    </TwinSubShell>
  )
}
