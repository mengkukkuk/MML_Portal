/**
 * viewCamera - where the 3D line's camera goes for each view control.
 *
 * A pose is {azimuth, polar, distance, target: [x, y, z]} in OrbitControls' own terms:
 * azimuth 0 looks north (-Z) from +Z, polar 0 looks straight down.
 *
 * Pure apart from three's maths; exercised by `node --test`.
 */
import { MathUtils, Spherical, Vector3 } from 'three'
import { modelRotation, ports, routes, shapeOf } from './beltPath.js'

export const HOME_POSITION = [9, 9, 13]
export const MAX_POLAR = Math.PI / 2.05 // never below the floor
export const MIN_DISTANCE = 1.5
export const MAX_DISTANCE = 600
export const ZOOM_STEP = 1.25
export const TURN_STEP = Math.PI / 6
export const TILT_STEP = Math.PI / 12
// A hair off vertical keeps "up the screen" pointing north.
const PLAN_POLAR = 0.001
// Room above equipment for its beacon and name tag.
const TAG_M = 1
const MARGIN = 1.12

const home = new Spherical().setFromVector3(new Vector3(...HOME_POSITION))
export const HOME = { azimuth: home.theta, polar: home.phi, distance: home.radius, target: [0, 0, 0] }

export const PRESETS = [
  { key: 'iso', label: '3D', azimuth: HOME.azimuth, polar: HOME.polar },
  { key: 'top', label: 'Top', azimuth: 0, polar: PLAN_POLAR },
  { key: 'front', label: 'Front', azimuth: 0, polar: MAX_POLAR },
  { key: 'side', label: 'Side', azimuth: Math.PI / 2, polar: MAX_POLAR },
]

const shortest = (delta) => Math.atan2(Math.sin(delta), Math.cos(delta))
const clampDistance = (d) => MathUtils.clamp(d, MIN_DISTANCE, MAX_DISTANCE)

/** The preset the camera is looking along now, or null once it has been turned away. */
export function presetAt({ azimuth, polar }) {
  const near = (delta) => Math.abs(delta) < 0.01
  return PRESETS.find((p) => near(p.polar - polar) && near(shortest(p.azimuth - azimuth)))?.key ?? null
}

export const zoomPercent = (distance) => Math.round((HOME.distance / distance) * 100)

/** Outline points of an object in its own frame, as [x, z]. */
function footprint(obj) {
  const [w, , d] = obj.size
  const corners = (x, z, rx, rz) => [[x - rx, z - rz], [x + rx, z - rz], [x - rx, z + rz], [x + rx, z + rz]]
  // A shaped belt reaches past its nominal box: a curve leaves sideways, a drawn one goes anywhere.
  if (obj.type !== 'conveyor' || shapeOf(obj) === 'straight') return corners(0, 0, w / 2, d / 2)
  return [...ports(obj).map((p) => p.at), ...Object.values(routes(obj)).flat()]
    .flatMap(([x, z]) => corners(x, z, d / 2, d / 2))
}

/** World points that enclose everything placed in the scene. */
export function scenePoints(scene) {
  return scene.objects.flatMap((obj) => {
    const rotation = modelRotation(obj)
    const h = obj.size[1] / 2
    const points = footprint(obj).flatMap(([x, z]) => [-h, h].map((y) => (
      new Vector3(x, y, z).applyEuler(rotation).add(new Vector3(...obj.position))
    )))
    if (obj.type !== 'machine' && obj.type !== 'camera') return points
    return [...points, new Vector3(obj.position[0], obj.position[1] + h + TAG_M, obj.position[2])]
  })
}

/**
 * The target and distance that show the whole scene along the given direction.
 * `fov` is the camera's vertical angle in degrees. An empty scene gets the opening view.
 */
export function fitPose(scene, { azimuth, polar }, fov, aspect) {
  const points = scenePoints(scene)
  if (!points.length) return { azimuth, polar, target: [...HOME.target], distance: HOME.distance }
  const back = new Vector3().setFromSphericalCoords(1, polar, azimuth)
  const right = new Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth))
  const up = new Vector3().crossVectors(back, right)
  const min = points[0].clone()
  const max = points[0].clone()
  points.forEach((p) => { min.min(p); max.max(p) })
  const target = min.add(max).multiplyScalar(0.5)
  const tanV = Math.tan(MathUtils.degToRad(fov) / 2) / MARGIN
  const tanH = tanV * aspect
  const distance = Math.max(...points.map((p) => {
    const v = p.clone().sub(target)
    return v.dot(back) + Math.max(Math.abs(v.dot(right)) / tanH, Math.abs(v.dot(up)) / tanV)
  }))
  return { azimuth, polar, target: target.toArray(), distance: clampDistance(distance) }
}

export const zoomed = (pose, factor) => ({ ...pose, distance: clampDistance(pose.distance / factor) })
export const turned = (pose, by) => ({ ...pose, azimuth: pose.azimuth + by })
export const tilted = (pose, by) => ({ ...pose, polar: MathUtils.clamp(pose.polar + by, PLAN_POLAR, MAX_POLAR) })

/** Part-way from one pose to another (0..1), eased, turning the shorter way round. */
export function poseBetween(from, to, progress) {
  const k = progress * progress * (3 - 2 * progress)
  const mix = (a, b) => a + (b - a) * k
  return {
    azimuth: from.azimuth + shortest(to.azimuth - from.azimuth) * k,
    polar: mix(from.polar, to.polar),
    // Even steps of scale, so a long zoom does not rush at the near end.
    distance: from.distance * (to.distance / from.distance) ** k,
    target: from.target.map((v, i) => mix(v, to.target[i])),
  }
}

export function readPose(controls) {
  const s = new Spherical().setFromVector3(controls.object.position.clone().sub(controls.target))
  return { azimuth: s.theta, polar: s.phi, distance: s.radius, target: controls.target.toArray() }
}

/** Put the camera at a pose at once, dropping any glide left over from a drag. */
export function writePose(controls, pose) {
  const damping = controls.enableDamping
  const place = () => {
    controls.target.fromArray(pose.target)
    controls.object.position.setFromSphericalCoords(pose.distance, pose.polar, pose.azimuth).add(controls.target)
    controls.update()
  }
  controls.enableDamping = false
  place() // spends the leftover glide
  place()
  controls.enableDamping = damping
}
