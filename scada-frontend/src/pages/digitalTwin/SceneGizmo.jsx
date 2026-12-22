import { useLayoutEffect, useMemo, useRef } from 'react'
import { PivotControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { Matrix4 } from 'three'
import { applyHandle } from './editing'

const marker = { twinHandle: true }

export default function SceneGizmo({ scene, obj, onStart, onFinish, preview }) {
  const get = useThree(state => state.get)
  const setEvents = useThree(state => state.setEvents)
  const hovered = useRef(null)
  const active = useRef(null)
  const matrix = useMemo(() => new Matrix4().setPosition(...obj.position), [obj.position])

  // The handles are drawn above the model. Give them the same priority for
  // picking, including when the pointer is inside a GLB's selection box.
  useLayoutEffect(() => {
    const previous = get().events.filter
    setEvents({ filter(hits) {
      // Fiber appends the captured handle when the pointer moves off it.
      if (active.current) return hits.filter(hit => hit.object === active.current.handle)
      const handle = hits.find(hit => hit.object.userData.twinHandle)
      hovered.current = handle?.object
      return handle ? [handle] : hits
    } })
    return () => setEvents({ filter: previous })
  }, [get, setEvents])

  return (
    <PivotControls
      matrix={matrix}
      autoTransform={false}
      fixed scale={95} lineWidth={3} depthTest={false}
      disableScaling disableSliders userData={marker}
      onDragStart={info => {
        active.current = { scene, obj, info, handle: hovered.current }
        onStart()
      }}
      onDrag={(_local, _change, _world, delta) => {
        const start = active.current
        if (!start) return
        // Drei reuses this matrix. Compute before the queued React state update.
        const next = applyHandle(start.scene, start.obj, start.info, delta)
        preview(next)
      }}
      onDragEnd={() => {
        if (!active.current) return
        active.current = null
        onFinish(false)
      }}
    />
  )
}
