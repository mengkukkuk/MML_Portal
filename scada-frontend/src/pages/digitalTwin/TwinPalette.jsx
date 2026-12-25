import { Fragment } from 'react'
import { useTranslation } from '@/i18n'
import Traffic from '@mui/icons-material/Traffic'
import WarningAmber from '@mui/icons-material/WarningAmber'
import NotificationsActive from '@mui/icons-material/NotificationsActive'
import Garage from '@mui/icons-material/Garage'
import Pin from '@mui/icons-material/Pin'
import TextFields from '@mui/icons-material/TextFields'
import ElectricBolt from '@mui/icons-material/ElectricBolt'
import Liquor from '@mui/icons-material/Liquor'
import Inventory2 from '@mui/icons-material/Inventory2'
import PrecisionManufacturing from '@mui/icons-material/PrecisionManufacturing'
import Videocam from '@mui/icons-material/Videocam'
import LocalDrink from '@mui/icons-material/LocalDrink'
import ViewInAr from '@mui/icons-material/ViewInAr'
import TakeoutDining from '@mui/icons-material/TakeoutDining'
import WineBar from '@mui/icons-material/WineBar'
import TurnLeft from '@mui/icons-material/TurnLeft'
import ForkLeft from '@mui/icons-material/ForkLeft'
import Add from '@mui/icons-material/Add'
import CallSplit from '@mui/icons-material/CallSplit'
import CallMerge from '@mui/icons-material/CallMerge'
import Draw from '@mui/icons-material/Draw'
import SmokingRooms from '@mui/icons-material/SmokingRooms'
import ViewColumn from '@mui/icons-material/ViewColumn'
import ViewModule from '@mui/icons-material/ViewModule'
import Description from '@mui/icons-material/Description'
import Layers from '@mui/icons-material/Layers'
import Album from '@mui/icons-material/Album'
import Circle from '@mui/icons-material/Circle'
import GridView from '@mui/icons-material/GridView'
import Medication from '@mui/icons-material/Medication'
import { useModelLibrary } from './ModelLibraryProvider'
import { groupTiles } from './modelLibrary'
import styles from './TwinEditor.module.css'

export const DRAG_TYPE = 'application/x-twin-symbol'

const icons = {
  tower: Traffic, warning: WarningAmber, alarm: NotificationsActive,
  gate: Garage, counter: Pin, message: TextFields,
  control: ElectricBolt, filler: Liquor, packer: TakeoutDining, palletizer: PrecisionManufacturing,
  curve: TurnLeft, tee: ForkLeft, cross: Add, splitter: CallSplit, joiner: CallMerge,
  horizontal: Videocam, bottle: WineBar, can: ViewInAr, glass: LocalDrink, carton: Inventory2,
  'cig-stick': SmokingRooms, 'cig-pack': ViewColumn, 'cig-carton': ViewModule,
  'paper-sheet': Description, 'paper-stack': Layers, 'paper-reel': Album,
  tablet: Circle, blister: GridView, 'medicine-box': Medication,
}

/**
 * The symbols an admin can add. Drag a tile onto the floor to place it there, or click
 * it to add it at the centre of the view (also the way to add one without a mouse drag).
 */
export default function TwinPalette({ onAddAtCentre, onDraw, drawing, disabled }) {
  const t = useTranslation()
  const { categories, warnings } = useModelLibrary()
  return (
    <div className={styles.palette}>
      <p className={styles.paletteHint}>{t('Drag onto the floor, or click to add at the centre of the view.')}</p>
      {warnings.map((message, i) => <p key={i} role="alert">{message}</p>)}
      <button type="button" className={`${styles.tile} ${styles.drawTile}`} aria-pressed={drawing}
        disabled={disabled} onClick={onDraw}>
        <Draw style={{ fontSize: 16 }} />
        {drawing ? t('Stop drawing') : t('Draw a belt')}
      </button>
      {categories.map(({ title, color, tiles }) => (
        <details key={title} className={styles.category} open>
          <summary>{tiles.some(tile => !tile.file) ? t(title) : title} <span>{tiles.length}</span></summary>
          {tiles.length === 0 && <p className={styles.paletteHint}>{t('Upload a GLB in Config & setup.')}</p>}
          <div className={styles.categoryTiles}>
            {groupTiles(tiles).map(group => (
              <Fragment key={group.name}>
                {group.name && <h5 className={styles.line}>{t(group.name)}</h5>}
                {group.tiles.map(({ key, label, file, holds }) => {
                  const Icon = icons[key]
                  return (
                    <button
                      key={key}
                      type="button"
                      className={styles.tile}
                      draggable={!disabled}
                      disabled={disabled}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_TYPE, key)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() => onAddAtCentre(key)}
                    >
                      {Icon ? <Icon style={{ color, fontSize: 16 }} /> : <span className={styles.tileSwatch} style={{ background: color }} />}
                      {file ? label : t(label)}
                      {holds && <span className={styles.tileHolds}>{t(holds)}</span>}
                    </button>
                  )
                })}
              </Fragment>
            ))}
          </div>
        </details>
      ))}
    </div>
  )
}
