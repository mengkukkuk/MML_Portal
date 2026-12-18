import { Beacon, SelectionEdges, Tag, pointerHandlers, toRad } from './parts'

/** A vision camera on a post. Its beacon is the last verdict: green OK, red NG, grey offline. */
export default function Camera3D({ obj, tone, selected, onSelect, onObjectDown }) {
  const [w, h, d] = obj.size
  const head = Math.max(w, 0.4)
  return (
    <group position={obj.position} rotation-y={toRad(obj.rotY)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {/* invisible hit box so the thin post is easy to grab */}
      <mesh visible={false}>
        <boxGeometry args={[Math.max(w, 0.6), h, Math.max(d, 0.6)]} />
        <meshBasicMaterial />
        <SelectionEdges selected={selected} />
      </mesh>
      <mesh position={[0, -0.1, 0]}>
        <cylinderGeometry args={[0.05, 0.05, h - 0.2, 12]} />
        <meshStandardMaterial color="#8896b3" />
      </mesh>
      <mesh position={[0, h / 2 - 0.15, 0]}>
        <boxGeometry args={[head, 0.3, head]} />
        <meshStandardMaterial color={obj.color ?? '#2f6fbd'} />
      </mesh>
      <mesh position={[0, h / 2 - 0.4, 0]}>
        <cylinderGeometry args={[0.1, 0.14, 0.2, 16]} />
        <meshStandardMaterial color="#10192b" />
      </mesh>
      <Beacon tone={tone} position={[head / 2 + 0.05, h / 2 - 0.05, 0]} />
      <Tag position={[0, h / 2 + 0.45, 0]} label={obj.label} />
    </group>
  )
}
