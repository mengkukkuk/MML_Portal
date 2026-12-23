import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import { surfaceGeometry } from './beltMesh'
import { pathLength, roundCorners } from './beltPath'
import { linkIn, linkOut, network } from './beltLinks'
import { Tag } from './objects/parts'

const DECK_M = 0.42 // just above a standard belt's surface
const PLAN_HEIGHT_M = 18

/** Look straight down while drawing, and put the camera back afterwards. */
function PlanView() {
  const get = useThree((s) => s.get)
  const controls = useThree((s) => s.controls)
  useEffect(() => {
    if (!controls) return undefined
    const { camera } = get()
    const position = camera.position.clone()
    const target = controls.target.clone()
    const rotate = controls.enableRotate
    controls.enableRotate = false
    // A hair off vertical keeps "up the screen" pointing to -Z.
    camera.position.set(target.x, Math.max(PLAN_HEIGHT_M, position.distanceTo(target)), target.z + 0.001)
    controls.update()
    return () => {
      controls.enableRotate = rotate
      camera.position.copy(position)
      controls.target.copy(target)
      controls.update()
    }
  }, [get, controls])
  return null
}

function Dot({ at, color, radius = 0.09 }) {
  return (
    <mesh position={[at[0], DECK_M + 0.05, at[1]]}>
      <sphereGeometry args={[radius, 12, 12]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  )
}

function Ring({ at, color }) {
  return (
    <mesh position={[at[0], DECK_M + 0.06, at[1]]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.22, 0.3, 24]} />
      <meshBasicMaterial color={color} toneMapped={false} depthTest={false} />
    </mesh>
  )
}

/** The belt being drawn: its corners so far, the next one under the pointer and free ends. */
export default function DrawBeltLayer({ scene, clicks, hover }) {
  const points = useMemo(() => {
    const list = [...clicks, ...(hover ? [hover] : [])].map((c) => c.at)
    return list.filter((p, i) => i === 0 || Math.hypot(p[0] - list[i - 1][0], p[1] - list[i - 1][1]) > 0.01)
  }, [clicks, hover])
  const line = useMemo(() => (points.length > 1 ? roundCorners(points) : null), [points])
  const width = clicks[0]?.port?.width ?? hover?.port?.width ?? 1
  const ribbon = useMemo(() => line && surfaceGeometry(line, width, DECK_M, 1), [line, width])
  useEffect(() => () => ribbon?.dispose(), [ribbon])
  const free = useMemo(() => {
    const net = network(scene)
    return [...net.ends].flatMap(([id, ends]) => ends
      .filter((end) => !linkIn(net, id, end.name) && !linkOut(net, id, end.name))
      .map((end) => [end.at.x, end.at.z]))
  }, [scene])

  return (
    <>
      <PlanView />
      {free.map((at, i) => <Dot key={i} at={at} color="#f59e0b" />)}
      {ribbon && (
        <mesh geometry={ribbon}>
          <meshBasicMaterial color="#4f6a96" transparent opacity={0.65} />
        </mesh>
      )}
      {line && (
        <Line points={line.map(([x, z]) => [x, DECK_M + 0.02, z])} color="#a8eaff" lineWidth={2}
          dashed dashSize={0.25} gapSize={0.15} />
      )}
      {clicks.map((c, i) => <Dot key={i} at={c.at} color="#a8eaff" />)}
      {hover && <Ring at={hover.at} color={hover.port ? '#f59e0b' : '#a8eaff'} />}
      {hover && line && (
        <Tag position={[hover.at[0], 1.1, hover.at[1]]} label={`${pathLength(line).toFixed(1)} m`} />
      )}
    </>
  )
}
