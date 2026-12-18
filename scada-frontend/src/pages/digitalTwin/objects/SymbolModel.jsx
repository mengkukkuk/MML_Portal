import { DoubleSide } from 'three'
import { SelectionEdges } from './parts'

const steel = '#a9bac7'
const dark = '#263849'
const kraft = '#c68c50'

function Box({ at, size, color = steel, tilt = 0 }) {
  return (
    <mesh position={at} rotation-z={tilt}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} metalness={0.22} />
    </mesh>
  )
}

function Round({ y, height, radius, bottom = radius, color = steel, glass = false }) {
  return (
    <mesh position={[0, y, 0]}>
      <cylinderGeometry args={[radius, bottom, height, 24, 1, glass]} />
      <meshStandardMaterial color={color} side={DoubleSide} transparent={glass} opacity={glass ? 0.42 : 1}
        roughness={0.28} metalness={color === steel ? 0.55 : 0.08} />
    </mesh>
  )
}

function Bottle({ color }) {
  return <>
    <Round y={-0.17} height={0.66} radius={0.5} color={color} />
    <Round y={0.23} height={0.14} radius={0.21} bottom={0.5} color={color} />
    <Round y={0.36} height={0.12} radius={0.21} color={color} />
    <Round y={0.46} height={0.08} radius={0.25} color={dark} />
    <Round y={-0.16} height={0.26} radius={0.505} color="#e6f1ed" />
  </>
}

function Carton({ color = kraft }) {
  return <>
    <Box size={[1, 1, 1]} color={color} />
    <Box size={[1.005, 1.005, 0.16]} color="#eed09a" />
    <Box at={[0.22, 0.1, 0.503]} size={[0.32, 0.32, 0.01]} color="#fff5de" />
    <Box at={[0.22, 0.15, 0.51]} size={[0.24, 0.055, 0.01]} color={dark} />
  </>
}

function Cabinet({ color }) {
  return <>
    <Box size={[1, 1, 0.94]} color={color} />
    <Box at={[0, 0, 0.47]} size={[0.94, 0.96, 0.04]} />
    <Box at={[0, 0.24, 0.49]} size={[0.54, 0.2, 0.025]} color={dark} />
    <Box at={[0, 0.24, 0.506]} size={[0.44, 0.14, 0.01]} color="#4cc7ce" />
    {['#28a770', '#ffbf30', '#cd3939'].map((c, i) =>
      <Box key={c} at={[(i - 1) * 0.17, 0.065, 0.5]} size={[0.09, 0.05, 0.05]} color={c} />)}
    <Box at={[0.37, -0.08, 0.5]} size={[0.05, 0.18, 0.06]} color={dark} />
    {[0, 1, 2, 3].map(i =>
      <Box key={i} at={[0, -0.27 - i * 0.035, 0.495]} size={[0.52, 0.014, 0.02]} color={dark} />)}
  </>
}

function LineMachine({ color, filling }) {
  return <>
    <Box at={[0, -0.36, 0]} size={[0.94, 0.28, 0.9]} color={color} />
    <Box at={[0, -0.2, 0]} size={[1, 0.04, 0.94]} color={dark} />
    {[-0.43, 0.43].map(x =>
      <Box key={x} at={[x, 0.1, -0.38]} size={[0.07, 0.6, 0.1]} />)}
    <Box at={[0, 0.42, 0]} size={[0.96, 0.16, 0.9]} color={color} />
    {filling ? [-0.3, -0.1, 0.1, 0.3].map(x => (
      <group key={x} position={[x, 0, 0]}>
        <Round y={0.27} height={0.14} radius={0.04} />
        <Round y={0.15} height={0.1} radius={0.016} color={dark} />
        <group position={[0, -0.05, 0]} scale={[0.11, 0.26, 0.22]}>
          <Bottle color="#1e958c" />
        </group>
      </group>
    )) : <>
      <group position={[0, -0.015, 0]} scale={[0.36, 0.33, 0.54]}><Carton /></group>
      {[-0.32, 0.32].map(x =>
        <Box key={x} at={[x, 0.08, 0.39]} size={[0.065, 0.52, 0.09]} color="#eda532" />)}
      <Box at={[0, 0.25, 0]} size={[0.52, 0.18, 0.62]} />
      <Box at={[0, 0.18, 0.32]} size={[0.52, 0.05, 0.04]} color="#eda532" />
    </>}
  </>
}

function Palletizer({ color }) {
  return <>
    <Box at={[0, -0.46, 0]} size={[1, 0.08, 1]} color={dark} />
    <Box at={[-0.33, -0.29, 0]} size={[0.3, 0.26, 0.42]} color={color} />
    <Box at={[-0.3, 0.1, 0]} size={[0.12, 0.6, 0.22]} tilt={-0.24} color="#ed942a" />
    <Box at={[0, 0.38, 0]} size={[0.57, 0.12, 0.2]} tilt={-0.12} color="#ed942a" />
    <Box at={[0.23, 0.26, 0]} size={[0.085, 0.2, 0.13]} />
    <Box at={[0.23, 0.15, 0]} size={[0.36, 0.06, 0.74]} color={color} />
    <Box at={[0.23, -0.38, 0]} size={[0.5, 0.08, 0.9]} color="#976337" />
    {[-0.21, 0.21].map(z => [-0.23, 0].map(y =>
      <group key={z + '/' + y} position={[0.23, y, z]} scale={[0.43, 0.22, 0.4]}><Carton /></group>))}
  </>
}

export function SymbolModel({ obj, selected }) {
  const variant = obj.options.variant
  const color = obj.color ?? '#566a8f'
  return (
    <group scale={obj.size}>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        <SelectionEdges selected={selected} />
      </mesh>
      {variant === 'control' && <Cabinet color={color} />}
      {(variant === 'filler' || variant === 'packer') && <LineMachine color={color} filling={variant === 'filler'} />}
      {variant === 'palletizer' && <Palletizer color={color} />}
      {variant === 'carton' && <Carton color={obj.color} />}
      {variant === 'bottle' && <Bottle color={obj.color ?? '#209776'} />}
      {variant === 'can' && <>
        <Round y={0} height={0.92} radius={0.49} color={obj.color ?? '#be4341'} />
        {[-0.48, 0.48].map(y => <Round key={y} y={y} height={0.04} radius={0.5} />)}
        <Box at={[0, 0.505, 0.08]} size={[0.16, 0.018, 0.32]} color={dark} />
      </>}
      {variant === 'glass' && <>
        <Round y={0} height={1} radius={0.49} bottom={0.36} color={obj.color ?? '#6dcade'} glass />
        <Round y={-0.46} height={0.08} radius={0.36} color="#a6dce5" />
        <mesh position={[0, 0.485, 0]} rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.485, 0.015, 8, 32]} />
          <meshStandardMaterial color="#d0f5fc" />
        </mesh>
      </>}
    </group>
  )
}
