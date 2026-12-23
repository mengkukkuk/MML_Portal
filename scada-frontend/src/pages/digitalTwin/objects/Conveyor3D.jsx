import { modelRotation } from '../twinDoc'
import { pointOn, routes, shapeOf } from '../beltPath'
import { isJoined, runHead } from '../beltLinks'
import ShapedBelt from './ShapedBelt'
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

/** Where the tag floats: over the middle of the piece's (first) line. */
function tagPoint(obj) {
  if (shapeOf(obj) !== 'path') return [0, 0]
  const points = routes(obj)['in>out']
  const at = pointOn(points, obj.size[0] / 2)
  return [at.x, at.z]
}

/**
 * A belt: frame, a striped surface that scrolls at the belt's speed, and a speed tag.
 * Joined belts are one belt, so only the first piece of a run carries the tag.
 */
export default function Conveyor3D({ obj, model, net, speed, selected, animate, onSelect, onObjectDown }) {
  const [length, height, width] = obj.size
  const shaped = !isLibraryModel(obj) && shapeOf(obj) !== 'straight'
  // A free end is inset to show the frame; a joined one runs right up to the next piece.
  const start = -length / 2 + (isJoined(net, obj.id, 'in') ? 0 : 0.05)
  const end = length / 2 - (isJoined(net, obj.id, 'out') ? 0 : 0.05)
  const surfaceLength = Math.max(0.01, end - start)
  const surfaceWidth = Math.max(0.01, width - Math.min(0.2, width * 0.25))
  const head = runHead(net, obj.id)?.id === obj.id
  const texture = useMemo(() => slatTexture(shaped ? SLAT_M : length), [shaped, length])
  useEffect(() => () => texture.dispose(), [texture])

  useFrame((_, dt) => {
    if (animate && speed?.mps > 0) texture.offset.x -= (speed.mps * Math.min(dt, 0.1)) / SLAT_M / texture.repeat.x
  })

  const state = speed?.state
  const tint = STATE_TINT[state]
  const value = `${(speed?.mps ?? 0).toFixed(2)} m/s`
  const detail = state === 'nodata' ? 'NO DATA' : state === 'stopped' ? 'STOPPED'
    : state === 'retained' ? `${value} (last known)` : value

  const [tagX, tagZ] = tagPoint(obj)

  return (
    <group position={obj.position} rotation={modelRotation(obj)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {shaped ? (
        <ShapedBelt obj={obj} net={net} texture={texture} tint={tint} selected={selected} slatM={SLAT_M} />
      ) : (
        <>
          {isLibraryModel(obj) ? (
            <LibraryModel obj={obj} model={model} selected={selected} />
          ) : (
            <mesh>
              <boxGeometry args={[length, height, width]} />
              <meshStandardMaterial color={tint ?? '#34476b'} />
              <SelectionEdges selected={selected} />
            </mesh>
          )}
          <mesh position={[(start + end) / 2, height / 2 + 0.01, 0]}>
            <boxGeometry args={[surfaceLength, 0.03, surfaceWidth]} />
            <meshStandardMaterial map={texture} color={tint ?? '#ffffff'} />
            <DirectionArrows length={surfaceLength} width={surfaceWidth} />
          </mesh>
        </>
      )}
      {(head || obj.options?.titleSize) && <Tag position={[tagX, height / 2 + 0.9, tagZ]} label={obj.label} titleSize={obj.options?.titleSize} detail={head ? detail : null} warn={state === 'nodata'} />}
    </group>
  )
}
