import { useEffect, useMemo } from 'react'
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

/** Orange outline around the selected object's box. */
export function SelectionEdges({ selected }) {
  return selected ? <Edges color={SELECT_COLOR} threshold={15} scale={1.03} /> : null
}

const TAG_W = 512

/** Draw a tag (name, and an optional pill under it) to a canvas. */
function drawTag(label, detail, warn) {
  const h = detail ? 112 : 56
  const c = document.createElement('canvas')
  c.width = TAG_W
  c.height = h
  const g = c.getContext('2d')
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '600 30px system-ui, sans-serif'
  g.lineWidth = 6
  g.strokeStyle = 'rgba(0,0,0,0.85)'
  g.strokeText(label, TAG_W / 2, 28)
  g.fillStyle = '#e6edf7'
  g.fillText(label, TAG_W / 2, 28)
  if (detail) {
    g.font = '700 26px system-ui, sans-serif'
    const w = g.measureText(detail).width + 28
    g.fillStyle = warn ? '#f59e0b' : 'rgba(40,110,190,0.85)'
    g.beginPath()
    g.roundRect((TAG_W - w) / 2, 62, w, 40, 20)
    g.fill()
    g.fillStyle = warn ? '#1b1200' : '#dff0ff'
    g.fillText(detail, TAG_W / 2, 83)
  }
  return c
}

/**
 * A label floating above an object: its name and, optionally, a pill under it (the
 * belt's speed, or an amber "NO DATA"). A screen-size sprite drawn on a canvas -
 * no DOM overlay and no font download, so it works on a plant PC with no internet.
 */
export function Tag({ position, label, detail, warn }) {
  const texture = useMemo(() => {
    const t = new CanvasTexture(drawTag(label, detail, warn))
    t.colorSpace = SRGBColorSpace
    return t
  }, [label, detail, warn])
  useEffect(() => () => texture.dispose(), [texture])
  const hPx = texture.image.height
  const sy = 0.021 * (hPx / 56)
  return (
    <sprite position={position} scale={[sy * (TAG_W / hPx), sy, 1]} renderOrder={10}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} transparent />
    </sprite>
  )
}

export const toRad = (deg) => (deg * Math.PI) / 180

export function pointerHandlers({ obj, onSelect, onObjectDown }) {
  return {
    onClick: (e) => { e.stopPropagation(); onSelect?.(obj.id) },
    onPointerDown: onObjectDown ? (e) => onObjectDown(obj, e) : undefined,
    onPointerOver: (e) => { e.stopPropagation(); document.body.style.cursor = 'pointer' },
    onPointerOut: () => { document.body.style.cursor = '' },
  }
}
