import { Component, Suspense, useMemo } from 'react'
import { useLoader } from '@react-three/fiber'
import { LocalLoader } from '../localLoader'
import { SelectionEdges, Tag } from './parts'
import { fitScene } from '../fitScene'

function Asset({ url, size }) {
  const { scene } = useLoader(LocalLoader, url)
  const fitted = useMemo(() => fitScene(scene), [scene])
  return (
    <group scale={size} dispose={null}>
      <primitive object={fitted} />
    </group>
  )
}

class ModelBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export function isLibraryModel(obj) {
  return typeof obj.options?.variant === 'string' && obj.options.variant.startsWith('glb:')
}

export default function LibraryModel({ obj, model, selected }) {
  const url = model?.type === obj.type ? `${import.meta.env.BASE_URL}digital-twin/${model.file}` : null
  const placeholder = (
    <mesh>
      <boxGeometry args={obj.size} />
      <meshStandardMaterial wireframe color="#dc9230" />
    </mesh>
  )
  const unavailable = <>
    {placeholder}
    <Tag position={[0, obj.size[1] / 2 + 0.15, 0]} label="Model unavailable" />
  </>
  return <>
    <mesh>
      <boxGeometry args={obj.size} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      <SelectionEdges selected={selected} />
    </mesh>
    {url ? (
      <ModelBoundary key={url} fallback={unavailable}>
        <Suspense fallback={placeholder}>
          <Asset url={url} size={obj.size} />
        </Suspense>
      </ModelBoundary>
    ) : unavailable}
  </>
}
