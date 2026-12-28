import { useLayoutEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import { PUSH_S, pushStart, stepRun } from '../beltItems'
import { lengthAlongBelt, modelRotation, routePosition } from '../twinDoc'
import { pathLength, routes } from '../beltPath'
import { nextLeg, pieceAfter } from '../beltLinks'
import { isLibraryModel } from './LibraryModel'
import { pointerHandlers } from './parts'
import { ProductBody, faceAlong } from './Product3D'
import TravellerTag from './TravellerTag'

const FULL_TAGS = 3 // newest per belt; older ones show a stub
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

const routeOf = (belt, route) => route ?? Object.keys(routes(belt))[0]

/** One released product: pushed out of its machine, then riding the belts. */
function Released({ item, net, machine, model, compact, selected, push, onSelect }) {
  const group = useRef()
  const { template } = item
  const h = template.size[1]
  const [start] = useState(() => new Vector3())

  const place = () => {
    const g = group.current
    // Read the belt each frame: the product moves to the next one between renders.
    const belt = net.byId.get(item.conveyorId)
    if (!g || !belt) return
    const at = routePosition(belt, routeOf(belt, item.route), item.s, h)
    g.position.copy(at.position)
    faceAlong(g, belt, at.yaw)
    if (push && machine && item.age < PUSH_S) {
      start.set(machine.position[0], g.position.y, machine.position[2])
      if (isLibraryModel(machine)) {
        const [dx, dz] = [g.position.x - start.x, g.position.z - start.z]
        start.lerp(g.position, pushStart(machine, dx, dz, lengthAlongBelt(template)))
      }
      g.position.lerpVectors(start, g.position, item.age / PUSH_S)
    }
  }
  useLayoutEffect(place) // no first frame at the origin
  useFrame(place)

  const id = `run:${item.uid}`
  return (
    <group ref={group} {...pointerHandlers({ obj: { id }, onSelect })}>
      <group rotation={modelRotation(template)}>
        <ProductBody obj={template} model={model} selected={selected} />
      </group>
      <TravellerTag position={[0, h / 2 + 0.05, 0]} tags={item.tags} result={item.result} numberedResult={item.numberedResult}
        compact={compact} raised={item.uid % 2 === 0} order={item.uid} />
    </group>
  )
}

/** Steps the run every frame and draws what is on the belts. */
export default function ReleasedProducts({ run, scene, net, speeds, diverts, models, selectedId, onSelect, onChange }) {
  const byId = new Map(scene.objects.map((o) => [o.id, o]))
  const [push] = useState(() => !reducedMotion())
  useFrame((_, dt) => {
    const changed = stepRun(run, Math.min(dt, 0.1), (id, route) => {
      const belt = net.byId.get(id)
      if (!belt) return null
      const way = routeOf(belt, route)
      return {
        mps: speeds.get(id)?.mps ?? 0,
        length: pathLength(routes(belt)[way]),
        ahead: pieceAfter(net, id, way)?.id,
        next: (item) => nextLeg(net, id, way, item, run.turns, diverts),
      }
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
    if (!net.byId.has(item.conveyorId)) return null
    return (
      <Released
        key={item.uid} item={item} net={net} machine={byId.get(item.machineId)}
        model={models.get(item.template.options?.variant)} compact={!full.has(item.uid)}
        selected={selectedId === `run:${item.uid}`} push={push} onSelect={onSelect}
      />
    )
  })
}
