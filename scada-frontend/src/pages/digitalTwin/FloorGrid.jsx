import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Grid } from '@react-three/drei'
import { CanvasTexture, Matrix4, SRGBColorSpace } from 'three'
import { GRID_METRES, MAJOR_METRES, gridTicks } from './gridTicks.js'

const noHit = () => {}

function Tick({ tick, white, unit }) {
  const { x, z, label, axis } = tick
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 96
    canvas.height = 36
    const g = canvas.getContext('2d')
    g.scale(2, 2)
    g.font = 'bold 11px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const w = g.measureText(label).width + 10
    g.fillStyle = white ? 'rgba(255,255,255,.93)' : 'rgba(11,18,32,.92)'
    g.beginPath()
    g.roundRect(24 - w / 2, 0, w, 18, 4)
    g.fill()
    g.fillStyle = axis === 'z' ? (white ? '#12665f' : '#69d5c6') : (white ? '#22538d' : '#94c4ff')
    g.fillText(label, 24, 9)
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    return map
  }, [label, axis, white])
  useEffect(() => () => texture.dispose(), [texture])
  return <sprite position={[x, 0.015, z]} scale={[48 * unit, 18 * unit, 1]} raycast={noHit}>
    <spriteMaterial map={texture} sizeAttenuation={false} transparent depthWrite={false} toneMapped={false} />
  </sprite>
}

function GridNumbers({ white }) {
  const { width, height } = useThree(s => s.size)
  const camera = useThree(s => s.camera)
  const previous = useRef(new Matrix4())
  const [ticks, setTicks] = useState([])
  useFrame(() => {
    camera.updateMatrixWorld()
    if (previous.current.equals(camera.matrixWorld)) return
    previous.current.copy(camera.matrixWorld)
    const next = gridTicks(camera, width, height)
    if (next.length !== ticks.length || next.some((t, i) => t.label !== ticks[i].label || t.x !== ticks[i].x || t.z !== ticks[i].z)) {
      setTicks(next)
    }
  })
  const unit = 2 / (height * camera.projectionMatrix.elements[5])
  return ticks.map(t => <Tick key={t.label} tick={t} unit={unit} white={white} />)
}

export default function FloorGrid({ white, numbers }) {
  const { width, height } = useThree(s => s.size)
  const grid = useRef()
  useLayoutEffect(() => {
    // Keep the transparent floor from cutting through metre labels at low angles.
    grid.current.material.depthWrite = false
  }, [])
  return <>
    <Grid ref={grid} args={[GRID_METRES, GRID_METRES]} cellSize={1} sectionSize={MAJOR_METRES}
      cellColor={white ? '#aabbd0' : '#334a70'} sectionColor={white ? '#849fbe' : '#45648f'}
      cellThickness={0.9} sectionThickness={1.1} fadeDistance={GRID_METRES} fadeFrom={0}
      renderOrder={-1} raycast={noHit} />
    {numbers && <GridNumbers key={width + 'x' + height} white={white} />}
  </>
}
