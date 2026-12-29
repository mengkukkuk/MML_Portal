import { Component, Suspense, createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react'
import { BoxHelper } from 'three'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { components, createMotion } from '../glbMotion'
import { LocalLoader } from '../localLoader'
import { SelectionEdges, Tag } from './parts'
import { fitScene } from '../fitScene'
import { queryClient } from '@/lib/queryClient'
import { libraryKey } from '../ModelLibraryProvider'

export const GlbContext = createContext({})
const noHit = () => {}

function Asset({ url, obj, panel, readings, clipReleases }) {
  const gltf = useLoader(LocalLoader, url)
  const fitted = useMemo(() => fitScene(gltf.scene), [gltf])
  const root = fitted.children[0]
  const world = useThree(s => s.scene)
  const motion = useRef(null)
  const highlight = useRef(null)
  const rules = obj.options.animations
  const inspect = !!panel
  const rows = useMemo(() => inspect ? components(root) : [], [inspect, root])
  const setCatalog = panel?.setCatalog
  const modelKey = panel?.modelKey
  const target = panel?.mode && rows.find(r => r.key === panel.target)?.node

  useLayoutEffect(() => {
    const controller = rules?.length ? createMotion(root, gltf, rules) : null
    motion.current = controller
    return () => controller?.dispose()
  }, [root, gltf, rules])
  useLayoutEffect(() => {
    if (!setCatalog) return
    setCatalog({
      modelKey, rows: rows.map(({ key, name, depth, node }) => ({ key, name, depth, mesh: !!node.isMesh })),
      clips: gltf.animations.map((clip, i) => clip.name || 'Clip ' + (i + 1)),
      missing: motion.current?.missing ?? new Set(),
    })
  }, [setCatalog, modelKey, rows, gltf, rules])

  useLayoutEffect(() => {
    if (!target) return
    const box = new BoxHelper(target, 0x00c9ff)
    box.raycast = noHit
    box.material.depthTest = false
    box.renderOrder = 9
    world.add(box)
    highlight.current = box
    return () => {
      world.remove(box)
      box.dispose()
      highlight.current = null
    }
  }, [target, world])

  const hidden = useMemo(() => panel?.mode ? rows.filter(r => panel.hidden?.includes(r.key)) : [],
    [rows, panel?.mode, panel?.hidden])
  useLayoutEffect(() => {
    // Three's raycaster also sees invisible meshes. Let clicks through hidden
    // assemblies so parts behind them can still be picked in the viewport.
    const saved = new Map()
    const masks = hidden.map(({ node }) => [node, node.visible])
    for (const [node] of masks) {
      node.traverse(child => {
        if (!saved.has(child)) saved.set(child, child.raycast)
        child.raycast = noHit
      })
    }
    return () => {
      for (const [node, visible] of masks) node.visible = visible
      for (const [node, raycast] of saved) node.raycast = raycast
    }
  }, [hidden])
  useFrame((_, dt) => {
    const releases = obj.options.workflow?.enabled ? clipReleases?.get(obj.id) : undefined
    motion.current?.step(dt, readings, Date.now(), panel?.mode ? panel.preview : null, releases)
    for (const r of hidden) r.node.visible = false
    if (highlight.current) {
      target.updateWorldMatrix(true, true)
      highlight.current.update()
    }
  })
  const pick = panel?.mode ? {
    onPointerDown: e => e.stopPropagation(),
    onClick(e) {
      e.stopPropagation()
      const row = rows.find(r => r.node === e.object)
      if (row && e.delta < 5) panel.update({
        mode: 'components', target: row.key, preview: null, search: '', collapsed: [],
      })
    },
  } : {}
  return (
    <group scale={obj.size} dispose={null}>
      <primitive object={fitted} {...pick} />
    </group>
  )
}

class ModelBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  // An admin may have switched the file since this page read the library; the new address remounts.
  componentDidCatch() { queryClient.invalidateQueries({ queryKey: libraryKey }) }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export function isLibraryModel(obj) {
  return typeof obj.options?.variant === 'string' && obj.options.variant.startsWith('glb:')
}

export default function LibraryModel({ obj, model, selected }) {
  const { readings, inspection, clipReleases } = useContext(GlbContext)
  const panel = selected ? inspection : null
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
    <mesh {...(panel?.mode ? { raycast: noHit } : {})}>
      <boxGeometry args={obj.size} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      <SelectionEdges selected={selected} />
    </mesh>
    {url ? (
      <ModelBoundary key={url} fallback={unavailable}>
        <Suspense fallback={placeholder}>
          <Asset url={url} obj={obj} panel={panel} readings={readings} clipReleases={clipReleases} />
        </Suspense>
      </ModelBoundary>
    ) : unavailable}
  </>
}
