import styles from './TwinEditor.module.css'

export const DRAG_TYPE = 'application/x-twin-symbol'

const TILES = [
  ['conveyor', 'Conveyor', '#d9902f'],
  ['machine', 'Machine', '#566a8f'],
  ['camera', 'Camera', '#2f6fbd'],
  ['product', 'Product', '#2e9d5b'],
]

/**
 * The symbols an admin can add. Drag a tile onto the floor to place it there, or click
 * it to add it at the centre of the view (also the way to add one without a mouse drag).
 */
export default function TwinPalette({ onAddAtCentre, disabled }) {
  return (
    <div className={styles.palette}>
      <p className={styles.paletteHint}>Drag onto the floor, or click to add at the centre of the view.</p>
      {TILES.map(([type, label, color]) => (
        <button
          key={type}
          type="button"
          className={styles.tile}
          draggable={!disabled}
          disabled={disabled}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, type)
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={() => onAddAtCentre(type)}
        >
          <span className={styles.tileSwatch} style={{ background: color }} />
          {label}
        </button>
      ))}
    </div>
  )
}
