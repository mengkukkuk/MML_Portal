import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import { PUSH_S, stepRun } from '../beltItems'
import { beltFrame, modelRotation } from '../twinDoc'
import { pointerHandlers } from './parts'
import { ProductBody } from './Product3D'
import TravellerTag from './TravellerTag'

const FULL_TAGS = 3 // newest per belt; older ones show a stub
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** One released product: pushed out of its machine, then riding its belt. */
function Released({ item, belt, machine, model, compact, selected, push, onSelect }) {
  const group = useRef()
  const { template } = item
  const h = template.size[1]
  const frame = useMemo(() => beltFrame(belt, h), [belt, h])
  const start = useMemo(() => new Vector3(), [])

  const place = () => {
    const g = group.current
    if (!g) return
    g.position.copy(frame.origin).addScaledVector(frame.dir, item.s)
    if (push && machine && item.age < PUSH_S) {
      start.set(machine.position[0], g.position.y, machine.position[2])
      g.position.lerpVectors(start, g.position, item.age / PUSH_S)
    }
  }
  useLayoutEffect(place) // no first frame at the origin
  useFrame(place)

  const id = `run:${item.uid}`
  return (
    <group ref={group} rotation={modelRotation(belt)} {...pointerHandlers({ obj: { id }, onSelect })}>
      <group rotation={modelRotation(template)}>
        <ProductBody obj={template} model={model} selected={selected} />
      </group>
      <TravellerTag position={[0, h / 2 + 0.05, 0]} tags={item.tags} result={item.result} numberedResult={item.numberedResult}
        compact={compact} raised={item.uid % 2 === 0} order={item.uid} />
    </group>
  )
}

/** Steps the run every frame and draws what is on the belts. */
export default function ReleasedProducts({ run, scene, speeds, models, selectedId, onSelect, onChange }) {
  const byId = new Map(scene.objects.map((o) => [o.id, o]))
  const [push] = useState(() => !reducedMotion())
  useFrame((_, dt) => {
    const changed = stepRun(run, Math.min(dt, 0.1), (id) => {
      const belt = byId.get(id)
      return belt?.type === 'conveyor' ? { mps: speeds.get(id)?.mps ?? 0, length: belt.size[0] } : null
    })
    if (changed) onChange()
  })

  const full = new Set()
  const perBelt = new Map()
  for (const item of [...run.items].reverse()) {
    const n = perBelt.get(item.conveyorId) ?? 0
    if (n < FULL_TAGS) full.add(item.uid)
    perBelt.set(item.conveyorId, n + 1)
  }

  return run.items.map((item) => {
    const belt = byId.get(item.conveyorId)
    if (!belt) return null
    return (
      <Released
        key={item.uid} item={item} belt={belt} machine={byId.get(item.machineId)}
        model={models.get(item.template.options?.variant)} compact={!full.has(item.uid)}
        selected={selectedId === `run:${item.uid}`} push={push} onSelect={onSelect}
      />
    )
  })
}
