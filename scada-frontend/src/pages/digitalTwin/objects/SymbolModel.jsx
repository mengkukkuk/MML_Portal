import { useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { DoubleSide } from 'three'
import { FOREARM, UPPER, palletizerPose } from '../palletizer'
import { fillerPose, packerPose } from '../lineMachine'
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

function useMachineCycle(cycles, id, apply) {
  const [reduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const lastPhase = useRef(0)
  useFrame(() => {
    const phase = cycles.get(id)?.phase ?? 0
    if (reduced || phase === lastPhase.current) return
    lastPhase.current = phase
    apply(phase)
  })
}

const stations = [-0.3, -0.1, 0.1, 0.3]

function FillingHead({ cycles, id }) {
  const head = useRef()
  const liquid = useRef()
  useMachineCycle(cycles, id, phase => {
    const { lift, fill } = fillerPose(phase)
    head.current.position.y = lift
    liquid.current.visible = fill > 0
    liquid.current.scale.y = fill
  })
  return <>
    <group ref={head} position-y={fillerPose(0).lift}>
      <Box at={[0, 0.19, 0]} size={[0.78, 0.045, 0.18]} color="#eda532" />
      {stations.map(x => <group key={x} position-x={x}>
        <Round y={0.27} height={0.14} radius={0.04} />
        <Round y={0.14} height={0.08} radius={0.016} color={dark} />
      </group>)}
    </group>
    {stations.map(x => <group key={x} position={[x, -0.05, 0]} scale={[0.11, 0.26, 0.22]}>
      <Round y={-0.17} height={0.66} radius={0.5} color="#87d6e3" glass />
      <Round y={0.23} height={0.14} radius={0.21} bottom={0.5} color="#87d6e3" glass />
      <Round y={0.4} height={0.2} radius={0.21} color="#87d6e3" glass />
    </group>)}
    <group ref={liquid} position-y={-0.179} visible={false}>
      {stations.map(x => <group key={x} position-x={x} scale-z={2}>
        <Round y={0.085} height={0.17} radius={0.053} color="#00bba3" />
      </group>)}
    </group>
  </>
}

function SealingHead({ cycles, id }) {
  const press = useRef()
  const left = useRef()
  const right = useRef()
  const home = packerPose(0)
  useMachineCycle(cycles, id, phase => {
    const { jaw, press: height } = packerPose(phase)
    left.current.position.x = -jaw
    right.current.position.x = jaw
    press.current.position.y = height
  })
  return <>
    {[left, right].map((ref, i) => <group key={i} ref={ref} position-x={i ? home.jaw : -home.jaw}>
      <Box at={[0, -0.04, 0]} size={[0.05, 0.19, 0.55]} color="#eda532" />
    </group>)}
    <group ref={press} position-y={home.press}>
      {[-0.14, 0.14].map(x => <group key={x} position-x={x}>
        <Round y={0.10} height={0.16} radius={0.025} />
      </group>)}
      <Box size={[0.52, 0.058, 0.62]} />
      <Box at={[0, 0, 0.32]} size={[0.52, 0.05, 0.04]} color="#eda532" />
    </group>
  </>
}

function LineMachine({ color, filling, cycles, id }) {
  return <>
    <Box at={[0, -0.36, 0]} size={[0.94, 0.28, 0.9]} color={color} />
    <Box at={[0, -0.2, 0]} size={[1, 0.04, 0.94]} color={dark} />
    {[-0.43, 0.43].map(x =>
      <Box key={x} at={[x, 0.1, -0.38]} size={[0.07, 0.6, 0.1]} />)}
    <Box at={[0, 0.42, 0]} size={[0.96, 0.16, 0.9]} color={color} />
    {filling && cycles && <FillingHead cycles={cycles} id={id} />}
    {filling && !cycles && stations.map(x => (
      <group key={x} position={[x, 0, 0]}>
        <Round y={0.27} height={0.14} radius={0.04} />
        <Round y={0.15} height={0.1} radius={0.016} color={dark} />
        <group position={[0, -0.05, 0]} scale={[0.11, 0.26, 0.22]}>
          <Bottle color="#1e958c" />
        </group>
      </group>
    ))}
    {!filling && <>
      <group position={[0, -0.015, 0]} scale={[0.36, 0.33, 0.54]}><Carton /></group>
      {[-0.32, 0.32].map(x =>
        <Box key={x} at={[x, 0.08, 0.39]} size={[0.065, 0.52, 0.09]} color="#eda532" />)}
      {cycles ? <SealingHead cycles={cycles} id={id} /> : <>
        <Box at={[0, 0.25, 0]} size={[0.52, 0.18, 0.62]} />
        <Box at={[0, 0.18, 0.32]} size={[0.52, 0.05, 0.04]} color="#eda532" />
      </>}
    </>}
  </>
}

function Pivot() {
  return <group rotation-x={Math.PI / 2}>
    <Round y={0} height={0.24} radius={0.068} color={dark} />
    <Round y={0} height={0.25} radius={0.038} />
  </group>
}

function RobotArm({ color, cycles, id }) {
  const base = useRef()
  const shoulder = useRef()
  const elbow = useRef()
  const wrist = useRef()
  const rest = palletizerPose(0)
  useMachineCycle(cycles, id, phase => {
    const pose = palletizerPose(phase)
    base.current.rotation.y = pose.yaw
    shoulder.current.rotation.z = pose.shoulder
    elbow.current.rotation.z = pose.elbow
    wrist.current.rotation.z = pose.wrist
  })
  return <group ref={base} position={[-0.33, -0.16, 0]} rotation-y={rest.yaw}>
    <Round y={0} height={0.065} radius={0.145} color={dark} />
    <group ref={shoulder} rotation-z={rest.shoulder}>
      <Pivot />
      <Box at={[UPPER / 2, 0, 0]} size={[UPPER, 0.12, 0.2]} color="#ed942a" />
      <group ref={elbow} position={[UPPER, 0, 0]} rotation-z={rest.elbow}>
        <Pivot />
        <Box at={[FOREARM / 2, 0, 0]} size={[FOREARM, 0.11, 0.16]} color="#ed942a" />
        <group ref={wrist} position={[FOREARM, 0, 0]} rotation-z={rest.wrist}>
          <Pivot />
          <Box at={[0, -0.055, 0]} size={[0.085, 0.11, 0.13]} />
          <Box at={[0, -0.12, 0]} size={[0.36, 0.06, 0.74]} color={color} />
        </group>
      </group>
    </group>
  </group>
}

function Palletizer({ color, cycles, id }) {
  return <>
    <Box at={[0, -0.46, 0]} size={[1, 0.08, 1]} color={dark} />
    <Box at={[-0.33, -0.29, 0]} size={[0.3, 0.26, 0.42]} color={color} />
    {cycles ? <RobotArm color={color} cycles={cycles} id={id} /> : <>
    <Box at={[-0.3, 0.1, 0]} size={[0.12, 0.6, 0.22]} tilt={-0.24} color="#ed942a" />
    <Box at={[0, 0.38, 0]} size={[0.57, 0.12, 0.2]} tilt={-0.12} color="#ed942a" />
    <Box at={[0.23, 0.26, 0]} size={[0.085, 0.2, 0.13]} />
    <Box at={[0.23, 0.15, 0]} size={[0.36, 0.06, 0.74]} color={color} />
    </>}
    <Box at={[0.23, -0.38, 0]} size={[0.5, 0.08, 0.9]} color="#976337" />
    {[-0.21, 0.21].map(z => [-0.23, 0].map(y =>
      <group key={z + '/' + y} position={[0.23, y, z]} scale={[0.43, 0.22, 0.4]}><Carton /></group>))}
  </>
}

export function SymbolModel({ obj, selected, cycles }) {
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
      {(variant === 'filler' || variant === 'packer') && <LineMachine color={color} filling={variant === 'filler'}
        id={obj.id} cycles={obj.options.workflow?.enabled && cycles} />}
      {variant === 'palletizer' && <Palletizer color={color} id={obj.id} cycles={obj.options.workflow?.enabled && cycles} />}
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
