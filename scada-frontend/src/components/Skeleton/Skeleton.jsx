import { useTranslation } from '@/i18n'
import styles from './Skeleton.module.css'

/**
 * Bone — one placeholder shape (a text line, an avatar, a block) with a slow light sweep.
 * Decorative: the surrounding SkeletonRegion carries the "loading" announcement.
 * `w` / `h` take a number (px) or any CSS length; `r` overrides the corner radius.
 */
export function Bone({ w = '100%', h = 12, r, className = '', style }) {
  return (
    <span
      aria-hidden="true"
      className={`${styles.bone} ${className}`}
      style={{ width: w, height: h, borderRadius: r, ...style }}
    />
  )
}

/**
 * SkeletonRegion — wraps a skeleton layout and announces it once as "Loading…".
 * `delayed` holds the skeleton back ~150 ms, so a page that arrives at once never flashes it.
 */
export function SkeletonRegion({ delayed = false, className = '', children }) {
  const tr = useTranslation()
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={tr('Loading…')}
      className={`${styles.region} ${delayed ? styles.delayed : ''} ${className}`}
    >
      {children}
    </div>
  )
}

/** A bordered panel shell (matches the app's `.panel`) holding bones. */
export function BonePanel({ className = '', children }) {
  return <div className={`${styles.panel} ${className}`}>{children}</div>
}

/** `lines` stacked text bones; the last one is shorter, like the end of a paragraph. */
export function BoneLines({ lines = 3, gap = 8, h = 11 }) {
  return (
    <div className={styles.lines} style={{ gap }}>
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} h={h} w={i === lines - 1 && lines > 1 ? '62%' : '100%'} />
      ))}
    </div>
  )
}
