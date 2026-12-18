import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import Camera3D from './objects/Camera3D'
import Conveyor3D from './objects/Conveyor3D'
import Machine3D from './objects/Machine3D'
import Product3D from './objects/Product3D'

/**
 * The 3D scene: floor, lights, orbit camera and the scene's objects.
 *
 * `speeds` / `tones` are Map<objectId, ...> resolved by useTwinLive; this component
 * only draws them. `animate` false freezes products at their stored position (the
 * editor, so a moving product cannot slip out from under the cursor). `children`
 * are extra scene nodes (the editor's drag plane).
 */
export default function TwinScene({
  scene, speeds, tones, selectedId, onSelect, onObjectDown, animate = true,
  controlsEnabled = true, children,
}) {
  const byId = new Map(scene.objects.map((o) => [o.id, o]))
  const common = (o) => ({
    obj: o, selected: o.id === selectedId, onSelect, onObjectDown, animate,
  })
  return (
    <Canvas
      camera={{ position: [9, 9, 13], fov: 45 }}
      dpr={[1, 2]}
      onPointerMissed={() => onSelect?.(null)}
    >
      <color attach="background" args={['#0b1220']} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[8, 14, 6]} intensity={1.2} />
      <gridHelper args={[60, 120, '#2c3d62', '#1a2640']} />
      <OrbitControls makeDefault enabled={controlsEnabled} maxPolarAngle={Math.PI / 2.05} />
      {scene.objects.map((o) => {
        if (o.type === 'conveyor') return <Conveyor3D key={o.id} {...common(o)} speed={speeds.get(o.id)} />
        if (o.type === 'machine') return <Machine3D key={o.id} {...common(o)} tone={tones.get(o.id)} />
        if (o.type === 'camera') return <Camera3D key={o.id} {...common(o)} tone={tones.get(o.id)} />
        return (
          <Product3D
            key={o.id}
            {...common(o)}
            belt={byId.get(o.options?.conveyorId) ?? null}
            speed={speeds.get(o.id)}
          />
        )
      })}
      {children}
    </Canvas>
  )
}
