import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Snackbar from '@mui/material/Snackbar'
import { apiErrorMessage } from '@/api/client'
import { fetchDevices, fetchSkus, fetchTwinLayout, fetchTwinLines } from '@/api/digitalTwin'
import { useAuthStore } from '@/stores/auth'
import ModelLibraryProvider from './ModelLibraryProvider'
import ModelSetup from './ModelSetup'
import CameraConfigCard from './CameraConfigCard'
import CameraParamsSection from './CameraParamsSection'
import SkuBar from './SkuBar'
import TwinSubShell from './TwinSubShell'
import useTwinSelection from './useTwinSelection'
import styles from './ConfigSetup.module.css'

/**
 * Config & setup (/digital-twin/setup): the SKUs of the line, and for every camera its
 * connection, recipe, parameter definitions and values. Admin only (see routes.jsx).
 */
export default function ConfigSetupPage() {
  const sel = useTwinSelection()
  const canEdit = useAuthStore((s) => s.user?.role ?? null) === 'admin'
  const [selected, setSelected] = useState(null)
  const [toast, setToast] = useState({ open: false, severity: 'success', message: '' })
  const notify = (severity, message) => setToast({ open: true, severity, message })

  const lineCode = sel.line?.code
  const lines = useQuery({ queryKey: ['twin-lines'], queryFn: fetchTwinLines, enabled: !!lineCode })
  const skus = useQuery({ queryKey: ['twin-skus'], queryFn: fetchSkus })
  const devices = useQuery({
    queryKey: ['twin-devices', lineCode], queryFn: () => fetchDevices(lineCode), enabled: !!lineCode, refetchInterval: 5000,
  })
  const layout = useQuery({
    queryKey: ['twin-layout', sel.layoutId], queryFn: () => fetchTwinLayout(sel.layoutId), enabled: !!sel.layoutId, staleTime: 0,
  })
  const sceneCameras = (layout.data?.doc?.objects ?? []).filter((o) => o.type === 'camera')
  const sceneName = sel.layouts.find((l) => l.id === sel.layoutId)?.name ?? ''
  const activeCode = (lines.data ?? []).find((l) => l.code === lineCode)?.active_sku_code ?? null
  const skuList = skus.data ?? []
  const effective = skuList.some((s) => s.code === selected) ? selected : (activeCode ?? skuList[0]?.code ?? null)

  const cameras = (devices.data ?? []).filter((d) => d.device_type === 'vision_station')

  let body
  if (sel.isError || skus.isError || devices.isError) {
    body = <Alert severity="warning">{apiErrorMessage(sel.error ?? skus.error ?? devices.error, 'The digital twin service is not available.')}</Alert>
  } else if (sel.isPending || skus.isPending) {
    body = <p className={styles.note}>Loading…</p>
  } else if (!sel.line) {
    body = <p className={styles.note}>There is no production line yet. Create one in the 3D line first.</p>
  } else {
    body = (
      <>
        <SkuBar skus={skuList} selected={effective} onSelect={setSelected} line={lineCode} activeCode={activeCode}
          canEdit={canEdit} notify={notify} />
        {devices.isPending ? <p className={styles.note}>Loading cameras…</p>
          : cameras.length === 0 ? (sceneCameras.length === 0 && <p className={styles.note}>This line has no cameras yet.</p>)
            : (
              <div className={styles.cards}>
                {cameras.map((d) => <CameraConfigCard key={d.code} device={d} sku={effective} canEdit={canEdit} notify={notify} />)}
              </div>
            )}
      </>
    )
  }

  return (
    <TwinSubShell title="Config & setup" active="setup" layoutId={sel.layoutId} lineCode={lineCode}>
      {layout.data && (
        <CameraParamsSection layoutId={sel.layoutId} sceneName={sceneName} lineCode={lineCode}
          lineName={sel.line?.name} cameras={sceneCameras} />
      )}
      {canEdit && <ModelLibraryProvider><ModelSetup notify={notify} /></ModelLibraryProvider>}
      {body}
      <Snackbar open={toast.open} autoHideDuration={5000} onClose={() => setToast((t) => ({ ...t, open: false }))}>
        <Alert severity={toast.severity} onClose={() => setToast((t) => ({ ...t, open: false }))}>{toast.message}</Alert>
      </Snackbar>
    </TwinSubShell>
  )
}
