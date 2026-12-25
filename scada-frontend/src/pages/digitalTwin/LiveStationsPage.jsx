import { useTranslation } from '@/i18n'
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import { apiErrorMessage } from '@/api/client'
import { fetchTwinOverview } from '@/api/digitalTwin'
import { useAuthStore } from '@/stores/auth'
import StationCard from './StationCard'
import TwinSubShell from './TwinSubShell'
import { boardCards } from './stationBoard'
import useTwinDocument from './useTwinDocument'
import useTwinLive from './useTwinLive'
import useTwinSelection from './useTwinSelection'
import styles from './StationBoard.module.css'

const noop = () => {}

/**
 * Live Stations (/digital-twin/stations): only the live camera panels of the open scene, larger
 * and fuller than the popup in the 3D view. Read-only, except that an admin can unlock and edit a
 * camera's bound parameters (CameraParamsPanel).
 */
export default function LiveStationsPage() {
  const t = useTranslation()
  const sel = useTwinSelection()
  const canEdit = useAuthStore((s) => s.user?.role ?? null) === 'admin'
  const doc = useTwinDocument({ layoutId: sel.layoutId, notify: noop, onConflict: noop })
  const overview = useQuery({
    queryKey: ['twin-overview', sel.line?.code],
    queryFn: () => fetchTwinOverview(sel.line.code),
    enabled: !!sel.line,
    refetchInterval: 5000,
  })
  const live = useTwinLive({
    scene: doc.scene, devices: overview.data?.devices ?? [], intervalMs: 2000, enabled: !!doc.scene,
  })
  const cards = useMemo(() => boardCards(doc.scene, live.byCode), [doc.scene, live.byCode])

  let body
  if (sel.isError) {
    body = <Alert severity="warning">{apiErrorMessage(sel.error, t('The digital twin service is not available.'))}</Alert>
  } else if (sel.isPending) {
    body = <p className={styles.note}>{t('Loading…')}</p>
  } else if (!sel.line || !sel.layoutId) {
    body = <p className={styles.note}>{t('There is no scene yet. Create one in the 3D line first.')}</p>
  } else if (doc.error) {
    body = <Alert severity="error">{apiErrorMessage(doc.error, t('The scene could not be loaded.'))}</Alert>
  } else if (!doc.scene) {
    body = <p className={styles.note}>{t('Loading the scene…')}</p>
  } else if (cards.length === 0) {
    body = <p className={styles.note}>{t('No cameras in this scene. Add a camera in Edit scene on the 3D line.')}</p>
  } else {
    body = (
      <div className={styles.board}>
        {cards.map((c) => <StationCard key={c.id} card={c} live={live} canEdit={canEdit} layoutId={sel.layoutId} />)}
      </div>
    )
  }

  return (
    <TwinSubShell title="Live Stations" active="stations" layoutId={sel.layoutId} lineCode={sel.line?.code}>
      {body}
    </TwinSubShell>
  )
}
