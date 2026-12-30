import { useTranslation } from '@/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import { Raycaster, Vector2, Vector3 } from 'three'
import { EDGES, alongRay, drawnRotation, edgeEnds, facesViewer, pullSide, pulledAxis, resizeBox } from './resizeModel'
import { SELECT_COLOR, Tag } from './objects/parts'

const HOT_COLOR = '#00c9ff'
const PULL_PX = 5 // travel before a press becomes a pull, and shows which way it goes
const REACH_PX = { mouse: 9, pen: 12, touch: 20 }
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']
export const SIZE_NAMES = ['Length', 'Height', 'Width']

const cursorFor = ([dx, dy]) => CURSORS[((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 4) + 4) % 4]

/**
 * The box round the selected model, resized by holding an edge and pulling (see resizeModel).
 *
 * Presses are taken from the canvas before the orbit camera and the scene's own objects see
 * them: only the edge nearest the pointer counts, however thin the model is on screen.
 * `active` is whether the editor has a gesture open; when it drops mid-pull (Esc), the rest
 * of that press does nothing. `onDim` reports the size being changed, or null.
 */
export default function SceneResize({ scene, obj, active, onStart, preview, onFinish, onDim }) {
  const t = useTranslation()
  const get = useThree((s) => s.get)
  const group = useRef(null)
  const lines = useRef([])
  const latest = useRef(null)
  latest.current = { scene, obj, onStart, preview, onFinish, onDim }
  const press = useRef(null)
  const [hover, setHover] = useState(null) // index into EDGES
  const [pull, setPull] = useState(null) // { edge, axis, side, dim }

  const box = useMemo(() => resizeBox(obj), [obj])
  const rotation = useMemo(() => drawnRotation(scene, obj), [scene, obj])
  const viewer = facesViewer(obj)

  // Only the edges on the near sides are shown, and only those can be held.
  useFrame(({ camera }) => {
    const g = group.current
    if (!g) return
    if (viewer) g.quaternion.copy(camera.quaternion)
    g.updateMatrixWorld()
    const eye = g.worldToLocal(camera.position.clone()).toArray()
    EDGES.forEach((edge, i) => {
      if (lines.current[i]) lines.current[i].visible = facing(box, edge, eye)
    })
  })

  useEffect(() => {
    if (active || !press.current?.axis) return
    press.current.dead = true
    setPull(null)
  }, [active])

  useEffect(() => {
    const { gl, events } = get()
    const canvas = gl.domElement
    const el = events.connected ?? canvas
    let swallowClick = false
    const ray = new Raycaster()

    const aim = (e) => {
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), get().camera)
      return ray.ray
    }
    const onScreen = (p) => {
      const r = canvas.getBoundingClientRect()
      const v = p.clone().project(get().camera)
      return v.z < 1 ? [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] : null
    }
    const pose = () => {
      const { scene: s, obj: o } = latest.current
      const turn = facesViewer(o) ? get().camera.quaternion.clone() : drawnRotation(s, o)
      return { turn, at: new Vector3(...o.position), box: resizeBox(o) }
    }
    /** The edge under the pointer and the point of it that is held, or null. */
    const pick = (e) => {
      const { turn, at, box: b } = pose()
      const world = (p) => new Vector3(...p).applyQuaternion(turn).add(at)
      const eye = get().camera.position.clone().sub(at).applyQuaternion(turn.clone().invert()).toArray()
      let best = null
      EDGES.forEach((edge, index) => {
        if (!facing(b, edge, eye)) return
        if (!edge.some((side, i) => side && b.sides[i][side < 0 ? 0 : 1])) return
        const ends = edgeEnds(b, edge).map(world)
        const [p, q] = ends.map(onScreen)
        if (!p || !q) return
        const [dx, dy] = [q[0] - p[0], q[1] - p[1]]
        const along = Math.min(1, Math.max(0, ((e.clientX - p[0]) * dx + (e.clientY - p[1]) * dy) / (dx * dx + dy * dy || 1)))
        const away = Math.hypot(e.clientX - p[0] - along * dx, e.clientY - p[1] - along * dy)
        if (away <= (REACH_PX[e.pointerType] ?? 12) && (!best || away < best.away)) {
          best = { index, away, point: ends[0].lerp(ends[1], along), cursor: cursorFor([-dy, dx]) }
        }
      })
      return best
    }
    const axisOf = (turn, axis) => new Vector3().setComponent(axis, 1).applyQuaternion(turn)
    /** Where a metre along an axis goes on screen, measured over a short step near the held point. */
    const screenDir = (point, dir) => {
      const step = get().camera.position.distanceTo(point) * 0.01
      const a = onScreen(point)
      const b = onScreen(point.clone().addScaledVector(dir, step))
      return a && b ? [(b[0] - a[0]) / step, (b[1] - a[1]) / step] : [0, 0]
    }

    const down = (e) => {
      swallowClick = false
      if (press.current) { e.stopImmediatePropagation(); return }
      if (e.target !== canvas || e.button !== 0) return
      const hit = pick(e)
      if (!hit) return
      e.stopImmediatePropagation()
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, hit, ray: aim(e).clone() }
      setHover(hit.index)
    }
    const begin = (p, e) => {
      // Read now, not at the press: leaving an inspector field may just have changed the scene.
      const { scene: s, obj: o, onStart: start } = latest.current
      const { turn, box: b } = pose()
      const edge = EDGES[p.hit.index]
      const choices = [0, 1, 2].filter((i) => edge[i] && b.sides[i][edge[i] < 0 ? 0 : 1])
        .map((axis) => ({ axis, dir: screenDir(p.hit.point, axisOf(turn, axis)) }))
      const axis = pulledAxis(choices, [e.clientX - p.x, e.clientY - p.y])
      if (axis === null) return false
      const dir = axisOf(turn, axis)
      const from = alongRay(p.hit.point, dir, p.ray)
      if (from === null) return false
      const side = edge[axis]
      const { dim } = b.sides[axis][side < 0 ? 0 : 1]
      // `axis` is kept as a one-item list so that axis 0 still reads as "chosen".
      Object.assign(p, { axis: [axis], side, dir, from, turn, scene: s, obj: o })
      canvas.style.cursor = cursorFor(choices.find((c) => c.axis === axis).dir)
      setPull({ edge: p.hit.index, axis, side, dim })
      latest.current.onDim(dim)
      start()
      return true
    }
    const move = (e) => {
      const p = press.current
      if (!p) {
        if (e.buttons) return
        const hit = e.target === canvas ? pick(e) : null
        canvas.style.cursor = hit?.cursor ?? ''
        setHover(hit?.index ?? null)
        return
      }
      if (e.pointerId !== p.id || p.dead) return
      if (!p.axis) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < PULL_PX || !begin(p, e)) return
      }
      const at = alongRay(p.hit.point, p.dir, aim(e))
      if (at === null) return // the pointer is past the horizon
      latest.current.preview(pullSide(p.scene, p.obj, p.turn, p.axis[0], p.side, (at - p.from) * p.side))
    }
    const up = (e) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      swallowClick = true
      canvas.style.cursor = ''
      setHover(null)
      setPull(null)
      if (p.axis) latest.current.onDim(null)
      if (p.axis && !p.dead) latest.current.onFinish(e.type === 'pointercancel')
    }
    // The click that ends a press on an edge is not a click on whatever is behind it.
    const click = (e) => { if (swallowClick) { swallowClick = false; e.stopImmediatePropagation() } }

    el.addEventListener('pointerdown', down, true)
    el.addEventListener('click', click, true)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('click', click, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      canvas.style.cursor = ''
      latest.current.onDim(null)
    }
  }, [get])

  const label = pull && edgeEnds(box, EDGES[pull.edge]).reduce((a, b) => a.map((v, i) => (v + b[i]) / 2))
  return (
    <group ref={group} position={obj.position} quaternion={viewer ? undefined : rotation}>
      {EDGES.map((edge, i) => {
        // While pulling, the whole side that moves is lit, not just the edge in hand.
        const hot = pull ? edge[pull.axis] === pull.side : hover === i
        return (
          <Line key={i} ref={(line) => { lines.current[i] = line }} points={edgeEnds(box, edge)}
            color={hot ? HOT_COLOR : SELECT_COLOR} lineWidth={hot ? 5 : 2.5}
            depthTest={false} transparent renderOrder={hot ? 9 : 8} raycast={() => null} />
        )
      })}
      {pull && <Tag position={label} label="" detail={`${t(SIZE_NAMES[pull.dim])} ${obj.size[pull.dim].toFixed(2)} m`} />}
    </group>
  )
}

/** Is either side beside this edge turned to a viewer at `eye` (in the model's own frame)? */
function facing(box, edge, eye) {
  return edge.some((side, i) => (side < 0 ? eye[i] < box.min[i] : side > 0 && eye[i] > box.max[i]))
}
