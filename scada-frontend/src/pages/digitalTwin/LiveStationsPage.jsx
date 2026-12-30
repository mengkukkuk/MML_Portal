import { useTranslation } from '@/i18n'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import Alert from '@mui/material/Alert'
import { apiErrorMessage } from '@/api/client'
import { fetchDevices, fetchStations } from '@/api/digitalTwin'
import { useAuthStore } from '@/stores/auth'
import CameraTile from './CameraTile'
import MachineTile from './MachineTile'
import StationDetail from './StationDetail'
import StationFilters from './StationFilters'
import TwinSubShell from './TwinSubShell'
import { inScope, parseShow, showParam, tally, wallLines } from './stationWall'
import { parseLayoutParam, parseLineParam } from './twinLinks'
import styles from './StationWall.module.css'

const NO_LINES = []

/** One production line: its name and place at the side, its cameras and machine cards beside it. */
function LineBand({ line, byCode, canEdit, onOpen }) {
  const t = useTranslation()
  const { cameras, machines } = line
  const none = [!cameras.length && t('Camera: none'), !machines.length && t('Machine card: none')].filter(Boolean)
  return (
    <section className={styles.line} aria-label={line.name}>
      <header className={styles.plate}>
        <div>
          <h3>{line.name}</h3>
          <p>{line.path.length ? line.path.join(' / ') : t('Ungrouped')}</p>
        </div>
      </header>
      <div className={styles.tiles}>
        {cameras.map((c) => <CameraTile key={c.key} camera={c} byCode={byCode} canEdit={canEdit} onOpen={onOpen} />)}
        {machines.map((m) => <MachineTile key={m.key} machine={m} onOpen={onOpen} />)}
        {none.length > 0 && <p className={styles.nothing}>{none.join(' · ')}</p>}
      </div>
    </section>
  )
}

/**
 * Live stations (/digital-twin/stations): every camera and machine card of every stored scene, one band
 * per production line. `?show=` narrows it to a plant or a line, so a screen can bookmark its own view;
 * `?layout=&line=` only lead back to the 3D line. Cards read their data while they are on screen.
 */
export default function LiveStationsPage() {
  const t = useTranslation()
  const [params, setParams] = useSearchParams()
  const canEdit = useAuthStore((s) => s.user?.role ?? null) === 'admin'
  const [openKey, setOpenKey] = useState(null)

  const stations = useQuery({ queryKey: ['twin-stations'], queryFn: fetchStations, refetchInterval: 60_000 })
  const devices = useQuery({ queryKey: ['twin-devices'], queryFn: () => fetchDevices(), refetchInterval: 5000 })
  const catalog = stations.data
  const all = useMemo(() => (catalog ? wallLines(catalog) : NO_LINES), [catalog])
  // After a failed read the last list would keep saying "online", so nothing is known until the next answer.
  const byCode = useMemo(() => (devices.isError || !devices.data ? null : new Map(devices.data.map((d) => [d.code, d]))),
    [devices.isError, devices.data])

  const show = (scope) => setParams((now) => {
    const next = new URLSearchParams(now)
    const value = showParam(scope)
    if (value) next.set('show', value)
    else next.delete('show')
    return next
  }, { replace: true })

  let body
  if (!catalog && stations.isError) {
    body = <Alert severity="error">{t('The stations could not be loaded.')} {apiErrorMessage(stations.error, '')}</Alert>
  } else if (!catalog || devices.isPending) {
    body = <p className={styles.note} role="status">{t('Loading…')}</p>
  } else if (!all.length) {
    body = <p className={styles.note}>{t('No production line yet')}</p>
  } else {
    const scope = parseShow(params.get('show'), catalog)
    const lines = inScope(all, catalog.groups, scope)
    const sums = tally(lines, byCode)
    const openLine = lines.find((l) => [...l.cameras, ...l.machines].some((c) => c.key === openKey))
    const openItem = openLine && [...openLine.cameras, ...openLine.machines].find((c) => c.key === openKey)
    body = (
      <div className={styles.wall}>
        <div className={styles.bar}>
          <StationFilters catalog={catalog} scope={scope} onChange={show} />
          <p className={styles.sums}>
            <span>{t('Lines: {count}', { count: sums.lines })}</span>
            <span>{t('Cameras: {count}', { count: sums.cameras })}</span>
            {sums.offline > 0 && <span className={styles.warn}>{t('Offline: {count}', { count: sums.offline })}</span>}
            <span>{t('Machine cards: {count}', { count: sums.machines })}</span>
          </p>
        </div>
        {(stations.isError || devices.isError) && (
          <Alert severity="warning">
            {t(devices.isError ? 'The device status could not be read.' : 'The list of stations is not updating.')}
          </Alert>
        )}
        {lines.map((l) => <LineBand key={l.id} line={l} byCode={byCode} canEdit={canEdit} onOpen={setOpenKey} />)}
        {!lines.length && <p className={styles.note}>{t('No production line here.')}</p>}
        {openItem && (
          <StationDetail key={openKey} line={openLine} item={openItem} byCode={byCode} canEdit={canEdit} onClose={() => setOpenKey(null)} />
        )}
      </div>
    )
  }

  const search = params.toString()
  return (
    <TwinSubShell title="Live Stations" active="stations" layoutId={parseLayoutParam(search)} lineCode={parseLineParam(search)} wall>
      {body}
    </TwinSubShell>
  )
}
