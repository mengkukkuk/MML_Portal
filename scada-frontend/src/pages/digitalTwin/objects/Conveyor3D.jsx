import { modelRotation } from '../twinDoc'
import LibraryModel, { isLibraryModel } from './LibraryModel'
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three'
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

/** A belt: frame, a striped surface that scrolls at the belt's speed, and a speed tag. */
export default function Conveyor3D({ obj, model, speed, selected, animate, onSelect, onObjectDown }) {
  const [length, height, width] = obj.size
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
        <boxGeometry args={[Math.max(0.01, length - 0.1), 0.03, Math.max(0.01, width - 0.2)]} />
        <meshStandardMaterial map={texture} color={tint ?? '#ffffff'} />
      </mesh>
      <Tag position={[0, height / 2 + 0.9, 0]} label={obj.label} detail={detail} warn={state === 'nodata'} />
    </group>
  )
}
