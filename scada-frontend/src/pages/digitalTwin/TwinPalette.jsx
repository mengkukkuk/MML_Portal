import ElectricBolt from '@mui/icons-material/ElectricBolt'
import Liquor from '@mui/icons-material/Liquor'
import Inventory2 from '@mui/icons-material/Inventory2'
import PrecisionManufacturing from '@mui/icons-material/PrecisionManufacturing'
import Videocam from '@mui/icons-material/Videocam'
import LocalDrink from '@mui/icons-material/LocalDrink'
import ViewInAr from '@mui/icons-material/ViewInAr'
import TakeoutDining from '@mui/icons-material/TakeoutDining'
import WineBar from '@mui/icons-material/WineBar'
import { VARIANTS } from './twinDoc'
import styles from './TwinEditor.module.css'

export const DRAG_TYPE = 'application/x-twin-symbol'

const icons = {
  control: ElectricBolt, filler: Liquor, packer: TakeoutDining, palletizer: PrecisionManufacturing,
  horizontal: Videocam, bottle: WineBar, can: ViewInAr, glass: LocalDrink, carton: Inventory2,
}

const categories = [
  ['conveyor', 'Conveyor', '#d9902f', 'Conveyor'],
  ['machine', 'Machine', '#566a8f', 'Standard machine'],
  ['camera', 'Camera', '#2f6fbd', 'Downward camera'],
  ['product', 'Product', '#2e9d5b', 'Standard product'],
].map(([type, title, color, label]) => ({
  type, title, color,
  tiles: [{ key: type, label }, ...VARIANTS.filter(v => v.type === type)],
}))

/**
 * The symbols an admin can add. Drag a tile onto the floor to place it there, or click
 * it to add it at the centre of the view (also the way to add one without a mouse drag).
 */
export default function TwinPalette({ onAddAtCentre, disabled }) {
  return (
    <div className={styles.palette}>
      <p className={styles.paletteHint}>Drag onto the floor, or click to add at the centre of the view.</p>
      {categories.map(({ type, title, color, tiles }) => (
        <details key={type} className={styles.category} open>
          <summary>{title} <span>{tiles.length}</span></summary>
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
