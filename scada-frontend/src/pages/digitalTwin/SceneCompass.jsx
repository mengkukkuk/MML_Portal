import { useEffect, useState } from 'react'
import { sceneHeading } from './sceneHeading'
import styles from './DigitalTwin.module.css'

export default function SceneCompass({ controls, white }) {
  const [angle, setAngle] = useState(0)
  useEffect(() => {
    if (!controls) return
    const sync = () => setAngle(controls.getAzimuthalAngle())
    sync()
    controls.addEventListener('change', sync)
    return () => controls.removeEventListener('change', sync)
  }, [controls])

  const { degrees, bearing } = sceneHeading(angle)
  const turn = angle * 180 / Math.PI
  return (
    <svg className={styles.compass} data-white={white} viewBox="-52 -52 104 104" role="img"
      aria-label={`Scene compass, facing ${bearing} ${degrees}°. North is −Z, east is +X.`}>
      <circle r="49" fill="var(--dial)" stroke="var(--rim)" />
      <g transform={`rotate(${turn})`}>
        {Array.from({ length: 24 }, (_, i) => i % 6 !== 0 && (
          <path key={i} transform={`rotate(${i * 15})`} d={i % 3 ? 'M0 -45v3' : 'M0 -45v6'}
            stroke="var(--rim)" strokeWidth="1.5" />
        ))}
        <path d="M0 -32 L7 -19 H-7 Z" fill="var(--north)" />
        <path d="M0 32 L7 19 H-7 Z" fill="var(--rim)" />
        {['N', 'E', 'S', 'W'].map((letter, i) => (
          <text key={letter} transform={`rotate(${90 * i}) translate(0 -39) rotate(${-turn - 90 * i})`}
            fill={i === 0 ? 'var(--north)' : 'currentColor'} fontSize="12" fontWeight="700">{letter}</text>
        ))}
      </g>
      <path d="M-5 -51 H5 L0 -46 Z" fill="currentColor" />
      <text y="-6" fill="currentColor" fontSize="12" fontWeight="700">{bearing}</text>
      <text y="8" fill="currentColor" fontSize="11">{degrees}°</text>
    </svg>
  )
}
