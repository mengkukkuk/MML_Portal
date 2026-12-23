import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Billboard } from '@react-three/drei'
import { MathUtils } from 'three'
import { lampColor, lampIntensity } from '../signals'
import { modelRotation } from '../twinDoc'
import { SelectionEdges, Tag, pointerHandlers } from './parts'
import DisplayFace from './DisplayFace'

const metal = '#a6b5c4'
const graphite = '#1e2a36'
const colors = { green: '#10cf5c', amber: '#ff9800', red: '#ff1832' }

function Block({ at, size, color = metal }) {
  return <mesh position={at}>
    <boxGeometry args={size} />
    <meshStandardMaterial color={color} metalness={0.3} roughness={0.48} />
  </mesh>
}

function Drum({ y, r, h, color = metal }) {
  return <mesh position={[0, y, 0]}>
    <cylinderGeometry args={[r, r, h, 28]} />
    <meshStandardMaterial color={color} metalness={0.36} />
  </mesh>
}

function Lamp({ state, lens, children }) {
  const material = useRef()
  const active = !!colors[lens] && lampColor(state) === lens
  useFrame(({ clock }) => {
    if (material.current && active) material.current.emissiveIntensity = lampIntensity(state, lens, clock.elapsedTime)
  })
  return <>
    {children}
    <meshStandardMaterial ref={material} color={active ? '#394658' : '#73818e'}
      emissive={active ? colors[lens] : '#000000'} toneMapped={false} roughness={0.22} />
  </>
}

function Tower({ state, color }) {
  return <>
    <Drum y={-0.47} r={0.49} h={0.06} color={color} />
    <Drum y={-0.26} r={0.104} h={0.36} />
    <Drum y={-0.08} r={0.34} h={0.05} color={graphite} />
    {['green', 'amber', 'red'].map((lens, i) => (
      <group key={lens} position={[0, 0.03 + i * 0.18, 0]}>
        <mesh>
          <Lamp state={state} lens={lens}><cylinderGeometry args={[0.32, 0.32, 0.16, 32]} /></Lamp>
        </mesh>
        <Drum y={0.09} r={0.34} h={0.024} color={color} />
      </group>
    ))}
  </>
}

function Beacon({ state, color, lens }) {
  return <>
    <Drum y={-0.43} r={0.49} h={0.14} color={color} />
    <Drum y={-0.26} r={0.43} h={0.2} color={graphite} />
    <Drum y={-0.15} r={0.46} h={0.04} />
    <mesh position={[0, 0.04, 0]}>
      <Lamp state={state} lens={lens}><capsuleGeometry args={[0.4, 0.25, 8, 32]} /></Lamp>
    </mesh>
    {[-0.06, 0.045, 0.15].map(y => <Drum key={y} y={y} r={0.405} h={0.014} color={color} />)}
  </>
}

function Warning({ state, color, lens }) {
  return <>
    <mesh rotation-x={-Math.PI / 2} position={[0, -0.16, 0]} scale={[0.57, 1, 0.64]}>
      <cylinderGeometry args={[1, 1, 1, 3]} />
      <meshStandardMaterial color={color} />
    </mesh>
    <mesh rotation-x={-Math.PI / 2} position={[0, -0.16, 0]} scale={[0.48, 1, 0.54]}>
      <Lamp state={state} lens={lens}><cylinderGeometry args={[1, 1, 1.02, 3]} /></Lamp>
    </mesh>
    {[-0.52, 0.52].map(z => <group key={z}>
      <Block at={[0, -0.04, z]} size={[0.086, 0.36, 0.025]} color={graphite} />
      <Block at={[0, -0.32, z]} size={[0.086, 0.09, 0.025]} color={graphite} />
    </group>)}
  </>
}

function Gate({ state, color }) {
  const door = useRef()
  // Hold the actual travel position through an outage, even halfway through a move.
  const target = { Open: 0.07, Closed: 1, 'Half open': 0.5 }[state]
  const initial = useRef(target ?? 0.5)
  useFrame((_, dt) => {
    if (door.current && target != null) {
      door.current.scale.y = MathUtils.damp(door.current.scale.y, target, 4, dt)
    }
  })
  return <>
    {[-0.46, 0.46].map(x => <group key={x} position={[x, 0, 0]}>
      <Block size={[0.08, 1, 0.95]} color={color} />
      <Block at={[0, -0.42, 0]} size={[0.082, 0.16, 1]} color="#f2ac29" />
    </group>)}
    <Block at={[0, 0.445, 0]} size={[1, 0.11, 1]} color={color} />
    <group position={[0, 0.39, 0]} ref={door} scale-y={initial.current}>
      <Block at={[0, -0.445, 0]} size={[0.84, 0.89, 0.24]} color="#8093a3" />
      {Array.from({ length: 10 }, (_, i) =>
        <Block key={i} at={[0, -0.043 - i * 0.088, 0]} size={[0.84, 0.08, 0.31]} />)}
      <Block at={[0, -0.87, 0]} size={[0.84, 0.04, 0.38]} color="#e89f23" />
    </group>
  </>
}

export default function Signal3D({ obj, selected, animate, onSelect, onObjectDown, signal }) {
  const { variant, orientation } = obj.options
  const state = signal?.state
  const display = variant === 'counter' || variant === 'message'
  const facing = display && orientation === 'viewer'
  const color = state === 'Gray' ? '#808994' : obj.color ?? '#35485e'
  const lens = lampColor(state)
  if (variant === 'warning' && state === 'Hidden' && animate) return null
  const body = (
    <group scale={obj.size}>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        <SelectionEdges selected={selected} />
      </mesh>
      {variant === 'tower' && <Tower state={state} color={color} />}
      {variant === 'alarm' && <Beacon state={state} color={color} lens={lens} />}
      {variant === 'warning' && <Warning state={state} color={color} lens={lens} />}
      {variant === 'gate' && <Gate state={state} color={color} />}
      {display && <>
        <Block size={[1, 1, 1]} color={color} />
        <DisplayFace obj={obj} signal={signal} />
      </>}
    </group>
  )
  return (
    <group position={obj.position} rotation={modelRotation(obj)} {...pointerHandlers({ obj, onSelect, onObjectDown })}>
      {facing ? <Billboard>{body}</Billboard> : body}
      {!display && <Tag position={[0, obj.size[1] / 2 + 0.5, 0]} label={obj.label} titleSize={obj.options?.titleSize}
        detail={signal?.unavailable ? 'NO DATA' : state} warn={signal?.unavailable} />}
    </group>
  )
}
