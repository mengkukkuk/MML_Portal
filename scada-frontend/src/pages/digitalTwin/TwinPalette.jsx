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
import { useModelLibrary } from './ModelLibraryProvider'
import styles from './TwinEditor.module.css'

export const DRAG_TYPE = 'application/x-twin-symbol'

const icons = {
  tower: Traffic, warning: WarningAmber, alarm: NotificationsActive,
  gate: Garage, counter: Pin, message: TextFields,
  control: ElectricBolt, filler: Liquor, packer: TakeoutDining, palletizer: PrecisionManufacturing,
  horizontal: Videocam, bottle: WineBar, can: ViewInAr, glass: LocalDrink, carton: Inventory2,
}

/**
 * The symbols an admin can add. Drag a tile onto the floor to place it there, or click
 * it to add it at the centre of the view (also the way to add one without a mouse drag).
 */
export default function TwinPalette({ onAddAtCentre, disabled }) {
  const { categories, warnings } = useModelLibrary()
  return (
    <div className={styles.palette}>
      <p className={styles.paletteHint}>Drag onto the floor, or click to add at the centre of the view.</p>
      {warnings.map((message, i) => <p key={i} role="alert">{message}</p>)}
      {categories.map(({ title, color, tiles }) => (
        <details key={title} className={styles.category} open>
          <summary>{title} <span>{tiles.length}</span></summary>
          {tiles.length === 0 && <p className={styles.paletteHint}>Upload a GLB in Config &amp; setup.</p>}
          <div className={styles.categoryTiles}>
            {tiles.map(({ key, label }) => {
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
                  {label}
                </button>
              )
            })}
          </div>
        </details>
      ))}
    </div>
  )
}
