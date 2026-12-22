import LibraryModel, { isLibraryModel } from './LibraryModel'
import { VARIANTS } from '../twinDoc'
import { SymbolModel } from './SymbolModel'
import { useEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { advance } from '../motion'
import { beltFrame, beltOffset } from '../twinDoc'
import { SelectionEdges, pointerHandlers, toRad } from './parts'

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

  // Re-seat on the belt whenever the stored position or the belt itself changes.
  const beltSig = belt ? `${belt.id}|${belt.position}|${belt.rotY}|${belt.size}` : ''
  useEffect(() => {
    s.current = belt ? beltOffset(belt, [x, z]) : 0
  }, [belt, beltSig, x, z])

  useFrame((_, dt) => {
    const g = group.current
    if (!g || !belt || !animate) return
    s.current = advance(s.current, speed?.mps ?? 0, Math.min(dt, 0.1), belt.size[0])
    const f = beltFrame(belt)
    g.position.set(f.origin[0] + f.dir[0] * s.current, obj.position[1], f.origin[1] + f.dir[1] * s.current)
  })

  const [w, h, d] = obj.size
  return (
    <group
      ref={group}
      position={obj.position}
      rotation-y={toRad(belt ? belt.rotY : obj.rotY)}
      {...pointerHandlers({ obj, onSelect, onObjectDown })}
    >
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
  )
}
