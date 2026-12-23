import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, LinearFilter, RepeatWrapping, SRGBColorSpace } from 'three'
import { blinkVisible, tickerTravel } from '../signals'
import { MARQUEE_SPEEDS } from '../../../components/mimic/symbols/DisplayBox'

const dark = '#081520'

// Rasterize only when the text changes. Moving the texture's UV offset is cheap
// and keeps the ticker moving across identical polls and value changes.
function makeTexture(text, color, ratio, scroll, caption, titleSize) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const height = caption ? 48 : 128
  const width = Math.min(2048, Math.max(96, Math.round(height * ratio)))
  const size = (caption ? 30 : 91) * titleSize / 100
  const font = caption ? `600 ${size}px system-ui` : `bold ${size}px "IBM Plex Mono", monospace`
  ctx.font = font
  const period = scroll ? Math.ceil(ctx.measureText(text).width + width * 0.65) : width
  const scale = Math.min(1, 4096 / period)
  canvas.width = Math.ceil(period * scale)
  canvas.height = Math.max(8, Math.ceil(height * scale))
  ctx.scale(canvas.width / period, canvas.height / height)
  ctx.fillStyle = caption ? '#15283d' : dark
  ctx.fillRect(0, 0, period, height)
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.font = font
  ctx.textAlign = scroll ? 'left' : 'center'
  // Tall glyphs and descenders must stay inside the fixed display bezel.
  const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = ctx.measureText(text)
  const fit = Math.min(1, (height - 4) / Math.max(1, above + below))
  const baseline = Math.max(2 + above * fit, Math.min(height * 0.53, height - 2 - below * fit))
  ctx.translate(scroll ? 0 : width / 2, baseline)
  ctx.scale(1, fit)
  ctx.fillText(text, 0, 0, period * 0.96)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.generateMipmaps = false
  texture.minFilter = LinearFilter
  if (scroll) {
    texture.wrapS = RepeatWrapping
    texture.repeat.x = width / period
  }
  return texture
}

function Strip({ text, color, ratio, motion, rate, caption = false, titleSize = 100 }) {
  const scroll = motion === 'left' || motion === 'right'
  const texture = useMemo(() => makeTexture(text, color, ratio, scroll, caption, titleSize),
    [text, color, ratio, scroll, caption, titleSize])
  useEffect(() => () => texture.dispose(), [texture])
  const mesh = useRef()
  const distance = useRef(0)
  useFrame(({ clock }, dt) => {
    const speed = MARQUEE_SPEEDS[rate] ?? MARQUEE_SPEEDS.medium
    if (scroll) {
      distance.current += tickerTravel(motion, speed, dt)
      texture.offset.x = (distance.current * texture.repeat.x) % 1
    }
    if (mesh.current) mesh.current.visible = motion !== 'blink' || blinkVisible(speed, clock.elapsedTime)
  })
  return <mesh ref={mesh} position={[0, caption ? 0.327 : -0.123, 0.51]}>
    <planeGeometry args={[0.966, caption ? 0.245 : 0.655]} />
    <meshBasicMaterial map={texture} toneMapped={false} />
  </mesh>
}

export default function DisplayFace({ obj, signal }) {
  const { variant, rate = 'medium', ink = '#66f5d1' } = obj.options
  const valid = signal && !signal.unavailable
  const motion = valid && variant === 'message' ? obj.options.motion ?? 'static' : 'static'
  const text = signal?.text ?? 'NO DATA'
  const lines = useMemo(() => text.split(/\r?\n/).filter(Boolean), [text])
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (motion !== 'alternate' || lines.length < 2) return
    const timer = setInterval(() => setIndex(i => (i + 1) % lines.length),
      { slow: 6000, medium: 3000, fast: 1500 }[rate])
    return () => clearInterval(timer)
  }, [motion, rate, lines.length])
  const ratio = obj.size[0] * 0.966 / obj.size[1]
  return <>
    <mesh position={[0, 0, 0.503]}>
      <planeGeometry args={[0.966, 0.9]} />
      <meshBasicMaterial color={dark} toneMapped={false} />
    </mesh>
    <Strip caption titleSize={obj.options.titleSize} text={obj.label} color="#d1e0f0" ratio={ratio / 0.245} />
    <Strip titleSize={obj.options.titleSize} text={motion === 'alternate' ? lines[index % lines.length] : lines.join(' ')}
      color={valid ? ink : '#ffbc58'} ratio={ratio / 0.655} motion={motion} rate={rate} />
  </>
}
