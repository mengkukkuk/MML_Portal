import { createContext, useContext, useEffect, useMemo } from 'react'
import { Edges } from '@react-three/drei'
import { CanvasTexture, SRGBColorSpace } from 'three'

/** Beacon colours by `beaconTone` (status.js). */
export const TONE_COLOR = { ok: '#22c55e', crit: '#ef4444', warn: '#f59e0b', idle: '#6b7a99' }

export const SELECT_COLOR = '#f59e0b'

export function Beacon({ tone, position }) {
  const color = TONE_COLOR[tone]
  if (!color) return null
  return (
    <mesh position={position}>
      <sphereGeometry args={[0.14, 16, 16]} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={tone === 'idle' ? 0.1 : 0.9} />
    </mesh>
  )
}

/** False while the resize box is drawn in the outline's place. */
export const OutlineContext = createContext(true)

/** Orange outline around the selected object's box. */
export function SelectionEdges({ selected }) {
  const shown = useContext(OutlineContext)
  return selected && shown ? <Edges color={SELECT_COLOR} threshold={15} scale={1.03} /> : null
}

/** Draw a tag (name, and an optional pill under it) to a canvas. */
function drawTag(label, detail, warn, titleSize) {
  const scale = Math.min(3, Math.max(0.5, titleSize / 100))
  const titleHeight = Math.ceil(56 * scale)
  const c = document.createElement('canvas')
  const g = c.getContext('2d')
  const titleFont = `600 ${30 * scale}px system-ui, sans-serif`
  const detailFont = `700 ${26 * scale}px system-ui, sans-serif`
  g.font = titleFont
  const titleWidth = g.measureText(label).width + 16 * scale
  g.font = detailFont
  const pillWidth = detail ? Math.min(2048, g.measureText(detail).width + 28 * scale) : 0
  c.width = Math.min(2048, Math.ceil(Math.max(titleWidth, pillWidth)))
  c.height = titleHeight * (detail ? 2 : 1)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = titleFont
  g.lineWidth = 6 * scale
  g.strokeStyle = 'rgba(0,0,0,0.85)'
  g.strokeText(label, c.width / 2, titleHeight / 2, c.width - 12 * scale)
  g.fillStyle = '#e6edf7'
  g.fillText(label, c.width / 2, titleHeight / 2, c.width - 12 * scale)
  if (detail) {
    g.font = detailFont
    g.fillStyle = warn ? '#f59e0b' : 'rgba(40,110,190,0.85)'
    g.beginPath()
    g.roundRect((c.width - pillWidth) / 2, titleHeight + 6 * scale, pillWidth, 40 * scale, 20 * scale)
    g.fill()
    g.fillStyle = warn ? '#1b1200' : '#dff0ff'
    g.fillText(detail, c.width / 2, titleHeight + 27 * scale, pillWidth - 28 * scale)
  }
  return c
}

/**
 * A label floating above an object: its name and, optionally, a pill under it (the
 * belt's speed, or an amber "NO DATA"). A screen-size sprite drawn on a canvas -
 * no DOM overlay and no font download, so it works on a plant PC with no internet.
 */
export function Tag({ position, label, detail, warn, titleSize = 100 }) {
  const texture = useMemo(() => {
    const t = new CanvasTexture(drawTag(label, detail, warn, titleSize))
    t.colorSpace = SRGBColorSpace
    return t
  }, [label, detail, warn, titleSize])
  useEffect(() => () => texture.dispose(), [texture])
  const { width, height } = texture.image
  const unit = 0.021 / 56
  // Grow larger title and data pairs upward so they stay clear of the model.
  const anchor = detail ? Math.min(0.5, 56 / height) : 0.5
  return (
    <sprite position={position} center={[0.5, anchor]} scale={[unit * width, unit * height, 1]} renderOrder={10}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} transparent />
    </sprite>
  )
}

export function pointerHandlers({ obj, onSelect, onObjectDown }) {
  return {
    // A drag that ends where it began is a move of the view, not a pick (`delta` is in pixels).
    onClick: (e) => { e.stopPropagation(); if (e.delta <= 8) onSelect?.(obj.id) },
    onPointerDown: onObjectDown ? (e) => onObjectDown(obj, e) : undefined,
    onPointerOver: (e) => { e.stopPropagation(); document.body.style.cursor = 'pointer' },
    onPointerOut: () => { document.body.style.cursor = '' },
  }
}
