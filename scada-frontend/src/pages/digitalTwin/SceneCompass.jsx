import { useTranslation } from '@/i18n'
import { useEffect, useRef, useState } from 'react'
import { compassPoints, compassTurn, sceneHeading } from './sceneHeading'
import styles from './DigitalTwin.module.css'

export default function SceneCompass({ controls, white }) {
  const t = useTranslation()
  const [angle, setAngle] = useState(0)
  const frame = useRef(null)
  useEffect(() => {
    if (!controls) return
    const sync = () => setAngle(controls.getAzimuthalAngle())
    const cancel = () => cancelAnimationFrame(frame.current)
    sync()
    controls.addEventListener('change', sync)
    controls.addEventListener('start', cancel)
    return () => {
      cancel()
      controls.removeEventListener('change', sync)
      controls.removeEventListener('start', cancel)
    }
  }, [controls])

  function face(index) {
    if (!controls?.enabled) return
    cancelAnimationFrame(frame.current)
    const start = controls.getAzimuthalAngle()
    const begin = performance.now()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    function step(now) {
      if (!controls.enabled) return
      const t = reduced ? 1 : Math.min(1, Math.max(0, (now - begin) / 380))
      // OrbitControls normally damps every change. This turn already has easing.
      const damping = controls.enableDamping
      controls.enableDamping = false
      controls.setAzimuthalAngle(compassTurn(start, index, t))
      controls.enableDamping = damping
      if (t < 1) frame.current = requestAnimationFrame(step)
    }
    step(begin)
  }

  const { degrees, bearing } = sceneHeading(angle)
  const turn = angle * 180 / Math.PI
  return (
    <div className={styles.compass} data-white={white} role="group"
      aria-label={t('Scene compass, facing {bearing} {degrees}°. North is −Z, east is +X.', { bearing, degrees })}>
      <svg viewBox="-52 -52 104 104" aria-hidden="true">
        <circle r="49" fill="var(--dial)" stroke="var(--rim)" />
        <g transform={`rotate(${turn})`}>
          {Array.from({ length: 24 }, (_, i) => i % 6 !== 0 && (
            <path key={i} transform={`rotate(${i * 15})`} d={i % 3 ? 'M0 -45v3' : 'M0 -45v6'}
              stroke="var(--rim)" strokeWidth="1.5" />
          ))}
          <path d="M0 -32 L7 -19 H-7 Z" fill="var(--north)" />
          <path d="M0 32 L7 19 H-7 Z" fill="var(--rim)" />
        </g>
        <path d="M-5 -51 H5 L0 -46 Z" fill="currentColor" />
        <text y="-6" fill="currentColor" fontSize="12" fontWeight="700">{bearing}</text>
        <text y="8" fill="currentColor" fontSize="11">{degrees}°</text>
      </svg>
      {compassPoints.map((name, index) => {
        const a = angle + index * Math.PI / 2
        return (
          <button key={name} type="button" title={t('Face {direction}', { direction: t(name) })} aria-label={t('Face {direction}', { direction: t(name) })}
            disabled={!controls} onClick={() => face(index)}
            style={{ left: `${50 + 37.5 * Math.sin(a)}%`, top: `${50 - 37.5 * Math.cos(a)}%` }}>
            {name[0]}
          </button>
        )
      })}
    </div>
  )
}
