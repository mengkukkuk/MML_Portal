import LibraryModel, { isLibraryModel } from './LibraryModel'
import { SymbolModel } from './SymbolModel'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { advance } from '../motion'
import { VARIANTS, beltFrame, beltOffset, modelRotation } from '../twinDoc'
import { SelectionEdges, pointerHandlers } from './parts'

/**
 * A product. While it rides a belt it travels along it at the belt's resolved speed
 * and loops back to the start; otherwise (or while editing) it stays where it is
 * stored. The travelled distance is runtime state, never saved - the stored position
 * is only where the loop starts.
 */
export default function Product3D({ obj, model, belt, speed, selected, animate, onSelect, onObjectDown }) {
  const group = useRef()
  const s = useRef(0)
  const [x, , z] = obj.position

  const [w, h, d] = obj.size
  const frame = useMemo(() => belt ? beltFrame(belt, h) : null, [belt, h])
  useEffect(() => {
    s.current = belt ? beltOffset(belt, [x, z], h) : 0
  }, [belt, h, x, z])

  useFrame((_, dt) => {
    const g = group.current
    if (!g || !belt || !animate) return
    s.current = advance(s.current, speed?.mps ?? 0, Math.min(dt, 0.1), belt.size[0])
    g.position.copy(frame.origin).addScaledVector(frame.dir, s.current)
    if (obj.options?.manualY) g.position.y = obj.position[1]
  })

  return (
    <group
      ref={group}
      position={obj.position}
      rotation={modelRotation(belt ?? {})}
      {...pointerHandlers({ obj, onSelect, onObjectDown })}
    >
      <group rotation={modelRotation(obj)}>
        {isLibraryModel(obj) ? (
          <LibraryModel obj={obj} model={model} selected={selected} />
        ) : VARIANTS.some(v => v.type === obj.type && v.key === obj.options?.variant) ? (
          <SymbolModel obj={obj} selected={selected} />
        ) : (
          <>
            <mesh>
              <boxGeometry args={[w, h, d]} />
              <meshStandardMaterial color={obj.color ?? '#2e9d5b'} />
              <SelectionEdges selected={selected} />
            </mesh>
          </>
        )}
      </group>
    </group>
  )
}
