import { AnimationClip, AnimationMixer, LoopOnce, MathUtils, PropertyBinding, Quaternion, RepeatWrapping, Vector3 } from 'three'
import { bindingKey } from './speed.js'

export const kinds = {
  move: 'Linear movement', rotate: 'Rotation', spin: 'Continuous rotation',
  scale: 'Scale', color: 'Material color', glow: 'Illumination', visible: 'Visibility',
  scroll: 'Texture scrolling', play: 'Play clip', scrub: 'Clip progress',
}
export const units = { move: 'm', rotate: '°', spin: 'RPM', scale: '×', scroll: 'tiles/s', play: '×', scrub: '%' }
export const isClip = type => type === 'play' || type === 'scrub'
export const isSwitch = type => ['visible', 'color', 'glow'].includes(type)
export const cycleDefaults = { delay: 0, travel: 0.5, hold: 0.2 }

export function newMotion(target, type, clip = 0) {
  const high = { move: 0.25, rotate: 90, spin: 60, scale: 2, scrub: 100 }
  return {
    target, type, axis: type === 'spin' ? 'z' : type === 'move' ? 'y' : 'x',
    min: isSwitch(type) ? 1 : 0, max: 1, from: type === 'scale' ? 1 : 0,
    to: high[type] ?? 1, value: type === 'play' ? 1 : 0, clip,
    color: '#16ed94', pivot: [0, 0, 0],
  }
}

export function inputValue(rule, readings, now, key) {
  if (!rule.binding) return rule.value
  const row = readings?.get(key ?? bindingKey(rule.binding))
  if (!Number.isFinite(row?.value)) return null
  if (rule.timeout > 0 && (!Number.isFinite(row.ts) || now - row.ts > rule.timeout * 1000)) return null
  return row.value
}

export function mappedValue(rule, input) {
  if (!Number.isFinite(input)) return null
  if (isSwitch(rule.type)) return input >= rule.min && input <= rule.max
  if (rule.min >= rule.max) return null
  return MathUtils.lerp(rule.from, rule.to, MathUtils.clamp((input - rule.min) / (rule.max - rule.min), 0, 1))
}

// Store hierarchy positions and names, never the random UUIDs assigned on load.
export function components(root) {
  const rows = []
  function visit(node, path, depth) {
    const name = depth ? node.name || node.type : 'Entire model'
    const key = path + ':' + name
    rows.push({ key, name, depth, node })
    node.children.forEach((child, i) => visit(child, path + '.' + i, depth + 1))
  }
  visit(root, '0', 0)
  return rows
}

function materialsFor(target, owned, rule) {
  const list = []
  target.traverse(node => {
    if (!node.isMesh || !node.material) return
    if (!owned.has(node)) {
      const original = node.material
      const local = [original].flat().map(m => m.clone())
      node.material = Array.isArray(original) ? local : local[0]
      owned.set(node, { original, local })
    }
    const { original, local } = owned.get(node)
    local.forEach((m, i) => {
      const base = Array.isArray(original) ? original[i] : original
      if (rule.type === 'scroll' && m.map) {
        if (m.map === base.map) m.map = base.map.clone()
        m.map[rule.axis === 'x' ? 'wrapS' : 'wrapT'] = RepeatWrapping
        m.map.needsUpdate = true
      }
      list.push({ m, base })
    })
  })
  return list
}

// GLTFLoader sometimes targets unnamed nodes by UUID. Retarget to this clone
// and restrict an embedded clip to the selected branch.
function branchClip(clip, source, root, target) {
  if (!clip) return null
  const inside = new Set()
  target.traverse(o => inside.add(o))
  const clones = new Map()
  function pair(a, b) {
    clones.set(a, b)
    a.children.filter(o => !o.isLight).forEach((child, i) => pair(child, b.children[i]))
  }
  pair(source, root)
  const tracks = []
  for (const track of clip.tracks) {
    const name = PropertyBinding.parseTrackName(track.name).nodeName
    const node = clones.get(PropertyBinding.findNode(source, name))
    if (!inside.has(node)) continue
    const local = track.clone()
    local.name = node.uuid + track.name.slice(name.length)
    tracks.push(local)
  }
  return tracks.length ? new AnimationClip(clip.name, clip.duration, tracks) : null
}

// All component rules on a machine share one clock. A fast second product
// waits for the longest movement so shorter strokes and lamps stay in sync.
function componentClock(entries) {
  let duration = 0
  for (const entry of entries) {
    if (!entry.rule.workflow || isClip(entry.rule.type)) continue
    const { delay, travel, hold } = { ...cycleDefaults, ...entry.rule }
    const end = delay + (isSwitch(entry.rule.type) ? travel : 2 * travel + hold)
    entry.timing = { delay, travel, end }
    duration = Math.max(duration, end)
  }
  let source, test, elapsed = null, consumed = 0
  return (dt, releases, preview) => {
    if (source !== releases) {
      source = releases
      consumed = 0
      elapsed = null
    }
    if (test !== preview) {
      test = preview
      elapsed = test ? 0 : null
    }
    if (elapsed == null && releases && consumed < releases.count) {
      consumed++
      elapsed = 0
    }
    if (elapsed != null) {
      elapsed += dt
      if (elapsed >= duration) elapsed = null
    }
    return elapsed
  }
}

function componentOutput(entry, elapsed) {
  const { delay, travel, end } = entry.timing
  const { type, to } = entry.rule
  if (elapsed == null || elapsed < delay || elapsed >= end) return null
  if (isSwitch(type)) return true
  const seconds = Math.min(elapsed - delay, travel, end - elapsed)
  // Derive offsets from elapsed time rather than integrating speed, so a
  // return always reaches the authored pose even at variable frame rates.
  if (type === 'spin') return seconds * to * 6
  if (type === 'scroll') return seconds * to
  return MathUtils.lerp(type === 'scale' ? 1 : 0, to, MathUtils.smoothstep(seconds, 0, travel))
}

function stepWorkflowClip(entry, releases, preview) {
  const { action } = entry
  // A source change discards the previous counter and any unfinished releases.
  if (entry.releases !== releases) {
    action.stop()
    entry.releases = releases
    entry.consumed = 0
  }
  const test = preview?.index === entry.index ? preview : null
  if (test && test !== entry.preview) action.reset().play()
  entry.preview = test
  if (action.isRunning()) return
  if (action.paused) action.stop()
  if (releases && entry.consumed < releases.count) {
    entry.consumed++
    action.reset().play()
  }
}

export function createMotion(root, gltf, rules) {
  const nodes = new Map(components(root).map(r => [r.key, r.node]))
  const mixer = new AnimationMixer(root)
  const owned = new Map()
  const poses = new Map()
  const active = []
  const missing = new Set()
  for (const [index, rule] of rules.entries()) {
    const node = nodes.get(rule.target)
    if (!node) { missing.add(index); continue }
    const entry = { node, rule, index, offset: 0 }
    if (isClip(rule.type)) {
      const clip = branchClip(gltf.animations[rule.clip], gltf.scene, root, node)
      if (!clip) { missing.add(index); continue }
      entry.action = mixer.clipAction(clip)
      if (rule.once || rule.workflow || rule.type === 'scrub') {
        entry.action.setLoop(LoopOnce, 1)
        entry.action.clampWhenFinished = true
      }
      if (!rule.workflow) entry.action.play()
    } else if (['color', 'glow', 'scroll'].includes(rule.type)) {
      entry.materials = materialsFor(node, owned, rule)
      if (!entry.materials.some(({ m }) => rule.type === 'scroll' ? m.map : rule.type === 'glow' ? m.emissive : m.color)) missing.add(index)
    } else {
      poses.set(node, { p: node.position.clone(), q: node.quaternion.clone(), s: node.scale.clone(), visible: node.visible })
      entry.axis = new Vector3().setComponent('xyz'.indexOf(rule.axis), 1)
      entry.pivot = new Vector3(...rule.pivot)
    }
    active.push(entry)
  }
  const advanceComponents = componentClock(active)
  const materials = new Map()
  for (const a of active) {
    if (a.rule.binding) a.key = bindingKey(a.rule.binding)
    for (const { m, base } of a.materials ?? []) materials.set(m, base)
  }
  const delta = new Quaternion()
  const point = new Vector3()
  function restore() {
    for (const [node, pose] of poses) {
      node.position.copy(pose.p)
      node.quaternion.copy(pose.q)
      node.scale.copy(pose.s)
      node.visible = pose.visible
    }
  }
  function step(dt, readings, now, preview, releases) {
    restore()
    const elapsed = advanceComponents(dt, releases, preview)
    // Clear once per frame so an inactive color rule cannot undo a matching one.
    for (const [m, base] of materials) {
      m.color?.copy(base.color)
      m.emissive?.copy(base.emissive)
      m.emissiveIntensity = base.emissiveIntensity
    }
    for (const a of active) {
      const { rule, action } = a
      if (a.timing) {
        a.output = preview && preview.index !== a.index ? null : componentOutput(a, elapsed)
        continue
      }
      if (rule.type === 'play' && rule.workflow) {
        stepWorkflowClip(a, releases, preview)
        continue
      }
      const input = preview?.index === a.index ? preview.value : inputValue(rule, readings, now, a.key)
      const value = mappedValue(rule, input)
      a.output = rule.smooth && Number.isFinite(a.output) && Number.isFinite(value)
        ? MathUtils.damp(a.output, value, 8, dt) : value
      if (!action) continue
      if (rule.type === 'scrub') {
        action.paused = true
        action.time = MathUtils.clamp(a.output ?? 0, 0, 100) / 100 * action.getClip().duration
      } else {
        const speed = Math.max(0, a.output ?? 0)
        if (rule.once && speed && !a.running) action.reset().play()
        a.running = speed > 0
        action.timeScale = speed
      }
    }
    mixer.update(dt)
    for (const [node, pose] of poses) {
      pose.p.copy(node.position)
      pose.q.copy(node.quaternion)
      pose.s.copy(node.scale)
    }
    for (const a of active) {
      const { rule, node, output, axis } = a
      const { type } = rule
      if (a.action) continue
      if (type === 'move' && output != null) {
        // Convert parent-axis travel in metres through the GLB's fitted scale.
        node.parent.updateWorldMatrix(true, false)
        const length = point.setFromMatrixScale(node.parent.matrixWorld)[rule.axis]
        if (length) node.position[rule.axis] += output / Math.abs(length)
      } else if (type === 'scale' && output != null) {
        node.scale[rule.axis] *= Math.max(0, output)
      } else if (type === 'visible' && output != null) {
        node.visible = rule.invert ? !output : output
      } else if (type === 'spin' || type === 'rotate') {
        if (type === 'spin') a.offset = a.timing ? output ?? 0 : (a.offset + (output ?? 0) * dt * 6) % 360
        delta.setFromAxisAngle(axis, MathUtils.degToRad(type === 'spin' ? a.offset : output ?? 0))
        point.copy(a.pivot).multiply(node.scale).applyQuaternion(node.quaternion)
        node.position.add(point)
        node.quaternion.multiply(delta)
        node.position.sub(point.copy(a.pivot).multiply(node.scale).applyQuaternion(node.quaternion))
      } else if (a.materials) {
        if (type === 'scroll') a.offset = a.timing ? output ?? 0 : (a.offset + (output ?? 0) * dt) % 1
        for (const { m, base } of a.materials) {
          if (type === 'scroll' && m.map) m.map.offset[rule.axis] = base.map.offset[rule.axis] + a.offset
          if (type === 'color' && m.color && output) m.color.set(rule.color)
          if (type === 'glow' && m.emissive && output && (!rule.flash || now % 1000 < 550)) {
            m.emissive.set(rule.color)
            m.emissiveIntensity = 1.5
          }
        }
      }
    }
  }
  return { step, missing, dispose() {
    restore()
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    for (const [node, { original, local }] of owned) {
      node.material = original
      local.forEach((m, i) => {
        if (m.map && m.map !== (Array.isArray(original) ? original[i] : original).map) m.map.dispose()
        m.dispose()
      })
    }
  } }
}
