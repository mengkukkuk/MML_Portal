import { modelRotation } from '../twinDoc'
import LibraryModel, { isLibraryModel } from './LibraryModel'
import { Beacon, SelectionEdges, Tag, pointerHandlers } from './parts'

/** Industrial inspection camera with an adjustable steel stand. */
export default function Camera3D({ obj, model, tone, selected, onSelect, onObjectDown }) {
  const [w, h, d] = obj.size
  return (
    <group position={obj.position} rotation={modelRotation(obj)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {isLibraryModel(obj) ? (
        <LibraryModel obj={obj} model={model} selected={selected} />
      ) : <CameraBody w={w} h={h} d={d} obj={obj} selected={selected} />}
      <group position={[w * 0.34, h * 0.4, -d * 0.1]} scale={0.35}>
        <Beacon tone={tone} position={[0, 0, 0]} />
      </group>
      <Tag position={[0, h / 2 + 0.45, 0]} label={obj.label} titleSize={obj.options?.titleSize} />
    </group>
  )
}

function CameraBody({ w, h, d, obj, selected }) {
  const horizontal = obj.options?.variant === 'horizontal'
  const metal = { metalness: 0.75, roughness: 0.35 }
  return (
    <>
      <mesh>
        <boxGeometry args={[Math.max(w, 0.6), h, Math.max(d, 0.6)]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        <SelectionEdges selected={selected} />
      </mesh>
      <group scale={[w, h, d]}>
        {/* Bolted foot, upright and camera mounting arm. */}
        {[
          [[0, -0.47, 0], [0.9, 0.06, 0.9]],
          [[0, -0.015, 0.34], [0.12, 0.85, 0.12]],
          [[0, 0.36, 0.1], [0.22, 0.055, 0.58]],
        ].map(([position, size], i) => (
          <mesh key={i} position={position}>
            <boxGeometry args={size} />
            <meshStandardMaterial color="#94a3ad" {...metal} />
          </mesh>
        ))}
        {[-0.34, 0.34].flatMap((x) => [-0.34, 0.34].map((z) => (
          <mesh key={`${x}-${z}`} position={[x, -0.425, z]}>
            <cylinderGeometry args={[0.045, 0.045, 0.03, 6]} />
            <meshStandardMaterial color="#ccd4da" {...metal} />
          </mesh>
        )))}
        <group position={horizontal ? [0, 0.22, 0.06] : [0, 0, 0]} rotation-x={horizontal ? Math.PI / 2 : 0}>
          <group scale-y={horizontal ? 1.45 : 1} position={horizontal ? [0, -0.41325, 0.1] : [0, 0, 0]}>
            <mesh position={[0, 0.285, -0.1]}>
              <boxGeometry args={[0.58, 0.23, 0.48]} />
              <meshStandardMaterial color={obj.color ?? '#437a92'} {...metal} />
            </mesh>
            {[0.16, 0.41].map((y) => (
              <mesh key={y} position={[0, y, -0.1]}>
                <boxGeometry args={[0.61, 0.035, 0.51]} />
                <meshStandardMaterial color="#26313a" {...metal} />
              </mesh>
            ))}
            {/* Cooling ribs on both sides of the anodized housing. */}
            {[-1, 1].flatMap((side) => [0.21, 0.25, 0.29, 0.33, 0.37].map((y) => (
              <mesh key={`${side}-${y}`} position={[side * 0.305, y, -0.1]}>
                <boxGeometry args={[0.045, 0.012, 0.43]} />
                <meshStandardMaterial color="#80949e" {...metal} />
              </mesh>
            )))}
            {/* C-mount lens and separate focus / aperture rings. */}
            {[
              [0.128, 0.19, 0.035, '#aab6bf'],
              [0.075, 0.145, 0.075, '#1d252d'],
              [0.025, 0.165, 0.03, '#45515c'],
              [-0.02, 0.14, 0.06, '#1d252d'],
              [-0.062, 0.16, 0.025, '#45515c'],
            ].map(([y, radius, height, color]) => (
              <mesh key={y} position={[0, y, -0.1]}>
                <cylinderGeometry args={[radius, radius, height, 32]} />
                <meshStandardMaterial color={color} {...metal} />
              </mesh>
            ))}
            <mesh position={[0, -0.076, -0.1]}>
              <cylinderGeometry args={[0.115, 0.115, 0.006, 32]} />
              <meshStandardMaterial color="#123d58" metalness={0.85} roughness={0.12} emissive="#167a9b" emissiveIntensity={0.2} />
            </mesh>
            {/* Rear power and data connectors with rubber cable boots. */}
            {[-0.14, 0.14].map((x) => (
              <group key={x} position={[x, 0.29, 0.18]} rotation-x={Math.PI / 2}>
                <mesh>
                  <cylinderGeometry args={[0.055, 0.055, 0.08, 12]} />
                  <meshStandardMaterial color="#aab6bf" {...metal} />
                </mesh>
                <mesh position={[0, 0.075, 0]}>
                  <cylinderGeometry args={[0.036, 0.045, 0.09, 12]} />
                  <meshStandardMaterial color="#19232b" roughness={0.8} />
                </mesh>
              </group>
            ))}
          </group>
        </group>
      </group>
    </>
  )
}
