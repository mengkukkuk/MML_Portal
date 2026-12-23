import { useEffect, useMemo } from 'react'
import { Shape, ShapeGeometry } from 'three'
import { bodyGeometry, surfaceGeometry } from '../beltMesh'
import { pathLength, pointOn, ports, routes, shapeOf } from '../beltPath'
import { armRole } from '../beltLinks'
import { SelectionEdges } from './parts'

const EDGE_M = 0.2 // frame showing either side of the belt surface

/**
 * The lengths of belt a shaped piece is made of, each `{points, width}` in the direction
 * products travel. A junction arm runs the way its belt does; a free one defaults to
 * feeding from the west.
 */
function strips(obj, net) {
  const [length, , width] = obj.size
  const x = length / 2
  const shape = shapeOf(obj)
  if (shape === 'curve' || shape === 'path') return [{ points: routes(obj)['in>out'], width }]
  if (shape === 'splitter' || shape === 'joiner') {
    const split = shape === 'splitter'
    const join = split ? -length * 0.1 : length * 0.1
    const full = split ? [[-x, 0], [join, 0]] : [[join, 0], [x, 0]]
    const lanes = [-width / 4, width / 4].map((z) => ({
      points: split ? [[join, z], [x, z]] : [[-x, z], [join, z]], width: width / 2 - 0.03,
    }))
    return [{ points: full, width }, ...lanes]
  }
  const half = width / 2
  const tip = Math.max(x, half + 0.05)
  return ports(obj).map(({ name, dir: [dx, dz] }) => {
    const role = armRole(net, obj.id, name) ?? (name === 'west' ? 'in' : 'out')
    const points = [[dx * half, dz * half], [dx * tip, dz * tip]]
    return { points: role === 'in' ? points.reverse() : points, width }
  })
}

const arrow = (() => {
  const s = new Shape()
  s.moveTo(-0.5, 0.09)
  s.lineTo(0, 0.09)
  s.lineTo(0, 0.33)
  s.lineTo(0.5, 0)
  s.lineTo(0, -0.33)
  s.lineTo(0, -0.09)
  s.lineTo(-0.5, -0.09)
  s.closePath()
  return new ShapeGeometry(s)
})()

function Arrows({ points, width, y }) {
  const length = pathLength(points)
  const count = Math.max(1, Math.round(length / 1.8))
  const size = Math.min(0.6, (length / count) * 0.7, width * 0.8)
  return Array.from({ length: count }, (_, i) => {
    const at = pointOn(points, ((i + 0.5) / count) * length)
    return (
      <group key={i} position={[at.x, y, at.z]} rotation={[0, Math.atan2(-at.dz, at.dx), 0]}>
        <mesh geometry={arrow} rotation={[-Math.PI / 2, 0, 0]} scale={size} dispose={null}>
          <meshBasicMaterial color="#a8eaff" toneMapped={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        </mesh>
      </group>
    )
  })
}

function Strip({ points, width, height, texture, tint, selected, slatM }) {
  const surface = Math.max(0.05, width - Math.min(EDGE_M, width * 0.25))
  const body = useMemo(() => bodyGeometry(points, width, height), [points, width, height])
  const top = useMemo(() => surfaceGeometry(points, surface, height / 2 + 0.012, slatM), [points, surface, height, slatM])
  useEffect(() => () => { body.dispose(); top.dispose() }, [body, top])
  return (
    <>
      <mesh geometry={body}>
        <meshStandardMaterial color={tint ?? '#34476b'} />
        <SelectionEdges selected={selected} />
      </mesh>
      <mesh geometry={top}>
        <meshStandardMaterial map={texture} color={tint ?? '#ffffff'} />
      </mesh>
      <Arrows points={points} width={surface} y={height / 2 + 0.03} />
    </>
  )
}

/** Curves, junctions, splitters, joiners and drawn belts. */
export default function ShapedBelt({ obj, net, texture, tint, selected, slatM }) {
  const [, height, width] = obj.size
  const list = useMemo(() => strips(obj, net), [obj, net])
  const junction = shapeOf(obj) === 'tee' || shapeOf(obj) === 'cross'
  return (
    <>
      {junction && (
        <mesh>
          <boxGeometry args={[width, height + 0.004, width]} />
          <meshStandardMaterial color={tint ?? '#4f6a96'} />
          <SelectionEdges selected={selected} />
        </mesh>
      )}
      {list.map((strip, i) => (
        <Strip key={i} {...strip} height={height} texture={texture} tint={tint} selected={selected} slatM={slatM} />
      ))}
    </>
  )
}
