import LibraryModel, { isLibraryModel } from './LibraryModel'
import { SymbolModel } from './SymbolModel'
import { useLayoutEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Quaternion, Vector3 } from 'three'
import { VARIANTS, beltEntry, modelRotation, routePosition } from '../twinDoc'
import { advanceRider } from '../beltLinks'
import { SelectionEdges, Tag, pointerHandlers } from './parts'
import { isTemplate } from '../workflow'
import { MODEL_COLORS } from '../productTypes'

/** What a product looks like: its library model, built-in design, or a plain box. */
export function ProductBody({ obj, model, selected }) {
  if (isLibraryModel(obj)) return <LibraryModel obj={obj} model={model} selected={selected} />
  if (VARIANTS.some(v => v.type === obj.type && v.key === obj.options?.variant)) {
    return <SymbolModel obj={obj} selected={selected} />
  }
  return (
    <mesh>
      <boxGeometry args={obj.size} />
      <meshStandardMaterial color={obj.color ?? MODEL_COLORS.product} />
      <SelectionEdges selected={selected} />
    </mesh>
  )
}

const UP = new Vector3(0, 1, 0)

/** Turn a group to face the way the belt runs at `yaw` within it. */
export function faceAlong(group, belt, yaw) {
  group.quaternion.setFromEuler(modelRotation(belt)).multiply(new Quaternion().setFromAxisAngle(UP, yaw))
}

/**
 * A product. While it rides a belt it travels along it (and the belts joined to it) at
 * the belt's resolved speed, taking each junction and splitter by its rule, and starts
 * the line again where it ends; otherwise (or while editing) it stays where it is stored.
 * Where it has got to is runtime state, never saved - the stored position is only where
 * it starts. `turns` is shared by everything on the line, so ratios count every product.
 */
export default function Product3D({
  obj, model, belt, net, turns, diverts, speed, selected, animate, onSelect, onObjectDown,
}) {
  const group = useRef()
  const rider = useRef(null)
  const [x, , z] = obj.position

  const h = obj.size[1]
  useLayoutEffect(() => {
    const g = group.current
    if (!g) return
    if (!belt) {
      rider.current = null
      g.quaternion.identity()
      return
    }
    const at = beltEntry(belt, [x, z], h)
    rider.current = { home: belt.id, id: belt.id, ...at }
    g.position.set(...obj.position)
    faceAlong(g, belt, routePosition(belt, at.route, at.s, h).yaw)
  }, [net, belt, h, x, z, obj.position])

  useFrame((_, dt) => {
    const g = group.current
    const mps = speed?.mps ?? 0
    if (!g || !rider.current || !animate || !(mps > 0) || !(dt > 0)) return
    rider.current = advanceRider(net, rider.current, mps * Math.min(dt, 0.1), turns, diverts)
    const piece = net.byId.get(rider.current.id)
    const at = routePosition(piece, rider.current.route, rider.current.s, h)
    g.position.copy(at.position)
    faceAlong(g, piece, at.yaw)
    if (obj.options?.manualY) g.position.y = obj.position[1]
  })

  return (
    <group
      ref={group}
      position={obj.position}
      {...pointerHandlers({ obj, onSelect, onObjectDown })}
    >
      <group rotation={modelRotation(obj)}>
        <ProductBody obj={obj} model={model} selected={selected} />
      </group>
      {(isTemplate(obj) || obj.options?.titleSize) && <Tag position={[0, h / 2 + 0.3, 0]} label={obj.label} titleSize={obj.options?.titleSize} detail={isTemplate(obj) ? 'TEMPLATE' : null} />}
    </group>
  )
}
