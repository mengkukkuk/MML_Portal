import TwinSubShell from './TwinSubShell'
import useTwinSelection from './useTwinSelection'

/** Placeholder until its task lands. */
export default function ConfigSetupPage() {
  const sel = useTwinSelection()
  return (
    <TwinSubShell title="Config & setup" active="setup" layoutId={sel.layoutId} lineCode={sel.line?.code}>
      <p>Config & setup</p>
    </TwinSubShell>
  )
}
