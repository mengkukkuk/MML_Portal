import { useTranslation } from '@/i18n'
import { Link } from 'react-router-dom'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import useMediaQuery from '@mui/material/useMediaQuery'
import MachinePanel from './MachinePanel'
import StationCard from './StationCard'
import { withDevice } from './stationBoard'
import { twinPath } from './twinLinks'
import useStationLive from './useStationLive'
import styles from './StationWall.module.css'

function CameraDetail({ camera, byCode, canEdit }) {
  const live = useStationLive(camera.obj)
  return <StationCard card={withDevice(camera, byCode)} live={live} canEdit={canEdit} layoutId={camera.layoutId} />
}

/** One card of the Live stations page in full: a camera with its parameters and earlier pictures, or a machine with its history. */
export default function StationDetail({ line, item, byCode, canEdit, onClose }) {
  const t = useTranslation()
  const phone = useMediaQuery('(max-width: 640px)')
  return (
    // The machine card handles Escape itself: it first leaves its picture or its history.
    <Dialog open onClose={onClose} fullScreen={phone} fullWidth maxWidth={item.card ? 'xs' : 'md'}
      disableEscapeKeyDown={!!item.card} slotProps={{ paper: { 'aria-label': item.label } }}>
      <div className={styles.detail}>
        <header>
          <p>{[...line.path, line.name, item.scene].join(' / ')}</p>
          <Button size="small" component={Link} to={twinPath('line', item.layoutId, item.lineCode)}>{t('Open the 3D line')}</Button>
          <Button size="small" variant="outlined" onClick={onClose}>{t('Close')}</Button>
        </header>
        {item.card ? <MachinePanel obj={item.obj} card={item.card} onClose={onClose} embedded />
          : <CameraDetail camera={item} byCode={byCode} canEdit={canEdit} />}
      </div>
    </Dialog>
  )
}
