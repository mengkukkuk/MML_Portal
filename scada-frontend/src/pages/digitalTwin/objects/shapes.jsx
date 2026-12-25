/** The primitives the built-in designs are drawn from, inside a unit cube. */
import { DoubleSide } from 'three'

export const steel = '#a9bac7'
export const dark = '#263849'

export function Box({ at, size, color = steel, tilt = 0 }) {
  return (
    <mesh position={at} rotation-z={tilt}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} metalness={0.22} />
    </mesh>
  )
}

export function Round({ y, height, radius, bottom = radius, color = steel, glass = false }) {
  return (
    <mesh position={[0, y, 0]}>
      <cylinderGeometry args={[radius, bottom, height, 24, 1, glass]} />
      <meshStandardMaterial color={color} side={DoubleSide} transparent={glass} opacity={glass ? 0.42 : 1}
        roughness={0.28} metalness={color === steel ? 0.55 : 0.08} />
    </mesh>
  )
}
