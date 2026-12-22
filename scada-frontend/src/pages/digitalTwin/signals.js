import { groupDigits } from '../../utils/numberFormat.js'
import { bindingKey } from './speed.js'

export const SIGNALS = [
  { key: 'tower', label: 'Tower light', size: [0.4, 1.6, 0.4], category: 'Utilities' },
  { key: 'warning', label: 'Warning indicator', size: [1, 0.9, 0.12], category: 'Utilities' },
  { key: 'alarm', label: 'Alarm beacon', size: [0.55, 0.7, 0.55], category: 'Utilities' },
  { key: 'gate', label: 'Gate door', size: [3.2, 2.4, 0.35], category: 'Utilities' },
  { key: 'counter', label: 'Live counter', size: [2.8, 0.9, 0.14], category: 'Display' },
  { key: 'message', label: 'Text display', size: [4, 0.9, 0.14], category: 'Display' },
].map(v => ({ ...v, type: 'machine' }))

export const signalFor = obj => obj?.type === 'machine' && SIGNALS.find(v => v.key === obj.options?.variant)

const lights = ['Off', 'Green', 'Amber', 'Red', 'Flash green', 'Flash amber', 'Flash red']
export const states = {
  tower: lights, warning: ['Hidden', ...lights.slice(1)], alarm: lights,
  gate: ['Closed', 'Open', 'Half open'],
}

export function lampColor(state) {
  return state?.split(' ').at(-1).toLowerCase()
}

export function lampIntensity(state, lens, seconds) {
  if (!['green', 'amber', 'red'].includes(lens) || lampColor(state) !== lens) return 0
  return state.startsWith('Flash') && seconds % 1.2 >= 0.65 ? 0.08 : 1.35
}

export function defaultRules(key) {
  const values = {
    tower: ['Off', 'Green', 'Flash amber', 'Flash red'],
    warning: ['Hidden', 'Flash amber'],
    alarm: ['Off', 'Flash red'],
    gate: ['Closed', 'Open'],
  }
  return values[key].map((state, min) => ({ min, max: min, state }))
}

export const motions = { static: 'Static', left: 'Scroll left', right: 'Scroll right', blink: 'Blink', alternate: 'Alternate' }

// Travel in screen widths, independent of render frequency and text length.
export function tickerTravel(motion, speed, dt) {
  const direction = motion === 'left' ? 1 : motion === 'right' ? -1 : 0
  return direction * dt * speed / 160
}

export function blinkVisible(speed, seconds) {
  return (seconds * speed / 50) % 1 < 0.65
}

export function resolveSignal(options, readings, now) {
  const { variant, liveBinding, timeoutSeconds } = options
  const row = liveBinding && readings.get(bindingKey(liveBinding))
  const text = variant === 'message'
  const value = text ? row?.raw ?? row?.value : row?.value
  const expired = timeoutSeconds > 0 && (!Number.isFinite(row?.ts) || now - row.ts > timeoutSeconds * 1000)
  const local = text && !liveBinding && options.messages?.trim() && !options.messages.includes('{value}')
  if (!local && (expired || (text ? value == null || !String(value).trim() : !Number.isFinite(value)))) {
    return { unavailable: true, text: 'NO DATA' }
  }
  if (variant === 'counter') {
    const digits = Math.min(6, Math.max(0, Number(options.decimals) || 0))
    return { value, text: [groupDigits(value, digits), options.unit].filter(Boolean).join(' ') }
  }
  if (text) {
    const template = options.messages?.trim() || '{value}'
    return { value, text: template.replaceAll('{value}', () => String(value)) }
  }
  const rules = options.rules ?? defaultRules(variant)
  const match = rules.find(rule => value >= rule.min && value <= rule.max)
  const state = match?.state || options.fallback
  return { value, state: states[variant].includes(state) ? state : 'Gray', unmapped: !match }
}
