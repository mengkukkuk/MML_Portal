import TwinSubShell from './TwinSubShell'
import useTwinSelection from './useTwinSelection'

/** Placeholder until its task lands. */
export default function LiveStationsPage() {
  const sel = useTwinSelection()
  return (
    <TwinSubShell title="Live Stations" active="stations" layoutId={sel.layoutId} lineCode={sel.line?.code}>
      <p>Live Stations</p>
    </TwinSubShell>
  )
}
