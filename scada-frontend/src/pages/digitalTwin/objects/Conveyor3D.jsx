import { modelRotation } from '../twinDoc'
import LibraryModel, { isLibraryModel } from './LibraryModel'
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, RepeatWrapping, Shape, SRGBColorSpace } from 'three'
import { SelectionEdges, Tag, pointerHandlers } from './parts'

const SLAT_M = 0.6 // one stripe period, in metres of belt

function slatTexture(lengthM) {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 16
  const g = c.getContext('2d')
  g.fillStyle = '#2b3a55'
  g.fillRect(0, 0, 64, 16)
  g.fillStyle = '#4f6a96'
  g.fillRect(0, 0, 10, 16)
  const t = new CanvasTexture(c)
  t.wrapS = RepeatWrapping
  t.wrapT = RepeatWrapping
  t.repeat.set(Math.max(1, lengthM / SLAT_M), 1)
  t.colorSpace = SRGBColorSpace
  return t
}

const STATE_TINT = { nodata: '#c98a1b', stopped: '#5a6478' }

// Fixed markings stay readable at high speeds and point along beltFrame's local +X.
function DirectionArrows({ length, width }) {
  const arrows = useMemo(() => {
    const count = Math.max(1, Math.round(length / 1.8))
    const pitch = length / count
    const size = Math.min(0.75, pitch * 0.7, width)
    return Array.from({ length: count }, (_, i) => {
      const x = (i + 0.5) * pitch - length / 2
      const arrow = new Shape()
      arrow.moveTo(x - size * 0.5, size * 0.09)
      arrow.lineTo(x, size * 0.09)
      arrow.lineTo(x, size * 0.33)
      arrow.lineTo(x + size * 0.5, 0)
      arrow.lineTo(x, -size * 0.33)
      arrow.lineTo(x, -size * 0.09)
      arrow.lineTo(x - size * 0.5, -size * 0.09)
      arrow.closePath()
      return arrow
    })
  }, [length, width])
  return (
    <mesh position={[0, 0.016, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <shapeGeometry args={[arrows]} />
      <meshBasicMaterial color="#a8eaff" toneMapped={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
    </mesh>
  )
}

/** A belt: frame, a striped surface that scrolls at the belt's speed, and a speed tag. */
export default function Conveyor3D({ obj, model, speed, selected, animate, onSelect, onObjectDown }) {
  const [length, height, width] = obj.size
  const surfaceLength = Math.max(0.01, length - 0.1)
  const surfaceWidth = Math.max(0.01, width - 0.2)
  const texture = useMemo(() => slatTexture(length), [length])
  useEffect(() => () => texture.dispose(), [texture])

  useFrame((_, dt) => {
    if (animate && speed?.mps > 0) texture.offset.x -= (speed.mps * Math.min(dt, 0.1)) / SLAT_M / texture.repeat.x
  })

  const state = speed?.state
  const tint = STATE_TINT[state]
  const value = `${(speed?.mps ?? 0).toFixed(2)} m/s`
  const detail = state === 'nodata' ? 'NO DATA' : state === 'stopped' ? 'STOPPED'
    : state === 'retained' ? `${value} (last known)` : value

  return (
    <group position={obj.position} rotation={modelRotation(obj)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {isLibraryModel(obj) ? (
        <LibraryModel obj={obj} model={model} selected={selected} />
      ) : (
        <mesh>
          <boxGeometry args={[length, height, width]} />
          <meshStandardMaterial color={tint ?? '#34476b'} />
          <SelectionEdges selected={selected} />
        </mesh>
      )}
      <mesh position={[0, height / 2 + 0.01, 0]}>
        <boxGeometry args={[surfaceLength, 0.03, surfaceWidth]} />
        <meshStandardMaterial map={texture} color={tint ?? '#ffffff'} />
        <DirectionArrows length={surfaceLength} width={surfaceWidth} />
      </mesh>
      <Tag position={[0, height / 2 + 0.9, 0]} label={obj.label} detail={detail} warn={state === 'nodata'} />
    </group>
  )
}
